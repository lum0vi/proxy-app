import { visibleOrder } from '../services/payment-options.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { Decimal } from 'decimal.js';
import { requireAdmin } from '../auth/session.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { encryptSecret, keyHint, upstreamKeyFingerprint } from '../lib/crypto.js';
import { AppError, assertFound } from '../lib/errors.js';
import { upstreamOrigin } from '../lib/upstream-url.js';
import { protocols } from '../proxy/protocols.js';
import { adminVideoRoutes } from '../proxy/videos.js';
import { isDuplicateUpstreamKey, refreshUpstreamCatalog } from '../services/upstream-catalog.js';
import { updateUserAccess } from '../services/user-access.js';
import { providerBalanceStatus } from '../services/provider-balances.js';
import { balanceSourceSchema } from '../services/balance-api.js';
import { connectBalance, disconnectBalance, pollBalances } from '../services/balance-sources.js';
import { listProviderKeys, listUserKeys, requestProviderKeyRefresh } from '../services/provider-keys.js';
import type { AuthenticatedRequest } from '../types.js';
import { createTrialKey, revokeTrialKey, trialKeySchema } from '../services/trial-keys.js';
import { changesSchema } from '../services/setting-definitions.js';
import { adminSettings } from '../services/settings.js';

const poolSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().regex(/^[a-z0-9-]+$/).max(80),
  baseUrl: z.string().url().refine(value => !!upstreamOrigin(value), 'Use a plain HTTPS API base URL (HTTP is allowed in development)')
    .transform((value) => value.replace(/\/+$/, '').replace(/\/v1(?:beta)?$/, '')),
  credentialCapacity: z.number().int().min(1).max(1000).default(() => config.USERS_PER_UPSTREAM_KEY),
  protocol: z.enum(protocols).default('OPENAI'),
  parentPoolId: z.string().uuid().nullable().default(null),
  routingPriority: z.number().int().min(0).max(10_000).default(0),
  active: z.boolean().default(true),
});

const allowedModels = z.array(z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f*]+$/))
  .min(1).max(1000).refine(ids => new Set(ids).size === ids.length, 'Choose each model only once')
  .nullable().optional();

const credentialSchema = z.object({
  label: z.string().trim().min(2).max(100),
  apiKey: z.string().trim().min(8).max(2000),
  priority: z.number().int().min(0).max(10_000).default(100),
  maxConcurrency: z.number().int().min(1).max(1000).default(8),
  spendLimit: z.string().regex(/^\d+(?:\.\d+)?$/).nullable().optional(),
  testOnly: z.boolean().default(false),
  allowedModels,
});

async function validateSelection(tx: TransactionSql, poolId: string, models: string[], previous: string[] | null = null) {
  // An old selection may contain a retired model. Keeping or removing it is
  // safe, but new choices must be priced on this exact provider channel.
  const existing = new Set(previous);
  const added = models.filter(id => !existing.has(id));
  if (!added.length) return;
  const priced = await tx`
    SELECT model FROM model_rates WHERE pool_id = ${poolId} AND model = ANY(${tx.array(added)}::text[])
      AND active AND GREATEST(input_per_million, output_per_million, cached_input_per_million, per_request, per_second) > 0
    FOR SHARE
  `;
  if (priced.length !== added.length) {
    throw new AppError(400, 'INVALID_MODEL_SELECTION', 'Choose models with active rates for this provider');
  }
}
// Call while holding the credential row lock. Pending generations and video
// downloads must keep using the exact secret on which they were accepted.
async function assertCredentialIdle(tx: TransactionSql, id: string) {
  const [blocked] = await tx`
    SELECT 1 WHERE EXISTS (
      SELECT 1 FROM request_leases WHERE upstream_credential_id = ${id} AND expires_at > now()
    ) OR EXISTS (
      SELECT 1 FROM video_jobs WHERE upstream_credential_id = ${id} AND (
        state NOT IN ('COMPLETED', 'FAILED') OR (state = 'COMPLETED' AND (expires_at IS NULL OR expires_at > now()))
      )
    ) OR EXISTS (
      SELECT 1 FROM ce_key_provisioning_jobs WHERE credential_id = ${id}
    )
  `;
  if (blocked) throw new AppError(409, 'CREDENTIAL_IN_USE', 'The key is still needed for active requests, accessible videos, or CE provisioning.');
}

const keyListQuery = z.object({
  activeOnly: z.enum(['true', 'false']).default('true').transform(value => value === 'true'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const productSchema = z.object({
  poolId: z.string().uuid(),
  name: z.string().trim().min(2).max(100),
  slug: z.string().regex(/^[a-z0-9-]+$/).max(80),
  description: z.string().max(1000).default(''),
  wholesaleCredits: z.string().regex(/^\d+(?:\.\d+)?$/),
  currency: z.string().transform((value) => value.toUpperCase()).pipe(z.literal('USD')),
  durationDays: z.number().int().positive().nullable().optional(),
  concurrencyLimit: z.number().int().min(1).max(1000),
  active: z.boolean().default(true),
});

const rateSchema = z.object({
  poolId: z.string().uuid(),
  model: z.string().trim().min(1).max(200),
  inputPerMillion: z.string().regex(/^\d+(?:\.\d+)?$/),
  outputPerMillion: z.string().regex(/^\d+(?:\.\d+)?$/),
  cachedInputPerMillion: z.string().regex(/^\d+(?:\.\d+)?$/),
  perRequest: z.string().regex(/^\d+(?:\.\d+)?$/).default('0'),
  perSecond: z.string().regex(/^\d+(?:\.\d+)?$/).default('0'),
  mediaOptions: z.record(z.string().regex(/^(n|seconds|size|quality|background|input_fidelity|resolution|aspect_ratio|audio|operations)$/),
    z.array(z.union([z.string().min(1).max(100), z.number().finite(), z.boolean()])).min(1).max(30)).default({}),
  longContextThreshold: z.number().int().positive().nullable().default(null),
  longContextMultiplier: z.string().regex(/^\d+(?:\.\d+)?$/).default('1'),
  longOutputMultiplier: z.string().regex(/^\d{1,5}(?:\.\d{1,4})?$/).refine(v => Number(v) >= 1).nullable().optional(),
  peakMultiplier: z.number().min(1).max(10).optional(),
  active: z.boolean().default(true),
});

async function audit(request: FastifyRequest, action: string, entityType: string, entityId?: string, metadata = {}, db: typeof sql | TransactionSql = sql) {
  const user = (request as AuthenticatedRequest).authUser;
  const rawIp = request.ip;
  await db`
    INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata, ip_address)
    VALUES (${user.id}, ${action}, ${entityType}, ${entityId ?? null}, ${db.json(metadata)}, ${rawIp})
  `;
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAdmin);
  await adminVideoRoutes(app);

  app.get('/api/admin/settings', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
    return adminSettings();
  });

  app.patch('/api/admin/settings', { bodyLimit: 512 * 1024 }, async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    return adminSettings({ actorId: (request as AuthenticatedRequest).authUser.id, ip: request.ip,
      input: changesSchema.parse(request.body) });
  });

  app.get('/api/admin/provider-keys', request => listProviderKeys(keyListQuery.parse(request.query)));

  app.post('/api/admin/provider-keys/refresh', async (request, reply) => {
    if (!config.ceKeySyncEnabled) throw new AppError(409, 'CE_KEY_SYNC_DISABLED', 'Enable CE_KEY_SYNC_ENABLED in the environment');
    await requestProviderKeyRefresh();
    await audit(request, 'REFRESH', 'PROVIDER_KEYS');
    return reply.code(202).send({ queued: true });
  });

  app.get('/api/admin/users/:id/keys', async request => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return assertFound(await listUserKeys(id, keyListQuery.parse(request.query)), 'USER_NOT_FOUND', 'User not found');
  });

  app.post('/api/admin/users/:id/trial-keys', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const result = await createTrialKey({ userId: id, actorId: (request as AuthenticatedRequest).authUser.id, ip: request.ip }, trialKeySchema.parse(request.body));
    return reply.header('cache-control', 'private, no-store').code(result.created ? 201 : 200).send(result);
  });

  app.post('/api/admin/users/:id/trial-keys/:keyId/revoke', async (request, reply) => {
    const { id, keyId } = z.object({ id: z.string().uuid(), keyId: z.string().uuid() }).parse(request.params);
    await revokeTrialKey({ userId: id, actorId: (request as AuthenticatedRequest).authUser.id, ip: request.ip }, keyId);
    return reply.code(204).send();
  });

  app.get('/api/admin/provider-balances', async (_request, reply) => reply.header('cache-control', 'private, no-store').send({
    monitoring: { ceEnabled: config.ceBalanceMonitorEnabled, intervalMs: config.PROVIDER_BALANCE_CHECK_INTERVAL_MS,
      smtpConfigured: Boolean(config.SMTP_HOST), lowThresholdUsd: config.PROVIDER_BALANCE_LOW_USD },
    balances: await providerBalanceStatus(),
  }));

  app.post('/api/admin/provider-balances', { bodyLimit: 16_384, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const body = balanceSourceSchema.parse(request.body);
    const result = await connectBalance(body);
    await audit(request, 'CONNECT', 'PROVIDER_BALANCE', result.id, { adapter: body.adapter, poolIds: body.poolIds });
    return reply.code(201).send(result);
  });
  app.post('/api/admin/provider-balances/:id/refresh', async request => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await pollBalances(id);
    return { ok: true };
  });
  app.delete('/api/admin/provider-balances/:id', async request => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await disconnectBalance(id);
    await audit(request, 'DISCONNECT', 'PROVIDER_BALANCE', id);
    return { ok: true };
  });

  app.get('/api/admin/stats', async () => {
    const [stats] = await sql<Record<string, unknown>[]>`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM api_keys WHERE status = 'ACTIVE') AS active_keys,
        (SELECT count(*)::int FROM upstream_credentials WHERE status IN ('ACTIVE', 'DEGRADED')) AS upstream_keys,
        (SELECT COALESCE(sum(COALESCE(credit_amount, amount)), 0)::text FROM orders WHERE status IN ('PAID', 'FULFILLED')
          AND payment_provider NOT IN ('mock', 'admin_grant') AND COALESCE(metadata->>'testPayment', 'false') <> 'true') AS gross_revenue,
        (SELECT COALESCE(sum(ur.cost), 0)::text FROM usage_records ur JOIN api_keys ak ON ak.id = ur.api_key_id
          JOIN orders o ON o.id = ak.order_id WHERE o.payment_provider <> 'mock' AND COALESCE(o.metadata->>'testPayment', 'false') <> 'true') AS wholesale_cost,
        (SELECT COALESCE(sum(ur.retail_cost), 0)::text FROM usage_records ur JOIN api_keys ak ON ak.id = ur.api_key_id
          JOIN orders o ON o.id = ak.order_id WHERE o.payment_provider NOT IN ('mock', 'admin_grant') AND COALESCE(o.metadata->>'testPayment', 'false') <> 'true') AS usage_revenue,
        (SELECT COALESCE(sum(ur.cost), 0)::text FROM usage_records ur JOIN api_keys ak ON ak.id = ur.api_key_id
          JOIN orders o ON o.id = ak.order_id WHERE o.payment_provider = 'admin_grant') AS trial_wholesale_cost,
        (SELECT count(*)::int FROM usage_records WHERE error_code LIKE '%UNCONFIRMED%' OR status = 'STARTED') AS unsettled_usage,
        (SELECT count(*)::int FROM orders WHERE status = 'PENDING') AS pending_orders,
        (SELECT count(*)::int FROM orders WHERE status = 'PAID') AS paid_orders
    `;
    const usageRevenue = new Decimal(String(stats?.usageRevenue ?? 0));
    const wholesaleUsd = new Decimal(String(stats?.wholesaleCost ?? 0));
    const markup = new Decimal(config.PRICE_MARKUP);
    return { stats: { ...stats, usageGrossProfit: usageRevenue.sub(wholesaleUsd).toFixed(8) },
      economics: { markup: markup.toString(), grossMarginPercent: new Decimal(1).sub(new Decimal(1).div(markup)).mul(100).toFixed(2),
        exampleRevenue: '20', exampleCost: new Decimal(20).div(markup).toFixed(2),
        exampleGrossProfit: new Decimal(20).sub(new Decimal(20).div(markup)).toFixed(2) } };
  });

  app.get('/api/admin/pools', async () => {
    const pools = await sql<Record<string, unknown>[]>`
      SELECT up.id, up.name, up.slug, up.base_url, up.protocol, up.parent_pool_id, up.routing_priority, up.credential_capacity, up.active,
        upstream_key_slot_limit(up.credential_capacity) AS slot_limit,
        (SELECT count(*)::int FROM upstream_credentials uc WHERE uc.pool_id = up.id AND uc.deleted_at IS NULL) AS credential_count,
        COALESCE((SELECT sum(s.assigned)::int FROM sellable_upstream_slots s WHERE s.pool_id = up.id), 0) AS assigned_keys,
        up.created_at
      FROM upstream_pools up
      ORDER BY up.created_at ASC
    `;
    return { pools, defaultCapacity: config.USERS_PER_UPSTREAM_KEY };
  });

  app.post('/api/admin/pools', async (request, reply) => {
    const body = poolSchema.parse(request.body);
    if (body.parentPoolId && !(await sql`SELECT 1 FROM upstream_pools WHERE id = ${body.parentPoolId} AND parent_pool_id IS NULL`).length) {
      throw new AppError(400, 'INVALID_PARENT_POOL', 'Select a standalone provider pool as the parent');
    }
    const rows = await sql<{ id: string }[]>`
      INSERT INTO upstream_pools (name, slug, base_url, credential_capacity, active, protocol, parent_pool_id, routing_priority)
      VALUES (${body.name}, ${body.slug}, ${body.baseUrl}, ${body.credentialCapacity}, ${body.active},
        ${body.protocol}, ${body.parentPoolId}, ${body.routingPriority})
      ON CONFLICT (slug) DO NOTHING RETURNING id
    `;
    const pool = assertFound(rows[0], 'POOL_EXISTS', 'A provider pool with this slug already exists');
    await audit(request, 'CREATE', 'UPSTREAM_POOL', pool.id);
    return reply.code(201).send({ id: pool.id });
  });

  app.patch('/api/admin/pools/:id', async (request) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = poolSchema.omit({ parentPoolId: true, protocol: true }).partial().parse(request.body);
    await sql.begin(async (transaction) => {
      const [current] = await transaction<{ baseUrl: string }[]>`SELECT base_url FROM upstream_pools WHERE id = ${params.id} FOR UPDATE`;
      const pool = assertFound(current, 'POOL_NOT_FOUND', 'Provider pool not found');
      if (body.baseUrl && body.baseUrl !== pool.baseUrl) {
        if ((await transaction`SELECT 1 FROM upstream_pools WHERE id = ${params.id} AND balance_provider IS NOT NULL`).length) {
          throw new AppError(409, 'BALANCE_IN_USE', 'Disconnect the balance monitor before changing the API URL');
        }
        const [credential] = await transaction`SELECT id FROM upstream_credentials WHERE pool_id = ${params.id} AND deleted_at IS NULL LIMIT 1`;
        if (credential) throw new AppError(409, 'POOL_HAS_CREDENTIALS', 'Create a separate pool for a different API base URL');
      }
      await transaction`
        UPDATE upstream_pools SET
          name = COALESCE(${body.name ?? null}, name), slug = COALESCE(${body.slug ?? null}, slug),
          base_url = COALESCE(${body.baseUrl ?? null}, base_url),
          credential_capacity = COALESCE(${body.credentialCapacity ?? null}, credential_capacity),
          routing_priority = COALESCE(${body.routingPriority ?? null}, routing_priority),
          active = COALESCE(${body.active ?? null}, active), updated_at = now()
        WHERE id = ${params.id}
      `;
    });
    await audit(request, 'UPDATE', 'UPSTREAM_POOL', params.id, body);
    return { ok: true };
  });

  app.get('/api/admin/credentials', async () => {
    const credentials = await sql<Record<string, unknown>[]>`
      SELECT uc.id, uc.pool_id, up.name AS pool_name, uc.label, uc.key_hint, uc.status, uc.priority, uc.test_only,
        uc.max_concurrency, uc.spend_limit::text, uc.spend_used::text, uc.last_health_at,
        uc.available_models, uc.allowed_models, uc.provider_models, uc.catalog_valid_until,
        uc.last_used_at, uc.last_error, uc.created_at, uc.routing_retry_at,
        (SELECT count(*)::int FROM request_leases l WHERE l.upstream_credential_id = uc.id
          AND l.in_flight AND l.expires_at > now()) AS in_flight,
        (SELECT jsonb_build_object('model', r.model, 'endpoint', r.endpoint, 'firstByteMs', r.first_byte_ms,
           'bytesPerSecond', r.bytes_per_second, 'measuredAt', r.measured_at)
         FROM upstream_route_stats r WHERE r.upstream_credential_id = uc.id AND r.measured_at > now() - interval '30 minutes'
         ORDER BY r.measured_at DESC LIMIT 1) AS recent_speed,
        COALESCE(s.assigned, 0) AS assigned_keys, COALESCE(load.active_users, 0) AS assigned_users
      FROM upstream_credentials uc
      JOIN upstream_pools up ON up.id = uc.pool_id
      LEFT JOIN sellable_upstream_slots s ON s.id = uc.id
      LEFT JOIN LATERAL (
        SELECT count(DISTINCT ak.user_id)::int AS active_users
        FROM customer_key_upstreams link
        JOIN api_keys ak ON ak.id = link.api_key_id
        JOIN users u ON u.id = ak.user_id
        WHERE link.upstream_credential_id = uc.id
          AND ak.status = 'ACTIVE' AND ak.credits_used < ak.credits_total
          AND (ak.expires_at IS NULL OR ak.expires_at > now())
          AND u.status = 'ACTIVE'
      ) load ON true
      WHERE uc.deleted_at IS NULL
      ORDER BY (uc.status = 'ACTIVE' AND uc.catalog_valid_until > now()) DESC,
        uc.priority DESC, COALESCE(load.active_users, 0) ASC,
        uc.last_used_at ASC NULLS FIRST, up.name, uc.created_at, uc.id
    `;
    return { credentials, priceTolerancePercent: config.ROUTING_PRICE_TOLERANCE_PERCENT, maxAttempts: config.ROUTING_MAX_ATTEMPTS };
  });

  app.post('/api/admin/pools/:poolId/credentials', async (request, reply) => {
    const params = z.object({ poolId: z.string().uuid() }).parse(request.params);
    const body = credentialSchema.parse(request.body);
    const created = await sql.begin(async tx => {
      const [pool] = await tx`SELECT id FROM upstream_pools WHERE id = ${params.poolId} FOR SHARE`;
      assertFound(pool, 'POOL_NOT_FOUND', 'Provider pool not found');
      if (body.allowedModels) await validateSelection(tx, params.poolId, body.allowedModels);
      const [credential] = await tx<{ id: string }[]>`
        INSERT INTO upstream_credentials (
          pool_id, label, encrypted_key, key_hint, key_fingerprint, priority, max_concurrency, spend_limit, test_only, allowed_models
        ) VALUES (${params.poolId}, ${body.label}, ${encryptSecret(body.apiKey)}, ${keyHint(body.apiKey)}, ${upstreamKeyFingerprint(body.apiKey)},
          ${body.priority}, ${body.maxConcurrency}, ${body.spendLimit ?? null}, ${body.testOnly},
          ${body.allowedModels ? tx.array(body.allowedModels) : null}::text[])
        ON CONFLICT (key_fingerprint) WHERE key_fingerprint IS NOT NULL DO NOTHING
        RETURNING id
      `;
      if (!credential) throw new AppError(409, 'UPSTREAM_KEY_DUPLICATE', 'This provider key is already registered');
      await audit(request, 'CREATE', 'UPSTREAM_CREDENTIAL', credential.id, {
        poolId: params.poolId, label: body.label, testOnly: body.testOnly, allowedModels: body.allowedModels ?? null,
      }, tx);
      return credential;
    });
    await checkCatalogForAdmin(request, created.id);
    return reply.code(201).send({ id: created.id });
  });

  app.patch('/api/admin/credentials/:id', async (request) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({
      label: credentialSchema.shape.label.optional(),
      status: z.enum(['ACTIVE', 'DEGRADED', 'DISABLED', 'EXHAUSTED']).optional(),
      priority: z.number().int().min(0).max(10_000).optional(),
      maxConcurrency: z.number().int().min(1).max(1000).optional(),
      spendLimit: z.string().regex(/^\d+(?:\.\d+)?$/).nullable().optional(),
      testOnly: z.boolean().optional(),
      apiKey: z.string().trim().min(8).max(2000).optional(),
      allowedModels,
    }).parse(request.body);
    const recheck = Boolean(body.apiKey) || body.status === 'ACTIVE' || body.testOnly !== undefined;
    await sql.begin(async tx => {
      if (body.apiKey || body.allowedModels) {
        const [current] = await tx<{ poolId: string; allowedModels: string[] | null }[]>`
          SELECT pool_id, allowed_models FROM upstream_credentials WHERE id = ${params.id} AND deleted_at IS NULL FOR UPDATE`;
        const credential = assertFound(current, 'CREDENTIAL_NOT_FOUND', 'Upstream key not found');
        if (body.allowedModels) await validateSelection(tx, credential.poolId, body.allowedModels, credential.allowedModels);
      }
      if (body.apiKey) {
        await assertCredentialIdle(tx, params.id);
        await tx`DELETE FROM upstream_route_stats WHERE upstream_credential_id = ${params.id}`;
      }
      const rows = await tx<{ id: string }[]>`
        UPDATE upstream_credentials SET
          label = COALESCE(${body.label ?? null}, label),
          status = CASE WHEN ${body.status === 'DISABLED' || body.status === 'EXHAUSTED'} THEN ${body.status ?? null}::text
                        WHEN ${recheck} AND (status <> 'DISABLED' OR ${body.status === 'ACTIVE'}) THEN 'DEGRADED'
                        ELSE COALESCE(${body.status ?? null}, status) END,
          priority = COALESCE(${body.priority ?? null}, priority),
          max_concurrency = COALESCE(${body.maxConcurrency ?? null}, max_concurrency),
          test_only = COALESCE(${body.testOnly ?? null}, test_only),
          spend_limit = CASE WHEN ${body.spendLimit === null} THEN NULL ELSE COALESCE(${body.spendLimit ?? null}, spend_limit) END,
          encrypted_key = CASE WHEN ${Boolean(body.apiKey)} THEN ${body.apiKey ? encryptSecret(body.apiKey) : ''} ELSE encrypted_key END,
          key_fingerprint = COALESCE(${body.apiKey ? upstreamKeyFingerprint(body.apiKey) : null}, key_fingerprint),
          key_hint = CASE WHEN ${Boolean(body.apiKey)} THEN ${body.apiKey ? keyHint(body.apiKey) : ''} ELSE key_hint END,
          routing_retry_at = CASE WHEN ${Boolean(body.apiKey)} THEN NULL ELSE routing_retry_at END,
          ${body.allowedModels === undefined ? tx`` : tx`allowed_models = ${body.allowedModels ? tx.array(body.allowedModels) : null}::text[],`}
          ${recheck ? tx`provider_models = ARRAY[]::text[],` : tx``}
          catalog_valid_until = CASE WHEN ${recheck} THEN NULL ELSE catalog_valid_until END,
          updated_at = now()
        WHERE id = ${params.id} AND deleted_at IS NULL RETURNING id
      `.catch((error: unknown) => {
        if (isDuplicateUpstreamKey(error)) throw new AppError(409, 'UPSTREAM_KEY_DUPLICATE', 'This provider key is already registered');
        throw error;
      });
      assertFound(rows[0], 'CREDENTIAL_NOT_FOUND', 'Upstream key not found');
      await audit(request, 'UPDATE', 'UPSTREAM_CREDENTIAL', params.id, { ...body, apiKey: body.apiKey ? '[REDACTED]' : undefined }, tx);
    });
    if (recheck) await checkCatalogForAdmin(request, params.id);
    return { ok: true };
  });

  app.delete('/api/admin/credentials/:id', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await sql.begin(async tx => {
      const [credential] = await tx<{ label: string; deletedAt: Date | null }[]>`
        SELECT label, deleted_at FROM upstream_credentials WHERE id = ${id} FOR UPDATE
      `;
      const current = assertFound(credential, 'CREDENTIAL_NOT_FOUND', 'Upstream key not found');
      if (current.deletedAt) return;

      await assertCredentialIdle(tx, id);

      // Retain the row for orders, usage history, and automatic reassignment of client keys.
      await tx`UPDATE upstream_credentials SET status = 'DISABLED', encrypted_key = '', key_fingerprint = NULL,
        catalog_valid_until = NULL, deleted_at = now(), updated_at = now() WHERE id = ${id}`;
      await audit(request, 'DELETE', 'UPSTREAM_CREDENTIAL', id, { label: current.label }, tx);
    });
    return reply.code(204).send();
  });

  app.get('/api/admin/products', async () => {
    const products = await sql<Record<string, unknown>[]>`
      SELECT p.id, p.pool_id, up.name AS provider_name, p.name, p.slug, p.description,
        p.wholesale_credits::text, p.currency, p.duration_days, p.concurrency_limit, p.active, p.created_at
      FROM products p JOIN upstream_pools up ON up.id = p.pool_id
      ORDER BY p.created_at
    `;
    return { products, priceMarkup: config.PRICE_MARKUP };
  });

  app.post('/api/admin/products', async (request, reply) => {
    const body = productSchema.parse(request.body);
    const rows = await sql<{ id: string }[]>`
      INSERT INTO products (
        pool_id, name, slug, description, wholesale_credits, currency, duration_days,
        concurrency_limit, active
      ) VALUES (
        ${body.poolId}, ${body.name}, ${body.slug}, ${body.description}, ${body.wholesaleCredits},
        ${body.currency}, ${body.durationDays ?? null}, ${body.concurrencyLimit}, ${body.active}
      ) ON CONFLICT (slug) DO NOTHING RETURNING id
    `;
    const product = assertFound(rows[0], 'PRODUCT_EXISTS', 'A product with this slug already exists');
    await audit(request, 'CREATE', 'PRODUCT', product.id);
    return reply.code(201).send({ id: product.id });
  });

  app.patch('/api/admin/products/:id', async (request) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = productSchema.partial().parse(request.body);
    const [current] = await sql<Record<string, unknown>[]>`SELECT * FROM products WHERE id = ${params.id}`;
    assertFound(current, 'PRODUCT_NOT_FOUND', 'Product not found');
    const value = { ...current, ...body } as Record<string, unknown>;
    const durationDays = value.durationDays === null ? null : Number(value.durationDays);
    await sql`
      UPDATE products SET pool_id = ${String(value.poolId ?? value.pool_id)}, name = ${String(value.name)},
        slug = ${String(value.slug)}, description = ${String(value.description)},
        wholesale_credits = ${String(value.wholesaleCredits ?? value.wholesale_credits)},
        currency = ${String(value.currency)}, duration_days = ${durationDays},
        concurrency_limit = ${Number(value.concurrencyLimit ?? value.concurrency_limit)},
        active = ${Boolean(value.active)}, updated_at = now()
      WHERE id = ${params.id}
    `;
    await audit(request, 'UPDATE', 'PRODUCT', params.id, body);
    return { ok: true };
  });

  app.get('/api/admin/rates', async () => {
    const rates = await sql<Record<string, unknown>[]>`
      SELECT mr.id, mr.pool_id, up.name AS provider_name, mr.model, mr.input_per_million::text,
        mr.output_per_million::text, mr.cached_input_per_million::text, mr.per_request::text, mr.per_second::text, mr.media_options,
        mr.long_context_threshold::int, mr.long_context_multiplier::text, mr.long_output_multiplier::text, mr.responses_only, mr.peak_multiplier::text,
        mr.active, mr.updated_at
      FROM model_rates mr JOIN upstream_pools up ON up.id = mr.pool_id
      ORDER BY up.name, mr.model
    `;
    return { rates };
  });

  app.post('/api/admin/rates', async (request) => {
    const body = rateSchema.parse(request.body);
    const [pool] = await sql<{ protocol: string }[]>`SELECT protocol FROM upstream_pools WHERE id = ${body.poolId}`;
    if (body.mediaOptions.n && (pool?.protocol !== 'IMAGES' ||
      body.mediaOptions.n.some(n => typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 10))) {
      throw new AppError(400, 'INVALID_IMAGE_RATE', 'Image counts must be integers between 1 and 10');
    }
    if (pool?.protocol === 'VIDEOS' && body.active && (Number(body.perSecond) <= 0 || !body.mediaOptions.seconds?.length
      || body.mediaOptions.seconds.some(value => typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 120)
      || [body.inputPerMillion, body.outputPerMillion, body.cachedInputPerMillion, body.perRequest].some(value => Number(value) !== 0))) {
      throw new AppError(400, 'INVALID_VIDEO_RATE', 'Set a positive per-second price, allowed durations (1–120 seconds), and zero token/per-request rates');
    }
    if (pool?.protocol !== 'VIDEOS' && Number(body.perSecond) !== 0) throw new AppError(400, 'INVALID_VIDEO_RATE', 'Per-second pricing requires a VIDEOS provider');
    const [rate] = await sql<{ id: string }[]>`
      INSERT INTO model_rates (
        pool_id, model, input_per_million, output_per_million, cached_input_per_million, per_request,
        long_context_threshold, long_context_multiplier, long_output_multiplier, peak_multiplier, active, per_second, media_options
      ) VALUES (
        ${body.poolId}, ${body.model}, ${body.inputPerMillion}, ${body.outputPerMillion},
        ${body.cachedInputPerMillion}, ${body.perRequest}, ${body.longContextThreshold},
        ${body.longContextMultiplier}, ${body.longOutputMultiplier ?? null}, ${body.peakMultiplier ?? 1}, ${body.active}, ${body.perSecond}, ${sql.json(body.mediaOptions)}
      ) ON CONFLICT (pool_id, model) DO UPDATE SET
        input_per_million = EXCLUDED.input_per_million,
        output_per_million = EXCLUDED.output_per_million,
        cached_input_per_million = EXCLUDED.cached_input_per_million,
        per_request = EXCLUDED.per_request,
        per_second = EXCLUDED.per_second,
        media_options = EXCLUDED.media_options,
        long_context_threshold = EXCLUDED.long_context_threshold,
        long_context_multiplier = EXCLUDED.long_context_multiplier,
        long_output_multiplier = CASE WHEN ${body.longOutputMultiplier !== undefined}
          THEN EXCLUDED.long_output_multiplier ELSE model_rates.long_output_multiplier END,
        peak_multiplier = COALESCE(${body.peakMultiplier ?? null}, model_rates.peak_multiplier),
        active = EXCLUDED.active,
        listed_without_rate = false,
        updated_at = now()
      RETURNING id
    `;
    await audit(request, 'UPSERT', 'MODEL_RATE', rate?.id, { model: body.model, poolId: body.poolId });
    return { id: rate?.id };
  });

  app.get('/api/admin/users', async () => {
    const users = await sql<Record<string, unknown>[]>`
      SELECT u.id, u.email::text, u.name, u.role, u.status,
        u.created_at,
        (SELECT count(*)::int FROM api_keys ak WHERE ak.user_id = u.id) AS key_count,
        (SELECT COALESCE(sum(o.credit_amount), 0)::text FROM orders o
          WHERE o.user_id = u.id AND o.status = 'FULFILLED' AND o.payment_provider NOT IN ('mock', 'admin_grant')
            AND COALESCE(o.metadata->>'testPayment', 'false') <> 'true') AS spent
      FROM users u
      ORDER BY u.created_at DESC LIMIT 500
    `;
    return { users };
  });

  app.patch('/api/admin/users/:id', async (request) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ role: z.enum(['ADMIN', 'USER']).optional(), status: z.enum(['ACTIVE', 'SUSPENDED']).optional() }).parse(request.body);
    const actorId = (request as AuthenticatedRequest).authUser.id;
    await updateUserAccess(sql, actorId, params.id, body);
    await audit(request, 'UPDATE', 'USER', params.id, body);
    return { ok: true };
  });

  app.get('/api/admin/orders', async () => {
    const orders = await sql<Record<string, unknown>[]>`
      SELECT o.id, u.email::text AS user_email, o.grant_label AS product_name, up.name AS provider_name,
        o.payment_provider, o.status, o.amount::text, o.currency, o.price_markup::text,
        COALESCE(o.credit_amount, o.amount)::text AS credit_amount,
        o.wholesale_credits::text, o.external_id, o.paid_at, o.fulfilled_at, o.created_at, o.top_up_key_id
      FROM orders o
      JOIN users u ON u.id = o.user_id
      JOIN upstream_pools up ON up.id = o.pool_id
      ORDER BY o.created_at DESC LIMIT 500
    `;
    return { orders: orders.map(visibleOrder) };
  });
}

async function checkCatalogForAdmin(request: FastifyRequest, id: string): Promise<void> {
  try { await refreshUpstreamCatalog(id); }
  catch { request.log.error({ credentialId: id }, 'Could not record catalog check; worker will retry'); }
}
