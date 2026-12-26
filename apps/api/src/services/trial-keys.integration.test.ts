import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Decimal } from 'decimal.js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { sessionCookieName } from '../auth/session.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { CHECKOUT_OFFER_VERSION } from '../legal/offer.js';
import { encryptSecret, sha256, upstreamKeyFingerprint } from '../lib/crypto.js';

const offerAcceptance = { offerAccepted: true, offerVersion: CHECKOUT_OFFER_VERSION, offerIp: '203.0.113.7' } as const;

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;
integration('administrator-issued free trial keys', () => {
  let app: FastifyInstance, upstream: FastifyInstance;
  let adminId = '', userId = '', otherId = '', poolId = '', productId = '', credentialId = '';
  let claudePoolId = '', claudeProductId = '';
  let adminHeaders: { cookie: string; origin: string }, userHeaders: { cookie: string; origin: string };
  let keyId = '', secret = '', calls = 0;
  let gate: Promise<void> | null = null, entered: (() => void) | null = null;
  let baseline: Record<string, string>;
  const requestId = randomUUID();
  const original = { NODE_ENV: config.NODE_ENV, ALLOW_MOCK_PAYMENTS: config.ALLOW_MOCK_PAYMENTS, salesEnabled: config.salesEnabled,
    paymentMethods: config.paymentMethods, USD_RUB_RATE: config.USD_RUB_RATE };
  const payload = (changes = {}) => ({ requestId, productId, label: 'Complimentary access', credits: '1', durationDays: 7, concurrencyLimit: 1, ...changes });
  const issue = (changes = {}, headers = adminHeaders, target = userId) => app.inject({ method: 'POST',
    url: `/api/admin/users/${target}/trial-keys`, headers, payload: payload(changes) });
  const inference = () => app.inject({ method: 'POST', url: '/v1/responses', headers: { authorization: `Bearer ${secret}` },
    payload: { model: 'trial-model', input: 'Test request', max_output_tokens: 1000 } });
  const revoke = (id = keyId, target = userId, headers = adminHeaders) => app.inject({ method: 'POST',
    url: `/api/admin/users/${target}/trial-keys/${id}/revoke`, headers });
  async function settled() {
    for (let i = 0; i < 80; i++) {
      const rows = await sql`SELECT id FROM usage_records WHERE api_key_id = ${keyId} AND status = 'STARTED'`;
      if (!rows.length) return;
      await delay(25);
    }
    throw new Error('Usage did not settle');
  }
  beforeAll(async () => {
    upstream = Fastify();
    upstream.post('/v1/responses', async () => {
      calls++; entered?.(); if (gate) await gate;
      return { id: 'resp_trial', object: 'response', status: 'completed', output: [],
        usage: { input_tokens: 1000, output_tokens: 500, total_tokens: 1500, input_tokens_details: { cached_tokens: 200 } } };
    });
    upstream.post('/v1/messages', async () => ({ id: 'msg_trial', type: 'message', role: 'assistant',
      model: 'claude-trial', content: [{ type: 'text', text: 'Trial reply' }], stop_reason: 'end_turn',
      usage: { input_tokens: 1000, output_tokens: 500 } }));
    const base = await upstream.listen({ host: '127.0.0.1', port: 0 });
    // The production router only admits HTTPS. Forward this single synthetic
    // target to the local HTTP fixture after admission, never to the internet.
    const fetchLocal = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== 'https://trial.invalid' || !['/v1/responses', '/v1/messages'].includes(url.pathname)) {
        throw new Error('Unexpected upstream');
      }
      return fetchLocal(`${base}${url.pathname}`, init);
    });
    const suffix = randomUUID();
    const [pool] = await sql<{ id: string }[]>`INSERT INTO upstream_pools (name, slug, base_url, credential_capacity)
      VALUES ('Trial QA', ${`trial-${suffix}`}, 'https://trial.invalid', 5) RETURNING id`;
    poolId = pool!.id;
    const [credential] = await sql<{ id: string }[]>`INSERT INTO upstream_credentials
      (pool_id, label, encrypted_key, key_hint, key_fingerprint, status, available_models, catalog_valid_until)
      VALUES (${poolId}, 'Trial QA', ${encryptSecret(suffix)}, 'synthetic-only', ${upstreamKeyFingerprint(suffix)}, 'ACTIVE', ARRAY['trial-model'], now() + interval '1 day') RETURNING id`;
    credentialId = credential!.id;
    const [product] = await sql<{ id: string }[]>`INSERT INTO products (pool_id, name, slug, wholesale_credits, currency, duration_days)
      VALUES (${poolId}, 'Trial QA', ${`trial-${suffix}`}, 10, 'USD', NULL) RETURNING id`;
    productId = product!.id;
    await sql`INSERT INTO model_rates (pool_id, model, input_per_million, cached_input_per_million, output_per_million)
      VALUES (${poolId}, 'trial-model', 1, 0.1, 2)`;
    async function user(role: string) {
      const [row] = await sql<{ id: string }[]>`INSERT INTO users (email, password_hash, role)
        VALUES (${`${randomUUID()}@trial.example.test`}, 'unused', ${role}) RETURNING id`;
      const token = randomUUID();
      await sql`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (${row!.id}, ${sha256(`${config.SESSION_SECRET}:${token}`)}, now() + interval '1 day')`;
      return { id: row!.id, headers: { cookie: `${sessionCookieName}=${token}`, origin: config.PUBLIC_APP_URL } };
    }
    const admin = await user('ADMIN'), owner = await user('USER'), other = await user('USER');
    adminId = admin.id; userId = owner.id; otherId = other.id;
    adminHeaders = admin.headers; userHeaders = owner.headers;
    Object.assign(config, { NODE_ENV: 'production', ALLOW_MOCK_PAYMENTS: false, salesEnabled: false });
    app = await buildApp(); await app.ready();
    baseline = (await app.inject({ url: '/api/admin/stats', headers: adminHeaders })).json().stats;
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    Object.assign(config, original);
    await app?.close(); await upstream?.close();
    if (userId) {
      await sql`DELETE FROM usage_records WHERE api_key_id IN (SELECT id FROM api_keys WHERE user_id = ${userId})`;
      await sql`DELETE FROM request_leases WHERE api_key_id IN (SELECT id FROM api_keys WHERE user_id = ${userId})`;
      await sql`DELETE FROM api_keys WHERE user_id = ${userId}`;
      await sql`DELETE FROM orders WHERE user_id = ${userId}`;
    }
    if (adminId) await sql`DELETE FROM audit_logs WHERE actor_user_id = ${adminId}`;
    for (const id of [adminId, userId, otherId].filter(Boolean)) {
      await sql`DELETE FROM sessions WHERE user_id = ${id}`;
      await sql`DELETE FROM users WHERE id = ${id}`;
    }
    if (productId) await sql`DELETE FROM products WHERE id = ${productId}`;
    if (claudeProductId) await sql`DELETE FROM products WHERE id = ${claudeProductId}`;
    for (const id of [poolId, claudePoolId].filter(Boolean)) {
      await sql`DELETE FROM upstream_credentials WHERE pool_id = ${id}`;
      await sql`DELETE FROM upstream_pools WHERE id = ${id}`;
    }
  });

  it('requires an administrator session and a permitted browser origin', async () => {
    expect((await issue({}, { cookie: '', origin: config.PUBLIC_APP_URL })).statusCode).toBe(401);
    expect((await issue({}, userHeaders)).statusCode).toBe(403);
    expect((await issue({}, { ...adminHeaders, origin: 'https://other.invalid' })).statusCode).toBe(403);
    expect(await sql`SELECT id FROM orders WHERE user_id = ${userId}`).toHaveLength(0);
  });
  it('validates allowances, expiry, concurrency and product without partial writes', async () => {
    for (const change of [{ credits: 'NaN' }, { credits: '0' }, { credits: '-1' }, { credits: '1001' }, { credits: '0.001' },
      { durationDays: 0 }, { durationDays: 366 }, { concurrencyLimit: 0 }, { concurrencyLimit: 1.5 }, { requestId: 'invalid' }, { label: ' ' }]) {
      const response = await issue(change);
      expect(response.statusCode).toBe(400);
    }
    expect((await issue({ productId: randomUUID() })).statusCode).toBe(404);
    await sql`UPDATE users SET status = 'SUSPENDED' WHERE id = ${userId}`;
    expect((await issue()).json().error.code).toBe('USER_INACTIVE');
    await sql`UPDATE users SET status = 'ACTIVE' WHERE id = ${userId}`;
    await sql`UPDATE products SET active = false WHERE id = ${productId}`;
    expect((await issue()).json().error.code).toBe('PRODUCT_DISABLED');
    await sql`UPDATE products SET active = true WHERE id = ${productId}`;
    await sql`UPDATE upstream_credentials SET test_only = true WHERE id = ${credentialId}`;
    expect((await issue()).json().error.code).toBe('NO_UPSTREAM_CAPACITY');
    await sql`UPDATE upstream_credentials SET test_only = false, spend_limit = 0.001 WHERE id = ${credentialId}`;
    expect((await issue()).json().error.code).toBe('NO_UPSTREAM_CAPACITY');
    await sql`UPDATE upstream_credentials SET spend_limit = NULL WHERE id = ${credentialId}`;
    expect(await sql`SELECT id FROM orders WHERE user_id = ${userId}`).toHaveLength(0);
    expect(await sql`SELECT id FROM audit_logs WHERE actor_user_id = ${adminId}`).toHaveLength(0);
  });
  it('issues one live trial with zero payment even with sales and mock payments disabled, including simultaneous retries', async () => {
    const results = await Promise.all([issue(), issue()]);
    expect(results.map(response => response.statusCode).sort()).toEqual([200, 201]);
    const result = results[0]!.json(); keyId = result.key.id; secret = result.apiKey;
    expect(results[1]!.json().apiKey).toBe(secret);
    expect(results[0]!.headers['cache-control']).toContain('no-store');
    expect(result.key).toMatchObject({ trialKey: true, creditsTotal: '1.00000000', concurrencyLimit: 1, status: 'ACTIVE' });
    expect(Date.parse(result.key.expiresAt) - Date.now()).toBeGreaterThan(6.99 * 86400_000);
    expect(await sql`SELECT amount::text, credit_amount::text, payment_provider, status, paid_at FROM orders WHERE user_id = ${userId}`)
      .toEqual([{ amount: '0.00000000', creditAmount: '1.00000000', paymentProvider: 'admin_grant', status: 'FULFILLED', paidAt: null }]);
    const audits = await sql`SELECT action, metadata FROM audit_logs WHERE actor_user_id = ${adminId}`;
    expect(audits).toHaveLength(1); expect(audits[0]!.action).toBe('CREATE_TRIAL_KEY');
    expect(JSON.stringify(audits)).not.toContain(secret);
    const keys = (await app.inject({ url: '/api/keys', headers: userHeaders })).json().keys;
    expect(keys).toMatchObject([{ id: keyId, trialKey: true, testKey: false, topUpProductIds: [] }]);
    expect(JSON.stringify(keys)).not.toContain(secret);
    expect((await app.inject({ url: `/api/admin/users/${userId}/keys`, headers: adminHeaders })).json().keys[0].trialKey).toBe(true);
    expect((await issue({ credits: '2' })).json().error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await issue({}, adminHeaders, otherId)).json().error.code).toBe('IDEMPOTENCY_CONFLICT');
  });
  it('uses the normal model proxy in production, counts cost but does not book the free allowance as revenue', async () => {
    const response = await inference(); expect(response.statusCode).toBe(200); await settled();
    expect(await sql`SELECT credits_used::text FROM api_keys WHERE id = ${keyId}`).toEqual([{ creditsUsed: '0.00364000' }]);
    const stats = (await app.inject({ url: '/api/admin/stats', headers: adminHeaders })).json().stats;
    expect(stats.grossRevenue).toBe(baseline.grossRevenue);
    expect(stats.usageRevenue).toBe(baseline.usageRevenue);
    expect(new Decimal(stats.wholesaleCost).sub(baseline.wholesaleCost!).toFixed(8)).toBe('0.00182000');
    expect(new Decimal(stats.trialWholesaleCost).sub(baseline.trialWholesaleCost!).toFixed(8)).toBe('0.00182000');
    expect(new Decimal(stats.usageGrossProfit).sub(baseline.usageGrossProfit!).toFixed(8)).toBe('-0.00182000');
  });
  it('enforces concurrency, allowance and expiration before calling the provider', async () => {
    let release!: () => void, started!: () => void;
    gate = new Promise<void>(resolve => { release = resolve; });
    const startedPromise = new Promise<void>(resolve => { started = resolve; }); entered = started;
    const first = inference();
    try { await startedPromise; expect((await inference()).json().error.code).toBe('KEY_CONCURRENCY_LIMIT'); }
    finally { release(); gate = null; entered = null; }
    expect((await first).statusCode).toBe(200); await settled();
    const before = calls;
    await sql`UPDATE api_keys SET credits_used = credits_total WHERE id = ${keyId}`;
    expect((await inference()).json().error.code).toBe('CREDITS_EXHAUSTED');
    await sql`UPDATE api_keys SET credits_used = 0.00728, expires_at = now() - interval '1 second' WHERE id = ${keyId}`;
    expect((await inference()).json().error.code).toBe('API_KEY_EXPIRED');
    await sql`UPDATE api_keys SET expires_at = now() + interval '1 day' WHERE id = ${keyId}`;
    expect(calls).toBe(before);
  });
  it('adds newly offered Claude models to an existing trial key issued for a different product', async () => {
    const slug = `claude-trial-${randomUUID()}`;
    const [pool] = await sql<{ id: string }[]>`INSERT INTO upstream_pools (name, slug, base_url, protocol)
      VALUES ('Claude Trial QA', ${slug}, 'https://trial.invalid', 'ANTHROPIC') RETURNING id`;
    claudePoolId = pool!.id;
    await sql`INSERT INTO upstream_credentials
      (pool_id, label, encrypted_key, key_hint, key_fingerprint, status, available_models, catalog_valid_until)
      VALUES (${claudePoolId}, 'Claude Trial QA', ${encryptSecret(slug)}, 'synthetic-only', ${upstreamKeyFingerprint(slug)},
        'ACTIVE', ARRAY['claude-trial'], now() + interval '1 day')`;
    await sql`INSERT INTO model_rates (pool_id, model, input_per_million, output_per_million)
      VALUES (${claudePoolId}, 'claude-trial', 1, 2)`;
    const headers = { authorization: `Bearer ${secret}` };
    const catalog = () => app.inject({ url: '/v1/models', headers });
    const messages = () => app.inject({ method: 'POST', url: '/v1/messages',
      headers: { 'x-api-key': secret, 'anthropic-version': '2023-06-01' },
      payload: { model: 'claude-trial', max_tokens: 64, messages: [{ role: 'user', content: 'Test request' }] } });
    expect((await catalog()).json().data.map((model: { id: string }) => model.id)).toEqual(['trial-model']);
    expect((await messages()).statusCode).toBe(404);

    const [product] = await sql<{ id: string }[]>`INSERT INTO products (pool_id, name, slug, wholesale_credits, currency)
      VALUES (${claudePoolId}, 'Claude Trial QA', ${slug}, 10, 'USD') RETURNING id`;
    claudeProductId = product!.id;
    expect((await catalog()).json().data).toEqual([
      expect.objectContaining({ id: 'claude-trial', protocols: ['ANTHROPIC'] }),
      expect.objectContaining({ id: 'trial-model', protocols: ['OPENAI'] }),
    ]);
    const anthropic = await app.inject({ url: '/v1/models', headers: { 'x-api-key': secret, 'anthropic-version': '2023-06-01' } });
    expect(anthropic.json().data).toEqual([expect.objectContaining({ id: 'claude-trial' })]);
    const { keys } = (await app.inject({ url: '/api/keys', headers: userHeaders })).json();
    expect(keys[0].models).toEqual(['claude-trial', 'trial-model']);
    expect(await sql`SELECT model FROM usable_key_models WHERE api_key_id = ${keyId} ORDER BY model`)
      .toEqual([{ model: 'claude-trial' }, { model: 'trial-model' }]);

    await sql`UPDATE upstream_pools SET active = false WHERE id = ${poolId}`;
    try {
      const response = await messages();
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ model: 'claude-trial', content: [{ text: 'Trial reply' }] });
      await settled();
      expect(await sql`SELECT credits_used::text FROM api_keys WHERE id = ${keyId}`).toEqual([{ creditsUsed: '0.01128000' }]);
    } finally {
      await sql`UPDATE upstream_pools SET active = true WHERE id = ${poolId}`;
    }
  });
  it('cannot be purchased through checkout or topped up and can be revoked only by an administrator', async () => {
    Object.assign(config, { salesEnabled: true, paymentMethods: ['prodamus'], USD_RUB_RATE: '87' });
    const forbidden = await app.inject({ method: 'POST', url: '/api/orders', headers: userHeaders,
      payload: { ...offerAcceptance, productId, paymentProvider: 'admin_grant' } });
    expect(forbidden.statusCode).toBe(400);
    const topUp = await app.inject({ method: 'POST', url: '/api/orders', headers: userHeaders,
      payload: { ...offerAcceptance, productId, paymentProvider: 'prodamus', paymentCurrency: 'RUB', balanceUsd: '1.00', topUpKeyId: keyId } });
    expect(topUp.statusCode).toBe(409);
    expect(topUp.json().error.code).toBe('KEY_TOP_UP_UNAVAILABLE');
    expect((await revoke(keyId, userId, userHeaders)).statusCode).toBe(403);
    expect((await revoke(keyId, otherId)).statusCode).toBe(404);
    expect((await revoke()).statusCode).toBe(204);
    expect((await revoke()).statusCode).toBe(204);
    expect((await inference()).json().error.code).toBe('API_KEY_INACTIVE');
    expect(await sql`SELECT id FROM audit_logs WHERE actor_user_id = ${adminId} AND action = 'REVOKE_TRIAL_KEY'`).toHaveLength(1);
    expect((await issue()).json().key.status).toBe('REVOKED');
  });
  it('does not oversell the last provider slot when distinct grants race', async () => {
    await sql`UPDATE upstream_pools SET credential_capacity = 1 WHERE id = ${poolId}`;
    const results = await Promise.all([issue({ requestId: randomUUID() }), issue({ requestId: randomUUID() })]);
    expect(results.map(result => result.statusCode).sort()).toEqual([201, 409]);
    expect(await sql`SELECT id FROM api_keys WHERE user_id = ${userId} AND status = 'ACTIVE'`).toHaveLength(1);
    expect(await sql`SELECT id FROM orders WHERE user_id = ${userId}`).toHaveLength(2);
    expect(await sql`SELECT id FROM audit_logs WHERE actor_user_id = ${adminId} AND action = 'CREATE_TRIAL_KEY'`).toHaveLength(2);
  });
});
