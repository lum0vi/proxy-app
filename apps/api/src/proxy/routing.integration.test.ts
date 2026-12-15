import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { encryptSecret, sha256, upstreamKeyFingerprint } from '../lib/crypto.js';
import { recordProviderBalance } from '../services/provider-balances.js';
import { acquireLease, emptyUsage, finalizeUsage } from './accounting.js';

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;
integration('per-request upstream routing with independent HTTP providers', () => {
  const pools = Array.from({ length: 4 }, () => randomUUID());
  const [root, cheap, peer, foreign] = pools as [string, string, string, string];
  const creds = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const [primary, first, second, unrelated, spare] = creds as [string, string, string, string, string];
  const secrets = creds.map(id => 'test-only-' + id);
  const clients = [randomUUID(), randomUUID()];
  const product = randomUUID();
  const providers: FastifyInstance[] = [];
  const addresses: string[] = [];
  const calls: { key: number; host: number; id: string; clientHeader?: string | undefined }[] = [];
  const responseCodes = new Map<number, number>();
  let app: FastifyInstance;
  const body = { model: 'alpha', input: 'hello', max_output_tokens: 30 };
  const inference = { model: 'alpha', buffer: Buffer.from('{}'), contentType: 'application/json', upstreamPath: '/v1/responses',
    outputBudget: 30, images: 0, cacheWrite: false, countOnly: false };
  const call = (extra = {}) => app.inject({ method: 'POST', url: '/v1/responses', headers: {
    authorization: 'Bearer ' + clients[0], 'x-api-key': 'must-never-leave-the-gateway', 'x-provider': 'untrusted',
  }, payload: { ...body, ...extra } });
  const reserve = (index = 0) => acquireLease(sha256(clients[index]!), '/v1/responses', inference);
  const settle = (lease: Awaited<ReturnType<typeof reserve>>) => finalizeUsage(lease, 'alpha', { status: 'FAILED', usage: null });

  beforeAll(async () => {
    for (const [index, pool] of pools.entries()) {
      const http = Fastify();
      providers.push(http);
      http.post('/v1/responses', async (request, reply) => {
        const key = secrets.indexOf(String(request.headers.authorization).replace('Bearer ', ''));
        calls.push({ key, host: index, id: String(request.headers['x-proxy-request-id']),
          clientHeader: request.headers['x-api-key'] as string | undefined ?? request.headers['x-provider'] as string | undefined });
        const { input } = request.body as { input: string };
        if (key === 1 && input === 'suspend') await sql`UPDATE users SET status = 'SUSPENDED' WHERE id = ${clients[0]!}`;
        if (key === 1 && input === 'truncated') {
          reply.hijack();
          reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
          reply.raw.end('data: {"type":"response.output_text.delta","delta":"partial"}\n\n');
          return;
        }
        if (key === 1 && input === 'uncertain') return reply.code(504).send({ error: { message: 'lost reply' } });
        if (key === 1 && input === 'filtered') return reply.code(403).send({ error: { code: 'content_policy_violation' } });
        if (key === 1 && input === 'removed') return reply.code(404).send({ error: { code: 'model_not_found' } });
        if (key === 1 && input === 'accepted') return reply.code(503).send({ id: 'existing', usage: { input_tokens: 1, output_tokens: 5 } });
        if (responseCodes.has(key)) return reply.code(responseCodes.get(key)!).header('retry-after', '7')
          .send({ error: { message: 'Private diagnostic ' + secrets[key] } });
        return { status: 'completed', output: [], usage: { input_tokens: 10, output_tokens: 5 } };
      });
      const address = await http.listen({ host: '127.0.0.1', port: 0 });
      addresses.push(address);
      await sql`INSERT INTO upstream_pools (id, name, slug, base_url, credential_capacity, parent_pool_id, routing_priority)
        VALUES (${pool}, 'Routing', ${pool}, ${address}, 4, ${pool === root || pool === foreign ? null : root}, ${pool === root ? 100 : 0})`;
      await sql`INSERT INTO model_rates (pool_id, model, per_request) VALUES
        (${pool}, 'alpha', ${[0.05, 0.01, 0.025, 0.001][index]!}),
        (${pool}, 'beta', ${[0.05, 0.03, 0.01, 0.001][index]!})`;
    }
    for (const [index, id] of creds.entries()) {
      const secret = secrets[index]!;
      await sql`INSERT INTO upstream_credentials (id, pool_id, label, encrypted_key, key_hint, key_fingerprint,
          available_models, catalog_valid_until, status, max_concurrency, priority)
        VALUES (${id}, ${pools[index] ?? cheap}, 'Provider', ${encryptSecret(secret)}, 'masked', ${upstreamKeyFingerprint(secret)},
          ARRAY['alpha','beta'], now() + interval '1 day', 'ACTIVE', 4, ${index === 4 ? 1 : 100})`;
    }
    await sql`INSERT INTO products(id, pool_id, name, slug, wholesale_credits, concurrency_limit)
      VALUES (${product}, ${root}, 'Routing', ${product}, 10, 4)`;
    for (const id of clients) {
      await sql`INSERT INTO users (id, email, password_hash) VALUES (${id}, ${id + '@example.test'}, 'unused')`;
      await sql`INSERT INTO orders (id, user_id, product_id, pool_id, upstream_credential_id, payment_provider,
        status, currency, amount, credit_amount, price_markup, wholesale_credits, reserved_until, grant_label, grant_concurrency_limit)
        VALUES (${id}, ${id}, ${product}, ${root}, ${primary}, 'stripe', 'FULFILLED', 'USD', 20, 20, 2, 10, now(), 'Routing', 4)`;
      await sql`INSERT INTO api_keys (id, user_id, product_id, order_id, upstream_credential_id, key_hash,
        encrypted_key, key_hint, label, credits_total, concurrency_limit)
        VALUES (${id}, ${id}, ${product}, ${id}, ${primary}, ${sha256(id)}, 'unused', 'masked', 'Routing', 20, 4)`;
    }
    app = await buildApp();
  });

  async function clear() {
    await sql`DELETE FROM usage_records WHERE api_key_id IN ${sql(clients)}`;
    await sql`DELETE FROM request_leases WHERE api_key_id IN ${sql(clients)}`;
    await sql`DELETE FROM api_key_channel_assignments WHERE api_key_id IN ${sql(clients)}`;
    await sql`DELETE FROM upstream_route_stats WHERE upstream_credential_id IN ${sql(creds)}`;
    await sql`DELETE FROM provider_balances WHERE provider IN ${sql(pools)}`;
  }

  beforeEach(async () => {
    await clear();
    calls.length = 0;
    responseCodes.clear();
    await sql`UPDATE users SET status = 'ACTIVE' WHERE id IN ${sql(clients)}`;
    await sql`UPDATE api_keys SET status = 'ACTIVE', credits_total = 20, credits_used = 0, concurrency_limit = 4,
      upstream_credential_id = ${primary} WHERE id IN ${sql(clients)}`;
    await sql`UPDATE upstream_credentials SET status = CASE WHEN id = ${spare} THEN 'DISABLED' ELSE 'ACTIVE' END,
      available_models = ARRAY['alpha','beta'], catalog_valid_until = now() + interval '1 day', priority = CASE WHEN id = ${spare} THEN 1 ELSE 100 END,
      max_concurrency = 4, routing_retry_at = NULL, spend_used = 0, spend_limit = NULL, test_only = false, last_used_at = NULL
      WHERE id IN ${sql(creds)}`;
    await sql`UPDATE upstream_pools SET credential_capacity = 4, active = true WHERE id IN ${sql(pools)}`;
    await sql`UPDATE upstream_pools SET base_url = ${addresses[1]!} WHERE id = ${cheap}`;
    await sql`UPDATE model_rates SET per_request = CASE WHEN pool_id = ${root} THEN 0.05 WHEN pool_id = ${cheap} THEN 0.01 ELSE 0.025 END,
      input_per_million = 0, output_per_million = 0, active = true WHERE model = 'alpha' AND pool_id IN (${root}, ${cheap}, ${peer})`;
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all(providers.map(server => server.close()));
    await clear();
    await sql`DELETE FROM api_keys WHERE id IN ${sql(clients)}`;
    await sql`DELETE FROM orders WHERE id IN ${sql(clients)}`;
    await sql`DELETE FROM users WHERE id IN ${sql(clients)}`;
    await sql`DELETE FROM products WHERE id = ${product}`;
    await sql`DELETE FROM upstream_pools WHERE id IN ${sql(pools)}`;
  });

  it('chooses by model and price each time, independently of the sold credential and unrelated cheaper pools', async () => {
    for (const model of ['alpha', 'beta', 'alpha']) expect((await call({ model })).statusCode).toBe(200);
    expect(calls.map(c => c.host)).toEqual([1, 2, 1]);
    expect(calls.every(c => c.key === c.host && !c.clientHeader)).toBe(true);
    const stats = await sql`SELECT samples::int, first_byte_ms, bytes_per_second FROM upstream_route_stats
      WHERE upstream_credential_id = ${first} AND model = 'alpha' AND endpoint = '/v1/responses'`;
    expect(stats[0]?.samples).toBe(2);
    expect(stats[0]?.firstByteMs).toBeGreaterThan(0);
    expect(stats[0]?.bytesPerSecond).toBeGreaterThan(0);
    expect(await sql`SELECT credits_used::text FROM api_keys WHERE id = ${clients[0]!}`).toEqual([{ creditsUsed: '0.06000000' }]);
    expect(await sql`SELECT 1 FROM api_key_channel_assignments WHERE api_key_id = ${clients[0]!}`).toHaveLength(0);
  });

  it('uses only keys selected for the exact model, including fallback, with one charge per request', async ({ onTestFinished }) => {
    onTestFinished(async () => { await sql`UPDATE upstream_credentials SET allowed_models = NULL WHERE id IN ${sql(creds)}`; });
    await sql`UPDATE upstream_credentials SET allowed_models = ARRAY['beta'] WHERE id IN (${primary}, ${second})`;
    await sql`UPDATE upstream_credentials SET allowed_models = ARRAY['alpha'], status = 'ACTIVE' WHERE id IN (${first}, ${spare})`;
    responseCodes.set(1, 429);
    expect((await call()).statusCode).toBe(200);
    expect((await call({ model: 'beta' })).statusCode).toBe(200);
    expect(calls.map(c => c.key)).toEqual([1, 4, 2]);
    responseCodes.set(4, 429);
    expect((await call()).statusCode).toBe(429);
    expect(calls.map(c => c.key)).toEqual([1, 4, 2, 4]);
    expect(await sql`SELECT credits_used::text FROM api_keys WHERE id = ${clients[0]!}`).toEqual([{ creditsUsed: '0.04000000' }]);
    expect(await sql`SELECT id FROM request_leases WHERE api_key_id = ${clients[0]!}`).toHaveLength(0);
  });

  it('does not reintroduce a provider-rejected model when the admin removes a filter', async ({ onTestFinished }) => {
    onTestFinished(async () => { await sql`UPDATE upstream_credentials SET allowed_models = NULL WHERE id = ${first}`; });
    await sql`UPDATE upstream_credentials SET allowed_models = ARRAY['alpha'] WHERE id = ${first}`;
    expect((await call({ input: 'removed' })).statusCode).toBe(200);
    expect(calls.map(c => c.key)).toEqual([1, 2]);
    await sql`UPDATE upstream_credentials SET allowed_models = NULL WHERE id = ${first}`;
    expect(await sql`SELECT available_models FROM upstream_credentials WHERE id = ${first}`).toEqual([{ availableModels: ['beta'] }]);
  });

  it('compares the full predicted request price, including the output budget', async () => {
    await sql`UPDATE model_rates SET output_per_million = CASE WHEN pool_id = ${peer} THEN 1 ELSE 100 END
      WHERE model = 'alpha' AND pool_id IN (${root}, ${cheap}, ${peer})`;
    await call({ max_output_tokens: 10 });
    await call({ max_output_tokens: 1000 });
    expect(calls.map(c => c.key)).toEqual([1, 2]);
  });

  it('uses fresh per-model latency and throughput inside the band only, and ignores stale history', async () => {
    await sql`INSERT INTO upstream_route_stats (upstream_credential_id, model, endpoint, first_byte_ms, bytes_per_second)
      VALUES (${first}, 'alpha', '/v1/responses', 500, 3000), (${second}, 'alpha', '/v1/responses', 5, 80000)`;
    await call();
    await sql`UPDATE model_rates SET per_request = 0.0102 WHERE pool_id = ${peer} AND model = 'alpha'`;
    await call();
    await sql`UPDATE upstream_route_stats SET measured_at = now() - interval '1 hour' WHERE upstream_credential_id IN (${first}, ${second})`;
    await call();
    expect(calls.map(c => c.key)).toEqual([1, 2, 1]);
  });

  it('switches inside one pool under load and preserves the original in-flight seat after moving', async () => {
    await sql`UPDATE api_keys SET upstream_credential_id = ${first} WHERE id = ${clients[0]!}`;
    await sql`UPDATE upstream_credentials SET status = 'ACTIVE' WHERE id = ${spare}`;
    const a = await reserve(), b = await reserve();
    expect([a.credential.id, b.credential.id]).toEqual([first, spare]);
    expect(await sql`SELECT assigned FROM sellable_upstream_slots WHERE id = ${first}`).toEqual([{ assigned: 1 }]);
    await settle(a);
    expect(await sql`SELECT assigned FROM sellable_upstream_slots WHERE id = ${first}`).toEqual([{ assigned: 0 }]);
    await settle(b);
  });

  it('protects the last upstream generation and budget across concurrent customer keys', async () => {
    await sql`UPDATE upstream_credentials SET max_concurrency = 1, spend_limit = 0.01 WHERE id = ${first}`;
    const leases = await Promise.all([reserve(0), reserve(1)]);
    expect(leases.map(l => l.credential.id).sort()).toEqual([first, second].sort());
    const held = leases.find(l => l.credential.id === first)!;
    await finalizeUsage(held, 'alpha', { status: 'CANCELLED', usage: null, errorCode: 'USAGE_UNCONFIRMED' });
    await settle(leases.find(l => l.credential.id === second)!);
    const next = await reserve();
    expect(next.credential.id).toBe(second);
    await settle(next);
  });

  it('skips locked keys in the same pool without waiting for a different customer to commit', async () => {
    await sql`UPDATE upstream_credentials SET status = 'ACTIVE' WHERE id = ${spare}`;
    await sql.begin(async tx => {
      await tx`SELECT id FROM upstream_credentials WHERE id = ${first} FOR UPDATE`;
      const response = await call();
      expect(response.statusCode).toBe(200);
      expect(calls.map(c => c.key)).toEqual([4]);
    });
  });

  it('honors CE quota and debits since synchronization without making a network probe', async () => {
    // Keep the entire synthetic CE account and its inventory in a rollback-only transaction.
    const rollback = new Error('test complete');
    await expect(sql.begin(async tx => {
      await tx`UPDATE upstream_pools SET base_url = 'https://codex-everywhere.com' WHERE id = ${cheap}`;
      await tx`INSERT INTO provider_key_sync(provider, account_id, checked_at) VALUES ('codex-everywhere', 937, now())
        ON CONFLICT (provider) DO UPDATE SET account_id = 937, checked_at = now(), last_error = NULL`;
      await tx`INSERT INTO provider_key_inventory(provider, account_id, external_id, name, key_hint, key_fingerprint,
          status, quota_usd, quota_used_usd, checked_at)
        VALUES ('codex-everywhere', 937, 42, 'Synthetic', 'masked', ${upstreamKeyFingerprint(secrets[1]!)}, 'active', 5, 5, now())`;
      const admit = () => acquireLease(sha256(clients[0]!), '/v1/responses', inference, tx);
      expect((await admit()).credential.id).toBe(second);
      await tx`UPDATE provider_key_inventory SET quota_used_usd = 4.99, local_spend_at_sync = 1
        WHERE account_id = 937 AND external_id = 42`;
      await tx`UPDATE upstream_credentials SET spend_used = 1 WHERE id = ${first}`;
      const funded = await admit();
      expect(funded.credential.id).toBe(first);
      await finalizeUsage(funded, 'alpha', { status: 'SUCCEEDED', usage: emptyUsage }, tx);
      expect((await admit()).credential.id).toBe(second);
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('reserves one shared account across different keys and replaces a hold with actual spend until the next reading', async () => {
    await sql`UPDATE upstream_credentials SET status = 'ACTIVE' WHERE id = ${spare}`;
    await sql`UPDATE upstream_credentials SET max_concurrency = 1 WHERE pool_id = ${cheap}`;
    await recordProviderBalance(cheap, '0.01');
    const leases = await Promise.all([reserve(0), reserve(1)]);
    const funded = leases.filter(lease => lease.rate.poolId === cheap);
    expect(funded).toHaveLength(1);
    const accepted = funded[0]!;
    const result = { status: 'SUCCEEDED', usage: emptyUsage, httpStatus: 200 } as const;
    await finalizeUsage(accepted, 'alpha', result);
    await finalizeUsage(accepted, 'alpha', result);
    await settle(leases.find(lease => lease !== accepted)!);
    expect(await sql`SELECT debited_since_check::text FROM provider_balances WHERE provider = ${cheap}`)
      .toEqual([{ debitedSinceCheck: '0.01000000' }]);
    const depleted = await reserve();
    expect(depleted.credential.id).toBe(second);
    await settle(depleted);
    await recordProviderBalance(cheap, '5');
    const refilled = await reserve();
    expect(refilled.rate.poolId).toBe(cheap);
    await settle(refilled);
  });

  it('does not borrow a seat held by an in-flight backup or sell it twice', async () => {
    await sql`UPDATE upstream_pools SET credential_capacity = 1 WHERE id = ${cheap}`;
    const leases = await Promise.all([reserve(0), reserve(1)]);
    expect(leases.map(l => l.credential.id).sort()).toEqual([first, second].sort());
    expect(await sql`SELECT free_slots FROM sellable_upstream_slots WHERE id = ${first}`).toEqual([{ freeSlots: 0 }]);
    await Promise.all(leases.map(settle));
    expect(await sql`SELECT free_slots FROM sellable_upstream_slots WHERE id = ${first}`).toEqual([{ freeSlots: 1 }]);
  });

  it('allows the same key to reuse its temporary seat without granting another customer access', async () => {
    await sql`UPDATE upstream_pools SET credential_capacity = 1 WHERE id = ${cheap}`;
    const lease = await reserve();
    expect(lease.credential.id).toBe(first);
    await sql`UPDATE upstream_credentials SET status = 'DISABLED' WHERE id IN (${primary}, ${second})`;
    const models = await sql`SELECT api_key_id FROM key_model_catalog(${sql.array(clients)}::uuid[]) WHERE model = 'alpha'`;
    expect(models).toEqual([{ apiKeyId: clients[0] }]);
    await expect(reserve(1)).rejects.toMatchObject({ code: 'MODEL_NOT_AVAILABLE' });
    const parallel = await reserve();
    expect(parallel.credential.id).toBe(first);
    expect(await sql`SELECT assigned FROM sellable_upstream_slots WHERE id = ${first}`).toEqual([{ assigned: 1 }]);
    await Promise.all([settle(lease), settle(parallel)]);
  });

  it('filters invalid catalog, spent account, test keys, private pools and a route over the public price', async () => {
    await sql`UPDATE upstream_credentials SET test_only = true WHERE id = ${first}`;
    await sql`INSERT INTO provider_balances(provider, balance_usd, low_threshold_usd, checked_at) VALUES (${peer}, 0, 1, now())`;
    expect((await call()).statusCode).toBe(200);
    await sql`UPDATE upstream_credentials SET test_only = false, catalog_valid_until = now() - interval '1 minute' WHERE id = ${first}`;
    await sql`UPDATE model_rates SET per_request = 0.06 WHERE pool_id = ${peer} AND model = 'alpha'`;
    await sql`DELETE FROM provider_balances WHERE provider = ${peer}`;
    expect((await call()).statusCode).toBe(200);
    expect(calls.map(c => c.key)).toEqual([0, 0]);
    expect(await sql`SELECT spend_used::text FROM upstream_credentials WHERE id = ${unrelated}`).toEqual([{ spendUsed: '0.00000000' }]);
  });

  it.each([401, 402, 429, 503, 529])('moves the only reservation and charges the serving provider exactly once after HTTP %s', async status => {
    responseCodes.set(1, status);
    await sql`UPDATE api_keys SET credits_total = 0.05, concurrency_limit = 1 WHERE id = ${clients[0]!}`;
    const response = await call();
    expect(response.statusCode).toBe(200);
    expect(response.headers['retry-after']).toBeUndefined();
    expect(response.payload).not.toContain('Private diagnostic');
    expect(calls.map(c => c.key)).toEqual([1, 2]);
    expect(calls.every(c => c.id === response.headers['x-proxy-request-id'] && !c.clientHeader && c.host === c.key)).toBe(true);
    expect(await sql`SELECT status, upstream_credential_id, cost::text, retail_cost::text FROM usage_records
      WHERE api_key_id = ${clients[0]!}`).toEqual([{ status: 'SUCCEEDED', upstreamCredentialId: second,
      cost: '0.02500000', retailCost: '0.05000000' }]);
    expect(await sql`SELECT credits_used::text, status FROM api_keys WHERE id = ${clients[0]!}`)
      .toEqual([{ creditsUsed: '0.05000000', status: 'EXHAUSTED' }]);
    expect(await sql`SELECT 1 FROM request_leases WHERE api_key_id = ${clients[0]!}`).toHaveLength(0);
    expect(await sql`SELECT id FROM upstream_credentials WHERE id IN ${sql(creds)} AND spend_used > 0`).toEqual([{ id: second }]);
  });

  it('can change origins if the first TCP connection is refused', async () => {
    const stopped = Fastify();
    const address = await stopped.listen({ host: '127.0.0.1', port: 0 });
    await stopped.close();
    await sql`UPDATE upstream_pools SET base_url = ${address} WHERE id = ${cheap}`;
    expect((await call()).statusCode).toBe(200);
    expect(calls.map(c => c.key)).toEqual([2]);
  });

  it('does not send credentials to a legacy URL with a query or follow user-supplied route selection', async () => {
    await sql`UPDATE upstream_pools SET base_url = ${addresses[1] + '?target='} WHERE id = ${cheap}`;
    expect((await call()).statusCode).toBe(200);
    expect(calls.map(c => c.key)).toEqual([2]);
  });

  it('can require the exact cheapest price and disable network retries', async ({ onTestFinished }) => {
    const previous = { ROUTING_PRICE_TOLERANCE_PERCENT: config.ROUTING_PRICE_TOLERANCE_PERCENT,
      ROUTING_MAX_ATTEMPTS: config.ROUTING_MAX_ATTEMPTS };
    onTestFinished(() => { Object.assign(config, previous); });
    Object.assign(config, { ROUTING_PRICE_TOLERANCE_PERCENT: 0, ROUTING_MAX_ATTEMPTS: 1 });
    await sql`UPDATE model_rates SET per_request = 0.0101 WHERE pool_id = ${peer} AND model = 'alpha'`;
    await sql`INSERT INTO upstream_route_stats (upstream_credential_id, model, endpoint, first_byte_ms, bytes_per_second)
      VALUES (${first}, 'alpha', '/v1/responses', 800, 3000), (${second}, 'alpha', '/v1/responses', 1, 90000)`;
    responseCodes.set(1, 429);
    expect((await call()).statusCode).toBe(429);
    expect(calls.map(c => c.key)).toEqual([1]);
  });

  it('does not expand a published price ceiling after the quoted key is rejected', async () => {
    await sql`UPDATE model_rates SET per_request = 0.005 WHERE pool_id = ${root} AND model = 'alpha'`;
    responseCodes.set(0, 401);
    expect((await call()).statusCode).toBe(503);
    expect(calls.map(c => c.key)).toEqual([0]);
  });

  it('invalidates only the rejected catalog entry and falls back without disabling other models', async () => {
    expect((await call({ input: 'removed' })).statusCode).toBe(200);
    expect(calls.map(c => c.key)).toEqual([1, 2]);
    expect(await sql`SELECT status, available_models FROM upstream_credentials WHERE id = ${first}`)
      .toEqual([{ status: 'ACTIVE', availableModels: ['beta'] }]);
  });

  it('rechecks the user, key limit and reserved money before committing another attempt', async () => {
    responseCodes.set(1, 429);
    await sql`UPDATE api_keys SET concurrency_limit = 1, credits_total = 0.03 WHERE id = ${clients[0]!}`;
    // The affordable route throttled this call. Preserve its 429 rather than
    // suggesting that the buyer must pay more just to use the fallback.
    expect((await call()).statusCode).toBe(429);
    expect(calls.map(c => c.key)).toEqual([1]);
    expect(await sql`SELECT 1 FROM request_leases WHERE api_key_id = ${clients[0]!}`).toHaveLength(0);
    await sql`UPDATE upstream_credentials SET routing_retry_at = NULL WHERE id = ${first}`;
    await sql`UPDATE api_keys SET credits_total = 20 WHERE id = ${clients[0]!}`;
    const lease = await reserve();
    const blocked = await call();
    expect(blocked.json().error.code).toBe('KEY_CONCURRENCY_LIMIT');
    await settle(lease);
    const suspended = await call({ input: 'suspend' });
    expect(suspended.statusCode).toBe(403);
    expect(calls.map(c => c.key)).toEqual([1, 1]);
  });

  it('does not accept client routing overrides, retry a policy refusal, or disclose providers', async () => {
    expect((await call({ models: ['alpha', 'beta'], provider: 'arbitrary' })).statusCode).toBe(400);
    const denied = await call({ input: 'filtered' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('MODEL_CONTENT_FILTER');
    expect(calls.map(c => c.key)).toEqual([1]);
  });

  it.each(['uncertain', 'accepted', 'truncated'])('keeps the money held and never replays %s generation', async input => {
    if (input === 'truncated') await expect(call({ input, stream: true })).rejects.toThrow(/destroyed before completion/);
    else expect((await call({ input })).statusCode).toBe(input === 'uncertain' ? 504 : 503);
    expect(calls.map(c => c.key)).toEqual([1]);
    expect(await sql`SELECT in_flight, retail_reserved_cost::text FROM request_leases WHERE api_key_id = ${clients[0]!}`)
      .toEqual([{ inFlight: false, retailReservedCost: '0.02000000' }]);
  });

  it('bounds failures, tries each key once and propagates only the last sanitized error', async () => {
    await sql`UPDATE upstream_credentials SET status = 'ACTIVE' WHERE id = ${spare}`;
    for (const index of [0, 1, 2, 4]) responseCodes.set(index, 429);
    const response = await call();
    expect(response.statusCode).toBe(429);
    expect(response.headers['retry-after']).toBe('7');
    expect(response.payload).not.toContain('Private diagnostic');
    expect(calls.map(c => c.key)).toEqual([1, 4, 2]);
    expect(await sql`SELECT status, retail_cost::text FROM usage_records WHERE api_key_id = ${clients[0]!}`)
      .toEqual([{ status: 'FAILED', retailCost: '0.00000000' }]);
    expect(await sql`SELECT id FROM request_leases WHERE api_key_id = ${clients[0]!}`).toHaveLength(0);
  });
});
