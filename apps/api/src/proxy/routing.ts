import { Decimal } from 'decimal.js';
import type postgres from 'postgres';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { upstreamOrigin } from '../lib/upstream-url.js';
import { activePeakMultiplier, calculateUsageCost, retailMultiplier, retailUsageCost } from '../services/pricing.js';
import type { CredentialContext, KeyContext, ModelRate } from './accounting.js';
import { validateMediaRate } from './media.js';
import { inferenceProtocols } from './protocols.js';
import type { PreparedInference } from './request.js';

type Tx = postgres.TransactionSql;
export const unavailable = () => new AppError(503, 'UPSTREAM_UNAVAILABLE', 'No verified upstream account is available for this key');
const busy = () => new AppError(429, 'UPSTREAM_BUSY', 'The model is busy. Retry shortly');

// Request-local only. Retrying must not expand the original set of allowed
// tariffs when a rejected credential disappears from the public quote.
export class RouteScope {
  // Keep the reservation deadline and the dispatch policy consistent across
  // retries even if an administrator saves new limits during this request.
  readonly timeoutMs = config.UPSTREAM_REQUEST_TIMEOUT_MS;
  readonly maxAttempts = config.ROUTING_MAX_ATTEMPTS;
  readonly priceTolerance = config.ROUTING_PRICE_TOLERANCE_PERCENT;
  readonly tried = new Set<string>();
  readonly offlineOrigins = new Set<string>();
  readonly failedOrigins = new Set<string>();
  readonly failedPools = new Set<string>();
  tariffs?: Set<string>;
  readonly at = new Date();
}

interface Quote {
  rate: ModelRate;
  estimate: Decimal;
  customerEstimate: Decimal;
  tariff: string;
}

interface Candidate {
  id: string;
  poolId: string;
  baseUrl: string;
  seat: boolean;
  assigned: boolean;
  inFlight: number;
  maxConcurrency: number;
  cooldown: boolean;
  priority: number;
  routingPriority: number;
  lastUsedAt: Date | null;
  remaining: string | null;
  providerAccount: string | null;
  firstByteMs: number | null;
  bytesPerSecond: number | null;
}

type Bid = Candidate & Quote;

function fallbackFor(key: KeyContext, endpoint: string, body: PreparedInference) {
  if (body.countOnly || body.images || body.videoSeconds || endpoint === '/v1/responses/compact'
    || !key.modelFallbacks?.length) return;
  const model = key.modelFallbacks.find(rule => rule.from === body.model)?.to;
  if (!model || !/^[a-zA-Z0-9._:/-]{1,200}$/.test(model) || model === body.model) return;
  if (endpoint.startsWith('/v1beta/') && !/^[a-zA-Z0-9_.-]+$/.test(model)) return;
  return model;
}

// Apply the same unit-price ceiling on opt-in and again under the current
// catalog at admission. Both callers use r for the target and orig for the source.
export function fallbackTariffCheck(tx: Tx) {
  return tx`r.long_context_threshold IS NOT DISTINCT FROM orig.long_context_threshold
    AND r.long_output_multiplier <= orig.long_output_multiplier
    AND r.long_context_multiplier <= orig.long_context_multiplier AND r.peak_multiplier <= orig.peak_multiplier
    AND r.input_per_million <= orig.input_per_million AND r.output_per_million <= orig.output_per_million
    AND r.cached_input_per_million <= orig.cached_input_per_million AND r.per_request <= orig.per_request
    AND r.per_second <= orig.per_second AND r.media_options = orig.media_options`;
}

async function quoteRoutes(tx: Tx, key: KeyContext, endpoint: string, body: PreparedInference, scope: RouteScope, previousId?: string) {
  // A new statement after locking the customer key sees all committed holds,
  // including ones left by interrupted streams. Exclude only the lease being moved.
  // Several product catalogs can expose the same channel and tariff.
  const fallback = fallbackFor(key, endpoint, body);
  const rows = await tx<(ModelRate & { model: string; inFlight: number; held: string; tariff: string })[]>`
    SELECT DISTINCT r.model, r.pool_id, r.protocol, r.input_per_million::text, r.output_per_million::text, r.cached_input_per_million::text,
      r.per_request::text, r.per_second::text, r.media_options, r.long_context_threshold,
      r.long_context_multiplier::text, r.long_output_multiplier::text, r.peak_multiplier::text, (to_jsonb(r) - 'root_pool_id')::text AS tariff, holds.*
    FROM routable_pool_models r CROSS JOIN (
      SELECT count(*) FILTER (WHERE in_flight)::int AS in_flight, COALESCE(sum(retail_reserved_cost), 0)::text AS held
      FROM request_leases WHERE api_key_id = ${key.id} AND expires_at > now() AND id IS DISTINCT FROM ${previousId ?? null}::uuid
    ) holds
    WHERE r.root_pool_id = ANY(ARRAY(SELECT model_pool_scope(${key.poolId}, ${key.paymentProvider === 'admin_grant'})))
      AND (r.model = ${body.model} ${fallback ? tx`OR (r.model = ${fallback} AND EXISTS (
        SELECT 1 FROM public_pool_models orig WHERE orig.root_pool_id = r.root_pool_id
          AND orig.model = ${body.model} AND orig.protocol = r.protocol
          AND ${fallbackTariffCheck(tx)}
      ))` : tx``})
      AND (NOT r.responses_only OR ${endpoint === '/v1/responses'})
      AND r.protocol = ANY(${tx.array(inferenceProtocols[endpoint] ?? [])}::text[])
      AND (${config.VIDEO_GENERATION_ENABLED} OR r.protocol <> 'VIDEOS')
  `;
  if (!rows[0] || !rows.some(row => row.model === body.model)) throw new AppError(404, 'MODEL_NOT_PRICED', 'This model is not enabled for this API endpoint');
  if (rows[0].inFlight >= key.concurrencyLimit) throw new AppError(429, 'KEY_CONCURRENCY_LIMIT', 'API key concurrency limit reached');
  scope.tariffs ??= new Set(rows.map(row => row.tariff));
  const balance = new Decimal(key.creditsTotal).sub(key.creditsUsed).sub(rows[0].held);
  const multiplier = retailMultiplier(key.amount, key.wholesaleCredits);
  const inputTokens = body.images || body.videoSeconds ? 0 : Math.ceil(body.buffer.length / 3);
  const quotes = new Map<string, Quote>();
  const backups = new Map<string, Quote>();
  let error: AppError | undefined;
  for (const { model, tariff, inFlight: _inFlight, held: _held, ...row } of rows) {
    if (!scope.tariffs.has(tariff)) continue;
    if (body.images && new Decimal(row.perRequest).lte(0)) continue;
    if (body.videoSeconds && new Decimal(row.perSecond).lte(0)) continue;
    try { validateMediaRate(body, row.mediaOptions); }
    catch (cause) {
      if (!(cause instanceof AppError)) throw cause;
      error ??= cause;
      continue;
    }
    const rate = { ...row, peakMultiplier: activePeakMultiplier(row.peakMultiplier, scope.at) };
    const bytes = model !== body.model && !endpoint.startsWith('/v1beta/')
      ? body.buffer.length + Buffer.byteLength(JSON.stringify(model)) - Buffer.byteLength(JSON.stringify(body.model))
      : body.buffer.length;
    if (model !== body.model && bytes > config.PROXY_MAX_BODY_BYTES) continue;
    const tokens = model === body.model ? inputTokens : Math.ceil(bytes / 3);
    const estimate = body.countOnly ? new Decimal(0) : calculateUsageCost({
      ...rate, inputTokens: tokens, outputTokens: body.outputBudget, cachedInputTokens: 0,
      imageCount: body.images, videoSeconds: body.videoSeconds ?? 0, cacheWrite1hTokens: body.cacheWrite ? tokens : 0,
    });
    const customerEstimate = retailUsageCost(estimate, multiplier);
    if (customerEstimate.gt(balance)) {
      error = new AppError(402, 'INSUFFICIENT_CREDITS', 'Not enough balance for this request. Reduce the output limit or add balance');
      continue;
    }
    (model === body.model ? quotes : backups).set(row.poolId, { rate, estimate, customerEstimate, tariff });
  }
  if (!quotes.size) throw error ?? unavailable();
  return { quotes, backups, fallback };
}

// One batch across the order's permitted pools. Never fetch the ciphertext
// or the complete provider catalogs for the candidates being compared.
async function candidates(tx: Tx, key: KeyContext, endpoint: string, model: string,
  quotes: Map<string, Quote>, previousId?: string, winner?: Bid) {
  return tx<Candidate[]>`
    WITH eligible AS MATERIALIZED (
      SELECT uc.id, uc.pool_id, uc.base_url, uc.routing_priority, uc.priority, uc.last_used_at,
        uc.slot_limit, uc.max_concurrency, uc.routing_retry_at, uc.spend_limit, uc.spend_used,
        uc.key_fingerprint, uc.provider_slug
      FROM verified_upstream_credentials uc
      WHERE uc.pool_id = ANY(${tx.array([...quotes.keys()])}::uuid[])
        AND ${model} = ANY(uc.available_models)
        AND (NOT uc.test_only OR ${key.paymentProvider === 'mock'})
        ${winner ? tx`AND uc.id = ${winner.id} AND uc.pool_id = ${winner.poolId}
          AND uc.catalog_valid_until > clock_timestamp()
          AND EXISTS (SELECT 1 FROM routable_pool_models r
            WHERE r.root_pool_id = ANY(ARRAY(SELECT model_pool_scope(${key.poolId}, ${key.paymentProvider === 'admin_grant'})))
              AND r.model = ${model} AND r.pool_id = uc.pool_id AND (to_jsonb(r) - 'root_pool_id')::text = ${winner.tariff})` : tx``}
    ), seats AS MATERIALIZED (
      SELECT c.upstream_credential_id, count(*) AS occupied, bool_or(c.assigned AND c.api_key_id = ${key.id}) AS own_seat
      FROM upstream_slot_claims c
      WHERE c.upstream_credential_id IN (SELECT id FROM eligible WHERE slot_limit IS NOT NULL)
      GROUP BY c.upstream_credential_id
    ), account_holds AS MATERIALIZED (
      SELECT provider_account, sum(reserved_cost) AS reserved
      FROM request_leases WHERE provider_account IS NOT NULL AND expires_at > now()
        AND id IS DISTINCT FROM ${previousId ?? null}::uuid GROUP BY provider_account
    )
    SELECT uc.id, uc.pool_id, uc.base_url, uc.routing_priority, uc.priority, uc.last_used_at,
      (uc.slot_limit IS NULL OR seats.own_seat IS TRUE OR COALESCE(seats.occupied, 0) < uc.slot_limit) AS seat,
      (uc.id = ${key.upstreamCredentialId} OR a.api_key_id IS NOT NULL) AS assigned,
      usage.in_flight, uc.max_concurrency, COALESCE(uc.routing_retry_at > now(), false) AS cooldown,
      account.provider AS provider_account,
      (CASE WHEN remote.external_id IS NOT NULL AND (NOT remote.present OR remote.status <> 'active' OR remote.expires_at <= now())
        THEN 0 ELSE LEAST(uc.spend_limit - uc.spend_used - usage.reserved,
          remote.quota_usd - remote.quota_used_usd - GREATEST(0, uc.spend_used - remote.local_spend_at_sync) - usage.reserved,
          account.balance_usd - account.debited_since_check - COALESCE(holds.reserved, 0)) END)::text AS remaining,
      speed.first_byte_ms, speed.bytes_per_second
    FROM eligible uc
    JOIN upstream_pools pool ON pool.id = uc.pool_id
    LEFT JOIN seats ON seats.upstream_credential_id = uc.id
    LEFT JOIN api_key_channel_assignments a ON a.api_key_id = ${key.id} AND a.pool_id = uc.pool_id AND a.upstream_credential_id = uc.id
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE l.in_flight)::int AS in_flight, COALESCE(sum(l.reserved_cost), 0) AS reserved
      FROM request_leases l WHERE l.upstream_credential_id = uc.id AND l.expires_at > now()
    ) usage
    LEFT JOIN upstream_route_stats speed ON speed.upstream_credential_id = uc.id AND speed.model = ${model}
      AND speed.endpoint = ${endpoint} AND speed.measured_at > now() - interval '30 minutes'
    LEFT JOIN provider_key_sync sync ON ${config.ceKeySyncEnabled} AND uc.base_url = 'https://codex-everywhere.com'
      AND sync.provider = 'codex-everywhere' AND sync.last_error IS NULL
      AND sync.checked_at > now() - ${config.CE_KEY_SYNC_INTERVAL_MS * 2} * interval '1 millisecond'
    LEFT JOIN LATERAL (
      SELECT k.* FROM provider_key_inventory k WHERE k.provider = sync.provider AND k.account_id = sync.account_id
        AND k.key_fingerprint = uc.key_fingerprint ORDER BY k.present DESC, k.checked_at DESC LIMIT 1
    ) remote ON true
    LEFT JOIN provider_balances account ON account.provider = CASE
      WHEN uc.base_url = 'https://codex-everywhere.com' THEN CASE WHEN ${config.ceBalanceMonitorEnabled} AND remote.present THEN sync.provider END
      WHEN pool.balance_provider IS NOT NULL THEN pool.balance_provider
      WHEN uc.provider_slug <> 'codex-everywhere' THEN uc.provider_slug END
      AND (pool.balance_provider IS NOT NULL OR (account.last_error IS NULL
        AND account.checked_at > now() - ${config.PROVIDER_BALANCE_CHECK_INTERVAL_MS * 2} * interval '1 millisecond'))
    LEFT JOIN account_holds holds ON holds.provider_account = account.provider
  `;
}

function eligible(rows: Candidate[], quotes: Map<string, Quote>, scope: RouteScope) {
  const bids: Bid[] = [];
  const targets = new Map<string, string | undefined>();
  let overloaded = false;
  let unfunded = false;
  for (const candidate of rows) {
    if (!candidate.seat || scope.tried.has(candidate.id)) continue;
    if (!targets.has(candidate.poolId)) targets.set(candidate.poolId, upstreamOrigin(candidate.baseUrl));
    const origin = targets.get(candidate.poolId);
    if (!origin || scope.offlineOrigins.has(origin)) continue;
    const quote = quotes.get(candidate.poolId)!;
    if (candidate.remaining !== null && (new Decimal(candidate.remaining).lte(0)
      || quote.estimate.toDecimalPlaces(8).gt(candidate.remaining))) { unfunded = true; continue; }
    if (candidate.cooldown || candidate.inFlight >= candidate.maxConcurrency) { overloaded = true; continue; }
    bids.push({ ...candidate, ...quote });
  }
  if (!bids.length) {
    if (overloaded) throw busy();
    if (unfunded || scope.tried.size) throw unavailable();
    throw new AppError(404, 'MODEL_NOT_AVAILABLE', 'This model is not currently available for your key');
  }
  // Spread retries across independent origins first, then pools, then credentials.
  if (scope.failedPools.size) {
    const otherOrigins = bids.filter(bid => !scope.failedOrigins.has(targets.get(bid.poolId)!));
    if (otherOrigins.length) return otherOrigins;
    const alternatives = bids.filter(bid => !scope.failedPools.has(bid.poolId));
    if (alternatives.length) return alternatives;
  }
  return bids;
}

// Anchor the price band to the absolute minimum. Keep the hot path linear.
// A new key gets a chance to establish its speed at equal price and load.
function rank(bids: Bid[], body: PreparedInference, scope: RouteScope) {
  let cheapest = bids[0]!.estimate;
  for (const bid of bids) if (bid.estimate.lt(cheapest)) cheapest = bid.estimate;
  const ceiling = cheapest.mul(new Decimal(100).add(scope.priceTolerance)).div(100);
  const bytes = body.images ? 256 * 1024 : Math.min(64 * 1024, Math.max(1024, body.outputBudget * 4));
  const duration = (bid: Bid) => bid.firstByteMs && bid.bytesPerSecond
    ? bid.firstByteMs + bytes * 1000 / bid.bytesPerSecond : Infinity;
  let cold = Infinity;
  for (const bid of bids) if (bid.estimate.lte(ceiling)) cold = Math.min(cold, duration(bid));
  if (!Number.isFinite(cold)) cold = 1;
  const load = (bid: Bid) => bid.inFlight / bid.maxConcurrency;
  const score = (bid: Bid) => (bid.firstByteMs === null ? cold : duration(bid)) * (1 + load(bid));
  function compare(a: Bid, b: Bid) {
    if (a.estimate.gt(ceiling) || b.estimate.gt(ceiling)) {
      const byPrice = a.estimate.cmp(b.estimate);
      if (byPrice) return byPrice;
    }
    return (scope.tried.size ? load(a) - load(b) : 0) || score(a) - score(b) || load(a) - load(b) || a.inFlight - b.inFlight ||
      a.estimate.cmp(b.estimate) || Number(a.firstByteMs !== null) - Number(b.firstByteMs !== null) ||
      b.routingPriority - a.routingPriority || b.priority - a.priority ||
      (a.lastUsedAt?.getTime() ?? 0) - (b.lastUsedAt?.getTime() ?? 0) || a.id.localeCompare(b.id);
  }
  const first = bids.reduce((best, bid) => compare(bid, best) < 0 ? bid : best);
  return { first, ordered: () => [...bids].sort(compare).map(bid => bid.id) };
}

async function lockBest(tx: Tx, bids: Bid[], body: PreparedInference, scope: RouteScope) {
  const { first, ordered } = rank(bids, body, scope);
  const columns = tx`SELECT uc.id, uc.encrypted_key, p.slug AS provider_slug, p.base_url
    FROM upstream_credentials uc JOIN upstream_pools p ON p.id = uc.pool_id`;
  const [winner] = await tx<CredentialContext[]>`${columns}
    WHERE uc.id = ${first.id} FOR NO KEY UPDATE OF uc ${bids.length > 1 ? tx`SKIP LOCKED` : tx``}`;
  if (winner) return winner;
  // Contended case: skip every locked credential in one round trip. If all
  // are locked, wait for the preferred one under the model DB lock timeout.
  const [alternate] = await tx<CredentialContext[]>`${columns}
    JOIN unnest(${tx.array(ordered())}::uuid[]) WITH ORDINALITY AS ranked(id, position) ON ranked.id = uc.id
    ORDER BY ranked.position LIMIT 1 FOR NO KEY UPDATE OF uc SKIP LOCKED`;
  if (alternate) return alternate;
  const [waiting] = await tx<CredentialContext[]>`${columns} WHERE uc.id = ${first.id} FOR NO KEY UPDATE OF uc`;
  if (!waiting) throw unavailable();
  return waiting;
}

async function claimSeat(tx: Tx, key: KeyContext, bid: Bid, model: string) {
  if (bid.assigned) return;
  if (bid.poolId === key.primaryPoolId) {
    await tx`UPDATE api_keys SET upstream_credential_id = ${bid.id}, updated_at = now() WHERE id = ${key.id}`;
  } else {
    // When another channel already covers this model the active lease alone
    // claims the backup seat. Don't permanently consume each failover pool.
    await tx`
      INSERT INTO api_key_channel_assignments (api_key_id, pool_id, upstream_credential_id)
      SELECT ${key.id}, ${bid.poolId}, ${bid.id}
      WHERE NOT EXISTS (
        SELECT 1 FROM customer_key_upstreams link
        JOIN upstream_credentials uc ON uc.id = link.upstream_credential_id
        JOIN upstream_pools p ON p.id = uc.pool_id
        JOIN model_rates r ON r.pool_id = p.id AND r.model = ${model} AND r.active
        WHERE link.api_key_id = ${key.id} AND p.id <> ${bid.poolId} AND p.protocol = ${bid.rate.protocol}
          AND ${model} = ANY(uc.available_models)
      )
      ON CONFLICT (api_key_id, pool_id) DO UPDATE SET upstream_credential_id = EXCLUDED.upstream_credential_id
    `;
  }
}

export async function selectRoute(tx: Tx, key: KeyContext, endpoint: string, body: PreparedInference,
  scope: RouteScope, previousId?: string) {
  const { quotes, backups, fallback } = await quoteRoutes(tx, key, endpoint, body, scope, previousId);
  try {
    return await selectModel(tx, key, endpoint, body, body.model, quotes, scope, previousId);
  } catch (error) {
    if (!fallback || !backups.size || !(error instanceof AppError) ||
      !['UPSTREAM_BUSY', 'UPSTREAM_UNAVAILABLE', 'MODEL_NOT_AVAILABLE'].includes(error.code)) throw error;
    try { return await selectModel(tx, key, endpoint, body, fallback, backups, scope, previousId); }
    catch (other) {
      if (other instanceof AppError && ['UPSTREAM_BUSY', 'UPSTREAM_UNAVAILABLE', 'MODEL_NOT_AVAILABLE'].includes(other.code)) throw error;
      throw other;
    }
  }
}

async function selectModel(tx: Tx, key: KeyContext, endpoint: string, body: PreparedInference, model: string,
  quotes: Map<string, Quote>, scope: RouteScope, previousId?: string) {
  // Retry a bounded number of admission races, always from a fresh snapshot.
  // Never perform one database query per credential.
  for (let race = 0; ; race++) {
    const rows = await candidates(tx, key, endpoint, model, quotes, previousId);
    // On a miss only, distinguish an unavailable provider (503) from a
    // model outside the verified catalog (404), without loading that catalog.
    if (!rows.length && !scope.tried.size && !(await tx`SELECT 1 FROM verified_upstream_credentials
        WHERE pool_id = ANY(${tx.array([...quotes.keys()])}::uuid[])
          AND (NOT test_only OR ${key.paymentProvider === 'mock'}) LIMIT 1`).length) throw unavailable();
    const bids = eligible(rows, quotes, scope);
    try {
      return await tx.savepoint(async inner => {
        const credential = await lockBest(inner, bids, body, scope);
        const bid = bids.find(item => item.id === credential.id)!;
        if (bid.providerAccount) {
          await inner`SELECT provider FROM provider_balances WHERE provider = ${bid.providerAccount} FOR NO KEY UPDATE`;
        }
        // A new READ COMMITTED statement sees any reservation committed
        // between ranking and locking. Only the winner needs a second check.
        const current = await candidates(inner, key, endpoint, model, quotes, previousId, bid);
        if (!current.length) throw unavailable();
        eligible(current, quotes, scope);
        if (current[0]!.providerAccount !== bid.providerAccount || current[0]!.baseUrl !== credential.baseUrl) throw unavailable();
        await claimSeat(inner, key, bid, model);
        return { credential, model, rate: bid.rate, estimate: bid.estimate, customerEstimate: bid.customerEstimate,
          providerAccount: bid.providerAccount };
      });
    } catch (error) {
      if (!(error instanceof AppError) || race >= 2 || bids.length === 1) throw error;
    }
  }
}
