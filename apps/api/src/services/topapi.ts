import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { encryptSecret, keyHint, upstreamKeyFingerprint } from '../lib/crypto.js';
import { catalogHeaders } from '../proxy/protocols.js';
import { recordProviderBalance } from './provider-balances.js';
import { topApiAccount, topApiOrigin, topApiPlan, topApiUnits, type TopChannel } from './topapi-catalog.js';

const settings = z.object({
  TOPAPI_USER_ID: z.string().regex(/^[1-9]\d{0,18}$/),
  TOPAPI_ACCESS_TOKEN: z.string().trim().min(16).max(4096).regex(/^[!-~]+$/),
});
const positiveId = z.number().int().positive().safe();
const account = z.object({ id: positiveId, status: z.literal(1), quota: z.number().int().safe() });
const tokenSchema = z.object({
  id: positiveId, name: z.string(), group: z.string(), user_id: positiveId, status: z.number(),
  model_limits_enabled: z.boolean(), model_limits: z.string(), cross_group_retry: z.boolean(),
  expired_time: z.number(), unlimited_quota: z.boolean(), allow_user_quota_query: z.boolean().optional(),
});
type Token = z.infer<typeof tokenSchema>;
type Channel = TopChannel & { apiKey: string; models: string[] };
export type TopAction = 'preview' | 'import' | 'provision';

async function readJson(response: Response) {
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('json')) {
    await response.body?.cancel();
    throw new Error('TOPAPI_HTTP_' + response.status);
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 2_097_152) throw new Error('TOPAPI_RESPONSE_LIMIT');
      parts.push(item.value);
    }
    const result = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (!result || typeof result !== 'object' || result.success === false) throw new Error('TOPAPI_REJECTED');
    return result as Record<string, unknown>;
  } finally { await reader.cancel().catch(() => undefined); }
}

class TopApiClient {
  constructor(readonly access: z.infer<typeof settings>, readonly request: typeof fetch) {}

  async management(path: string, data?: object) {
    const headers = new Headers({ accept: 'application/json', 'content-type': 'application/json',
      authorization: 'Bearer ' + this.access.TOPAPI_ACCESS_TOKEN, 'new-api-user': this.access.TOPAPI_USER_ID });
    return readJson(await this.request(topApiOrigin + '/api/' + path, {
      method: data ? 'POST' : 'GET', headers, ...(data ? { body: JSON.stringify(data) } : {}),
      redirect: 'error', signal: AbortSignal.timeout(20_000),
    }));
  }

  async list() {
    const records: Token[] = [];
    const seen = new Set<number>();
    for (let page = 1; page <= 50; page++) {
      const result = await this.management('token/?p=' + page + '&size=100');
      const data = z.object({ items: z.array(tokenSchema), total: z.number().int().nonnegative() }).parse(result.data);
      for (const token of data.items) {
        if (seen.has(token.id)) throw new Error('TOPAPI_PAGINATION');
        seen.add(token.id);
        records.push(token);
      }
      if (records.length === data.total) return records;
      if (!data.items.length || records.length > data.total) break;
    }
    throw new Error('TOPAPI_PAGINATION');
  }

  async create(channel: TopChannel) {
    await this.management('token/', {
      name: channel.name, group: channel.group, expired_time: -1, unlimited_quota: true, remain_quota: 0,
      model_limits_enabled: true, model_limits: channel.rates.map(r => r.model).join(','),
      cross_group_retry: false, allow_user_quota_query: false,
    });
  }

  checkRestrictions(channel: TopChannel, token: Token) {
    const expected = channel.rates.map(r => r.model);
    const specified = new Set(token.model_limits.split(','));
    if (String(token.user_id) !== this.access.TOPAPI_USER_ID || token.name !== channel.name ||
        token.group !== channel.group || token.status !== 1 || token.cross_group_retry || !token.model_limits_enabled ||
        token.expired_time !== -1 || !token.unlimited_quota || token.allow_user_quota_query ||
        specified.size !== expected.length || !expected.every(id => specified.has(id))) {
      throw new Error('TOPAPI_KEY_CONFLICT_' + channel.slug);
    }
    return expected;
  }

  async verify(channel: TopChannel, token: Token): Promise<Channel> {
    const expected = this.checkRestrictions(channel, token);
    const secret = await this.management('token/' + token.id + '/key', {});
    const { key } = z.object({ key: z.string().min(16).max(1900).regex(/^[!-~]+$/) }).parse(secret.data);
    const apiKey = key.startsWith('sk-') ? key : 'sk-' + key;
    const catalog = await readJson(await this.request(topApiOrigin + '/v1/models', {
      headers: catalogHeaders(channel.protocol, apiKey), redirect: 'error', signal: AbortSignal.timeout(15_000),
    }));
    const models = z.array(z.object({ id: z.string().min(1).max(200) })).max(2000).parse(catalog.data).map(r => r.id);
    if (!expected.every(model => models.includes(model))) throw new Error('TOPAPI_INCOMPLETE_CATALOG_' + channel.slug);
    return { ...channel, models: expected, apiKey };
  }
}

// Explicit operator action. No recurring key creation. The management token
// never travels in an inference header, and is never part of the CLI output.
export async function syncTopApi(action: TopAction, env = process.env, request: typeof fetch = fetch) {
  if (action !== 'preview' && action !== 'import' && action !== 'provision') throw new Error('TOPAPI_UNKNOWN_ACTION');
  const access = settings.parse(env);
  const api = new TopApiClient(access, request);
  const [user, status, prices, models, groups] = await Promise.all([
    api.management('user/self'), api.management('status'), api.management('pricing'),
    api.management('user/models'), api.management('user/self/groups'),
  ]);
  const current = account.parse(user.data);
  if (String(current.id) !== access.TOPAPI_USER_ID) throw new Error('TOPAPI_ACCOUNT_MISMATCH');
  z.object({ quota_per_unit: z.literal(topApiUnits), quota_display_type: z.literal('USD') }).parse(status.data);
  const plan = topApiPlan(prices, models.data, groups.data);
  const result = {
    account: topApiAccount, models: plan.reduce((sum, c) => sum + c.rates.length, 0),
    balanceUsd: Decimal.max(0, current.quota).div(topApiUnits).toFixed(8),
    pools: plan.map(c => ({ slug: c.slug, group: c.group, protocol: c.protocol, ratio: c.ratio, count: c.rates.length })),
  };
  if (action === 'preview') return result;
  const lock = await sql.reserve();
  try {
    const [acquired] = await lock`SELECT pg_try_advisory_lock(704219337) AS ok`;
    if (!acquired?.ok) throw new Error('TOPAPI_SYNC_BUSY');
    try {
      const [root] = await sql`SELECT id FROM upstream_pools WHERE slug = ${config.DEFAULT_UPSTREAM_SLUG}
        AND parent_pool_id IS NULL AND active`;
      if (!root) throw new Error('TOPAPI_PRODUCT_POOL_MISSING');
      const [source] = await sql`SELECT origin, remote_user_id FROM provider_balance_sources WHERE provider = ${topApiAccount}`;
      if (source && (source.origin !== topApiOrigin || source.remoteUserId !== access.TOPAPI_USER_ID)) {
        throw new Error('TOPAPI_ACCOUNT_CONFLICT');
      }
      const conflicts = await sql`SELECT slug FROM upstream_pools WHERE slug IN ${sql(plan.map(c => c.slug))}
        AND (base_url <> ${topApiOrigin} OR parent_pool_id IS DISTINCT FROM ${root.id}
          OR balance_provider IS DISTINCT FROM ${topApiAccount})`;
      if (conflicts.length) throw new Error('TOPAPI_POOL_CONFLICT');
      // Check the schema before requesting any new keys.
      await sql`SELECT long_output_multiplier, responses_only FROM model_rates LIMIT 0`;
      const tokens = await api.list();
      const missing: TopChannel[] = [];
      for (const channel of plan) {
        const matches = tokens.filter(t => t.name === channel.name);
        if (matches.length > 1) throw new Error('TOPAPI_KEY_CONFLICT_' + channel.slug);
        if (matches[0]) api.checkRestrictions(channel, matches[0]);
        else missing.push(channel);
      }
      if (missing.length && action !== 'provision') throw new Error('TOPAPI_KEYS_MISSING');
      // A renamed or revoked remote key may still own a local slot.
      if (missing.length && (await sql`SELECT 1 FROM upstream_pools p JOIN upstream_credentials k ON k.pool_id = p.id
        WHERE p.slug IN ${sql(missing.map(c => c.slug))} AND k.deleted_at IS NULL LIMIT 1`).length) {
        throw new Error('TOPAPI_KEY_CONFLICT');
      }
      // After a timeout, stop. The next explicit run reconciles by exact name.
      for (const channel of missing) await api.create(channel);
      const refreshed = missing.length ? await api.list() : tokens;
      const verified: Channel[] = [];
      for (const channel of plan) {
        const matches = refreshed.filter(t => t.name === channel.name);
        if (matches.length !== 1) throw new Error('TOPAPI_KEY_CONFLICT_' + channel.slug);
        verified.push(await api.verify(channel, matches[0]!));
      }
      await install(root.id, api, verified);
      return { ...result, created: missing.length, verified: verified.length };
    } finally { await lock`SELECT pg_advisory_unlock(704219337)`; }
  } finally { lock.release(); }
}

async function install(rootId: string, api: TopApiClient, channels: Channel[]) {
  const { TOPAPI_USER_ID: userId, TOPAPI_ACCESS_TOKEN: token } = api.access;
  const [old] = await sql`SELECT debited_since_check::text AS spent, checked_at::text AS stamp FROM provider_balances
    WHERE provider = ${topApiAccount}`;
  const latest = account.parse((await api.management('user/self')).data);
  if (String(latest.id) !== userId) throw new Error('TOPAPI_ACCOUNT_MISMATCH');
  await sql.begin(async tx => {
    const [accountRow] = await tx`SELECT checked_at::text AS stamp FROM provider_balances
      WHERE provider = ${topApiAccount} FOR UPDATE`;
    if (old?.stamp !== accountRow?.stamp) throw new Error('TOPAPI_BALANCE_CHANGED');
    await recordProviderBalance(topApiAccount, Decimal.max(latest.quota, 0).div(topApiUnits).toFixed(8), tx, old?.spent);
    const saved = await tx`INSERT INTO provider_balance_sources (provider, origin, adapter, endpoint, field_path, units_per_usd,
      auth_type, remote_user_id, encrypted_token, token_fingerprint)
      VALUES (${topApiAccount}, ${topApiOrigin}, 'newapi', '/api/user/self', 'data.quota', ${topApiUnits},
        'bearer', ${userId}, ${encryptSecret(token)}, ${upstreamKeyFingerprint(token)})
      ON CONFLICT (provider) DO UPDATE SET encrypted_token = EXCLUDED.encrypted_token, token_fingerprint = EXCLUDED.token_fingerprint,
        last_polled_at = now()
      WHERE provider_balance_sources.remote_user_id = EXCLUDED.remote_user_id
        AND provider_balance_sources.origin = EXCLUDED.origin AND provider_balance_sources.adapter = 'newapi'
      RETURNING id`;
    if (!saved.length) throw new Error('TOPAPI_ACCOUNT_CONFLICT');
    const validMs = Math.max(180_000, config.UPSTREAM_HEALTH_INTERVAL_MS * 2);
    for (const channel of channels) {
      const [pool] = await tx`INSERT INTO upstream_pools
        (name, slug, base_url, protocol, credential_capacity, parent_pool_id, balance_provider)
        VALUES (${'TopAPI · ' + channel.group}, ${channel.slug}, ${topApiOrigin}, ${channel.protocol},
          ${config.USERS_PER_UPSTREAM_KEY}, ${rootId}, ${topApiAccount})
        ON CONFLICT (slug) DO UPDATE SET updated_at = now()
        WHERE upstream_pools.parent_pool_id = EXCLUDED.parent_pool_id AND upstream_pools.protocol = EXCLUDED.protocol
          AND upstream_pools.base_url = EXCLUDED.base_url AND upstream_pools.balance_provider = EXCLUDED.balance_provider
        RETURNING id`;
      if (!pool) throw new Error('TOPAPI_POOL_CONFLICT');
      const rates = channel.rates.map(r => ({
        pool_id: pool.id, model: r.model, input_per_million: r.input, cached_input_per_million: r.cached,
        output_per_million: r.output, per_request: r.perRequest, long_context_threshold: r.threshold,
        media_options: tx.json(r.mediaOptions), long_context_multiplier: r.inputMultiplier, long_output_multiplier: r.outputMultiplier, responses_only: r.responsesOnly,
      }));
      await tx`INSERT INTO model_rates ${tx(rates)}
        ON CONFLICT (pool_id, model) DO UPDATE SET input_per_million = EXCLUDED.input_per_million,
          output_per_million = EXCLUDED.output_per_million, cached_input_per_million = EXCLUDED.cached_input_per_million,
          per_request = EXCLUDED.per_request, long_context_threshold = EXCLUDED.long_context_threshold,
          long_context_multiplier = EXCLUDED.long_context_multiplier, long_output_multiplier = EXCLUDED.long_output_multiplier,
          responses_only = EXCLUDED.responses_only, media_options = EXCLUDED.media_options, updated_at = now()`;
      const fingerprint = upstreamKeyFingerprint(channel.apiKey);
      const [existing] = await tx<{ poolId: string; deletedAt: Date | null; allowedModels: string[] | null }[]>`
        SELECT pool_id, deleted_at, allowed_models FROM upstream_credentials WHERE key_fingerprint = ${fingerprint} FOR UPDATE`;
      if (existing && existing.poolId !== pool.id) throw new Error('TOPAPI_KEY_POOL_MISMATCH');
      if (existing && (existing.deletedAt || !existing.allowedModels ||
        existing.allowedModels.length !== channel.models.length || !channel.models.every(m => existing.allowedModels?.includes(m)))) {
        throw new Error('TOPAPI_KEY_CONFLICT_' + channel.slug);
      }
      if (existing) {
        // Refresh the verified catalog, keeping manual suspensions and spend limits.
        await tx`UPDATE upstream_credentials SET provider_models = ${tx.array(channel.models)}::text[],
          last_health_at = now(), last_error = NULL, status = 'ACTIVE',
          catalog_valid_until = now() + ${validMs} * interval '1 millisecond'
          WHERE key_fingerprint = ${fingerprint} AND status IN ('ACTIVE','DEGRADED')
            AND (spend_limit IS NULL OR spend_used < spend_limit)`;
      } else {
        const collision = await tx`SELECT 1 FROM upstream_credentials WHERE pool_id = ${pool.id} AND deleted_at IS NULL`;
        if (collision.length) throw new Error('TOPAPI_KEY_CONFLICT_' + channel.slug);
        await tx`INSERT INTO upstream_credentials (pool_id, label, encrypted_key, key_hint, key_fingerprint,
            status, max_concurrency, allowed_models, provider_models, last_health_at, catalog_valid_until)
          VALUES (${pool.id}, ${channel.name}, ${encryptSecret(channel.apiKey)}, ${keyHint(channel.apiKey)}, ${fingerprint}, 'ACTIVE', 2,
            ${tx.array(channel.models)}::text[], ${tx.array(channel.models)}::text[], now(),
            now() + ${validMs} * interval '1 millisecond')`;
      }
    }
  });
}

export function topApiError(error: unknown) {
  if (error instanceof Error && /^TOPAPI_[A-Z0-9_]+(?:topapi-[a-z-]+)?$/.test(error.message)) return error.message;
  if (error instanceof z.ZodError) return 'TOPAPI_INVALID_CONFIGURATION_OR_RESPONSE';
  return 'TOPAPI_SYNC_FAILED';
}
