import { testPaymentAllowed } from '../services/payment-options.js';
import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import { Decimal } from 'decimal.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { sha256 } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { proxyAccountingAnomalies, routeSelectionDuration, usageCost } from '../observability/metrics.js';
import { RouteScope, selectRoute, unavailable } from './routing.js';
import { calculateUsageCost, retailMultiplier, retailUsageCost } from '../services/pricing.js';
import type { PreparedInference } from './request.js';
import type { Protocol } from './protocols.js';
import type { Usage } from './usage.js';
import type { MediaOptions } from './media.js';

export interface KeyContext {
  id: string;
  modelFallbacks?: { from: string; to: string }[];
  status: string;
  creditsTotal: string;
  creditsUsed: string;
  concurrencyLimit: number;
  expiresAt: Date | null;
  upstreamCredentialId: string;
  primaryPoolId: string;
  poolId: string;
  amount: string;
  paymentProvider: string;
  testPayment: boolean;
  wholesaleCredits: string;
  userStatus: string;
  poolActive: boolean;
}

export interface CredentialContext {
  id: string;
  encryptedKey: string;
  providerSlug: string;
  baseUrl: string;
}

export interface ModelRate {
  poolId: string;
  protocol: Protocol;
  inputPerMillion: string;
  outputPerMillion: string;
  cachedInputPerMillion: string;
  perRequest: string;
  perSecond: string;
  mediaOptions: MediaOptions;
  longContextThreshold: number | null;
  longContextMultiplier: string;
  longOutputMultiplier?: string;
  peakMultiplier: string | number;
}

export interface LeaseContext {
  id: string;
  servedModel?: string;
  requestId: string;
  key: KeyContext;
  credential: CredentialContext;
  rate: ModelRate;
}

export { unavailable };
type Outcome = 'SUCCEEDED' | 'FAILED' | 'CANCELLED';

export const emptyUsage: Usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, imageCount: 0, estimated: false };

export function keyHash(request: FastifyRequest): string {
  const token = request.headers.authorization?.match(/^Bearer\s+(\S{1,300})$/i)?.[1]
    ?? request.headers['x-api-key'] ?? request.headers['x-goog-api-key'];
  if (typeof token !== 'string' || !/^\S{1,300}$/.test(token)) throw new AppError(401, 'INVALID_API_KEY', 'Missing or invalid API key');
  return sha256(token);
}

export async function resolveKey(db: postgres.Sql | postgres.TransactionSql, hash: string, lock = false, allowSpent = false): Promise<KeyContext> {
  const [key] = await db<KeyContext[]>`
    SELECT ak.id, ak.status, ak.credits_total::text, ak.credits_used::text, ak.concurrency_limit, ak.expires_at, ak.model_fallbacks,
      ak.upstream_credential_id, uc.pool_id AS primary_pool_id, o.pool_id,
      COALESCE(o.credit_amount, o.amount)::text AS amount, o.payment_provider, o.wholesale_credits::text,
      (o.payment_provider = 'mock' OR COALESCE(o.metadata->>'testPayment' = 'true', false)) AS test_payment,
      u.status AS user_status, up.active AS pool_active
    FROM api_keys ak JOIN users u ON u.id = ak.user_id
    JOIN orders o ON o.id = ak.order_id
    JOIN upstream_credentials uc ON uc.id = ak.upstream_credential_id
    JOIN upstream_pools up ON up.id = o.pool_id
    WHERE ak.key_hash = ${hash}
    ${lock ? db`FOR UPDATE OF ak` : db``}
  `;
  if (!key) throw new AppError(401, 'INVALID_API_KEY', 'Invalid API key');
  if (key.testPayment && !testPaymentAllowed(key.paymentProvider)) {
    throw new AppError(403, 'TEST_KEY_DISABLED', 'Test payment keys are not enabled in this environment');
  }
  if (key.userStatus !== 'ACTIVE') throw new AppError(403, 'USER_INACTIVE', 'This account is suspended');
  if (!allowSpent && (key.status === 'EXHAUSTED' || (key.status === 'ACTIVE' && new Decimal(key.creditsUsed).gte(key.creditsTotal)))) {
    throw new AppError(402, 'CREDITS_EXHAUSTED', 'API key credits are exhausted');
  }
  if (key.status === 'EXPIRED' || (key.expiresAt && key.expiresAt.getTime() <= Date.now())) {
    throw new AppError(403, 'API_KEY_EXPIRED', 'API key has expired');
  }
  if (key.status !== 'ACTIVE' && !(allowSpent && key.status === 'EXHAUSTED')) throw new AppError(403, 'API_KEY_INACTIVE', 'API key is inactive');
  if (!allowSpent && !key.poolActive && key.paymentProvider !== 'admin_grant') throw unavailable();
  return key;
}

export async function acquireLease(hash: string, endpoint: string, requestBody: PreparedInference,
  db: postgres.Sql | postgres.TransactionSql = sql, scope = new RouteScope(), previous?: LeaseContext): Promise<LeaseContext> {
  const { model } = requestBody;
  assertVideoGenerationAllowed(endpoint, Boolean(requestBody.videoSeconds));
  const acquire = async (transaction: postgres.TransactionSql) => {
    const key = await resolveKey(transaction, hash, true);
    if (previous && (previous.key.id !== key.id || previous.key.poolId !== key.poolId)) throw unavailable();
    const { credential, rate, estimate, customerEstimate, providerAccount, model: servedModel } =
      await selectRoute(transaction, key, endpoint, requestBody, scope, previous?.id);
    // Never open a second client slot. Either the lease, the single ledger row
    // and (for async jobs) its snapshot move together, or the old hold survives.
    if (previous) {
      const [moved] = await transaction`
        UPDATE request_leases SET upstream_credential_id = ${credential.id}, provider_account = ${providerAccount},
          reserved_cost = ${estimate.toFixed(8)}, retail_reserved_cost = ${customerEstimate.toFixed(8)}
        WHERE id = ${previous.id} AND api_key_id = ${key.id} AND upstream_credential_id = ${previous.credential.id}
          AND in_flight AND expires_at > clock_timestamp() RETURNING id
      `;
      const [record] = await transaction`
        UPDATE usage_records SET upstream_credential_id = ${credential.id}, model = ${servedModel}, route_attempts = route_attempts + 1
        WHERE request_id = ${previous.requestId} AND api_key_id = ${key.id} AND status = 'STARTED'
          AND upstream_credential_id = ${previous.credential.id} AND endpoint = ${endpoint} AND model = ${previous.servedModel ?? model} RETURNING id
      `;
      if (!moved || !record) throw unavailable();
      return { id: previous.id, requestId: previous.requestId, key, credential, rate, servedModel };
    }
    const requestId = randomUUID();
    const [lease] = await transaction<{ id: string }[]>`
      WITH reservation AS (
        INSERT INTO request_leases (api_key_id, upstream_credential_id, expires_at, reserved_cost, retail_reserved_cost, provider_account)
        VALUES (${key.id}, ${credential.id}, now() + ${scope.timeoutMs + 60_000} * interval '1 millisecond',
          ${estimate.toFixed(8)}, ${customerEstimate.toFixed(8)}, ${providerAccount}) RETURNING id
      ), ledger AS (
        INSERT INTO usage_records (api_key_id, upstream_credential_id, request_id, endpoint, requested_model, model, status)
        VALUES (${key.id}, ${credential.id}, ${requestId}, ${endpoint}, ${model}, ${servedModel}, 'STARTED')
      )
      SELECT id FROM reservation
    `;
    if (!lease) throw new Error('Request lease was not created');
    return { id: lease.id, requestId, key, credential, rate, servedModel };
  };
  const end = routeSelectionDuration.startTimer();
  try { return await ('savepoint' in db ? acquire(db) : db.begin(acquire)); }
  finally { end(); }
}

export function assertVideoGenerationAllowed(endpoint: string, video = false): void {
  if (!config.VIDEO_GENERATION_ENABLED && (endpoint === '/v1/videos' || video)) {
    throw new AppError(503, 'VIDEO_GENERATION_DISABLED', 'Video generation is temporarily disabled');
  }
}

export async function finalizeUsage(lease: LeaseContext, model: string, result: {
  usage: Usage | null; status: Outcome; httpStatus?: number | undefined; errorCode?: string | undefined;
}, db: postgres.Sql | postgres.TransactionSql = sql): Promise<void> {
  const { usage, status, httpStatus, errorCode } = result;
  const accounting = usage ?? emptyUsage;
  const measuredCost = usage ? calculateUsageCost({ ...usage, ...lease.rate }) : new Decimal(0);
  const cost = measuredCost.toDecimalPlaces(8);
  const settle = async (transaction: postgres.TransactionSql) => {
    const [balance] = await transaction<{ remaining: string }[]>`
      SELECT GREATEST(credits_total - credits_used, 0)::text AS remaining
      FROM api_keys WHERE id = ${lease.key.id} FOR UPDATE
    `;
    const charge = Decimal.min(balance?.remaining ?? 0,
      retailUsageCost(measuredCost, retailMultiplier(lease.key.amount, lease.key.wholesaleCredits)));
    const updated = await transaction`
      UPDATE usage_records SET input_tokens = ${accounting.inputTokens}, output_tokens = ${accounting.outputTokens},
        cached_input_tokens = ${accounting.cachedInputTokens}, image_count = ${accounting.imageCount}, video_seconds = ${accounting.videoSeconds ?? 0},
        cache_write_5m_tokens = ${accounting.cacheWrite5mTokens ?? 0}, cache_write_1h_tokens = ${accounting.cacheWrite1hTokens ?? 0},
        cost = ${cost.toFixed(8)}, retail_cost = ${charge.toFixed(8)}, status = ${status}, http_status = ${httpStatus ?? null},
        error_code = ${errorCode ?? (accounting.estimated ? 'ESTIMATED_USAGE' : null)}, completed_at = now()
      WHERE request_id = ${lease.requestId} AND api_key_id = ${lease.key.id}
        AND upstream_credential_id = ${lease.credential.id} AND status = 'STARTED'
      RETURNING id, (SELECT provider_account FROM request_leases WHERE id = ${lease.id}) AS provider_account
    `;
    // A replay must neither charge twice nor release/extend an existing hold.
    if (!updated.length) return false;
    if (cost.gt(0) || charge.gt(0)) {
      await transaction`
        UPDATE api_keys SET credits_used = credits_used + ${charge.toFixed(8)}, last_used_at = now(),
          status = CASE WHEN status = 'ACTIVE' AND credits_used + ${charge.toFixed(8)} >= credits_total THEN 'EXHAUSTED' ELSE status END,
          updated_at = now() WHERE id = ${lease.key.id}
      `;
      await transaction`
        UPDATE upstream_credentials SET spend_used = spend_used + ${cost.toFixed(8)},
          status = CASE WHEN status IN ('ACTIVE', 'DEGRADED') AND spend_limit IS NOT NULL
            AND spend_used + ${cost.toFixed(8)} >= spend_limit THEN 'EXHAUSTED' ELSE status END,
          last_used_at = now(), updated_at = now() WHERE id = ${lease.credential.id}
      `;
      if (updated[0]!.providerAccount) {
        await transaction`UPDATE provider_balances SET debited_since_check = debited_since_check + ${cost.toFixed(8)}
          WHERE provider = ${updated[0]!.providerAccount}`;
      }
    }
    if (errorCode?.includes('UNCONFIRMED')) {
      // The HTTP request has ended, but its final bill is unknown. Release its
      // execution slot while keeping money reserved against repeated cancellations.
      await transaction`UPDATE request_leases SET in_flight = false,
        expires_at = ${new Date(Date.now() + config.PROXY_UNCONFIRMED_COOLDOWN_MS)}
        WHERE id = ${lease.id}`;
    } else await transaction`DELETE FROM request_leases WHERE id = ${lease.id}`;
    return updated.length > 0;
  };
  const posted = 'savepoint' in db ? await settle(db) : await db.begin(settle);
  if (posted && cost.gt(0)) usageCost.inc({ provider: lease.credential.providerSlug, model: lease.servedModel ?? model }, cost.toNumber());
  if (posted && (accounting.estimated || errorCode?.includes('UNCONFIRMED'))) {
    proxyAccountingAnomalies.inc({ provider: lease.credential.providerSlug, kind: accounting.estimated ? 'estimated' : 'unconfirmed' });
  }
}

