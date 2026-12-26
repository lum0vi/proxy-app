import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { buildApp } from '../app.js';
import { decryptSecret, encryptSecret, sha256, upstreamKeyFingerprint } from '../lib/crypto.js';
import { CHECKOUT_OFFER_VERSION } from '../legal/offer.js';
import { sessionCookieName } from '../auth/session.js';
import { parseProdamusForm, prodamusSignature } from './prodamus.js';

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;
integration('custom USD balance with Prodamus over HTTP and PostgreSQL', () => {
  let app: FastifyInstance, provider: FastifyInstance;
  let userId = '', poolId = '', productId = '', session = '';
  let failCheckout = false, invalidLink = false, calls = 0;
  const rate = config.USD_RUB_RATE;
  const methods = [...config.paymentMethods];
  const accepted = { offerAccepted: true, offerVersion: CHECKOUT_OFFER_VERSION };
  const headers = () => ({ cookie: `${sessionCookieName}=${session}` });
  const create = (fields: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: '/api/orders', headers: headers(),
    payload: { ...accepted, productId, balanceUsd: '12.34', expectedUsdRubRate: '100', paymentProvider: 'prodamus', paymentCurrency: 'RUB', ...fields } });
  const payload = (orderId: string, paymentId: string, fields: Record<string, unknown> = {}) => ({
    date: '2026-12-12T12:00:00+03:00', order_id: paymentId, order_num: orderId, domain: 'ksapi-test.payform.ru',
    sum: '1234.00', currency: 'rub', payment_status: 'success', payment_init: 'manual', _param_ksapi_test: '0', ...fields,
  });
  const deliver = (data: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/webhooks/prodamus',
    headers: { sign: prodamusSignature(data, config.PRODAMUS_SECRET_KEY), 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(Object.entries(data).map(([k, v]) => [k, String(v)])).toString() });
  beforeAll(async () => {
    Object.assign(config, { USD_RUB_RATE: '100' });
    provider = Fastify();
    provider.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    provider.post('/', async (request, reply) => {
      calls++;
      const form = new URLSearchParams(String(request.body));
      expect(form.get('do')).toBe('link'); expect(form.get('payments_limit')).toBe('1');
      expect(form.get('payment_method')).toBe('SBP'); expect(form.get('currency')).toBe('rub');
      expect(form.get('products[0][price]')).toBe(config.USD_RUB_RATE === '87.5' ? '88.38' : '1234.00');
      expect(form.get('products[0][quantity]')).toBe('1');
      expect(form.get('sys')).toBe(config.PRODAMUS_SYS || null);
      expect(form.get('urlNotification')).toBe(config.PRODAMUS_SYS ? 'http://localhost:8080/api/webhooks/prodamus' : null);
      const { signature, ...signed } = parseProdamusForm(form.toString());
      expect(signature).toBe(prodamusSignature(signed, config.PRODAMUS_SECRET_KEY));
      return failCheckout ? reply.code(503).send('synthetic outage') : invalidLink ? 'https://untrusted.invalid/payment' : `https://payform.ru/test-${form.get('order_id')}/`;
    });
    provider.post('/v1/responses', async () => ({ id: 'resp_rub', object: 'response', model: 'rub-model', output: [],
      usage: { input_tokens: 1000, output_tokens: 500, input_tokens_details: { cached_tokens: 200 } } }));
    const base = await provider.listen({ host: '127.0.0.1', port: 0 });
    const fetchHttp = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.hostname === 'ksapi-test.payform.ru') return fetchHttp(base + '/', init);
      if (url.hostname === 'provider.invalid') return fetchHttp(base + url.pathname, init);
      throw new Error(`Unexpected outbound request: ${url.hostname}`);
    });
    config.paymentMethods.splice(0, config.paymentMethods.length, 'prodamus');
    const suffix = randomUUID();
    const [pool] = await sql`INSERT INTO upstream_pools (name, slug, base_url, credential_capacity)
      VALUES ('RUB test', ${suffix}, 'https://provider.invalid', 100) RETURNING id`;
    poolId = pool!.id;
    await sql`INSERT INTO upstream_credentials (pool_id, label, encrypted_key, key_hint, key_fingerprint, available_models, catalog_valid_until, status)
      VALUES (${poolId}, 'Synthetic', ${encryptSecret(suffix)}, 'synthetic', ${upstreamKeyFingerprint(suffix)}, ARRAY['rub-model'], now() + interval '1 day', 'ACTIVE')`;
    const [product] = await sql`INSERT INTO products (pool_id, name, slug, wholesale_credits, currency, duration_days, concurrency_limit)
      VALUES (${poolId}, 'Access', ${suffix}, 10, 'USD', NULL, 2) RETURNING id`;
    productId = product!.id;
    await sql`INSERT INTO model_rates (pool_id, model, input_per_million, cached_input_per_million, output_per_million) VALUES (${poolId}, 'rub-model', 1, 0.1, 2)`;
    const [user] = await sql`INSERT INTO users (email, password_hash) VALUES (${suffix + '@example.test'}, 'unused') RETURNING id`;
    userId = user!.id; session = randomUUID();
    await sql`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (${userId}, ${sha256(`${config.SESSION_SECRET}:${session}`)}, now() + interval '1 day')`;
    app = await buildApp(); await app.ready();
  });
  afterAll(async () => {
    Object.assign(config, { USD_RUB_RATE: rate });
    vi.unstubAllGlobals(); vi.restoreAllMocks();
    config.paymentMethods.splice(0, config.paymentMethods.length, ...methods);
    await app?.close(); await provider?.close();
    if (userId) {
      await sql`DELETE FROM usage_records WHERE api_key_id IN (SELECT id FROM api_keys WHERE user_id = ${userId})`;
      await sql`DELETE FROM request_leases WHERE api_key_id IN (SELECT id FROM api_keys WHERE user_id = ${userId})`;
      await sql`DELETE FROM payment_events WHERE provider = 'prodamus' AND payload->>'orderId' IN (SELECT id::text FROM orders WHERE user_id = ${userId})`;
      await sql`DELETE FROM orders WHERE user_id = ${userId} AND top_up_key_id IS NOT NULL`;
      await sql`DELETE FROM api_keys WHERE user_id = ${userId}`;
      await sql`DELETE FROM orders WHERE user_id = ${userId}`;
      await sql`DELETE FROM sessions WHERE user_id = ${userId}`;
      await sql`DELETE FROM users WHERE id = ${userId}`;
    }
    if (poolId) {
      await sql`DELETE FROM products WHERE pool_id = ${poolId}`;
      await sql`DELETE FROM upstream_credentials WHERE pool_id = ${poolId}`;
      await sql`DELETE FROM upstream_pools WHERE id = ${poolId}`;
    }
  });
  it('creates the selected USD amount without a second markup, then credits once under duplicate delivery', async () => {
    const response = await create(); expect(response.statusCode).toBe(201);
    const order = response.json().order;
    expect(response.body).not.toContain(config.PRODAMUS_SECRET_KEY);
    expect(order).toMatchObject({ amount: '1234.00000000', creditAmount: '12.34000000', currency: 'RUB', usdRubRate: '100.00000000' });
    expect(calls).toBe(1);
    expect(await sql`SELECT id FROM api_keys WHERE user_id = ${userId}`).toHaveLength(0);
    const results = await Promise.all([deliver(payload(order.id, '90000001')), deliver(payload(order.id, '90000001'))]);
    expect(results.map(r => [r.statusCode, r.body])).toEqual([[200, 'success'], [200, 'success']]);
    expect((await deliver(payload(order.id, '99999999'))).statusCode).toBe(400);
    expect(await sql`SELECT credits_total::text, currency FROM api_keys WHERE user_id = ${userId}`)
      .toEqual([{ creditsTotal: '12.34000000', currency: 'USD' }]);
  });
  it('tops up only the selected owned key once, including a delayed confirmation', async () => {
    const [key] = await sql`SELECT id FROM api_keys WHERE user_id = ${userId}`;
    const result = await create({ topUpKeyId: key!.id }); expect(result.statusCode).toBe(201);
    const id = result.json().order.id;
    expect((await deliver(payload(id, '90000001'))).statusCode).toBe(400);
    await sql`UPDATE orders SET status = 'EXPIRED', reserved_until = now() - interval '1 hour' WHERE id = ${id}`;
    await Promise.all([deliver(payload(id, '90000002')), deliver(payload(id, '90000002'))]);
    expect(await sql`SELECT id, credits_total::text FROM api_keys WHERE user_id = ${userId}`)
      .toEqual([{ id: key!.id, creditsTotal: '24.68000000' }]);
  });
  it('accepts signed dashboard notifications without SYS and refuses unsupported payment methods', async () => {
    const sys = config.PRODAMUS_SYS;
    Object.assign(config, { PRODAMUS_SYS: '' });
    try {
      expect((await app.inject('/api/config')).json().paymentMethods).toContain('prodamus');
      expect((await create({ paymentProvider: 'retired' })).statusCode).toBe(400);
      const response = await create();
      expect(response.statusCode).toBe(201);
      const id = response.json().order.id;
      const data = payload(id, '90000005', { sum: '1234.000000', currency: 'RUB' });
      const result = await app.inject({ method: 'POST', url: '/api/webhooks/prodamus',
        headers: { sign: prodamusSignature(data, config.PRODAMUS_SECRET_KEY) }, payload: data });
      expect(result.statusCode).toBe(200);
      expect((await deliver(data)).body).toBe('success');
      expect(await sql`SELECT credits_total::text FROM api_keys WHERE order_id = ${id}`).toEqual([{ creditsTotal: '12.34000000' }]);
    } finally { Object.assign(config, { PRODAMUS_SYS: sys }); }
  });
  it('credits a signed dashboard notification without optional fields only once across delivery formats', async () => {
    const order = (await create()).json().order;
    const data = payload(order.id, '12-34567-89012');
    const { _param_ksapi_test, ...signed } = data;
    const headers = { sign: prodamusSignature(signed, config.PRODAMUS_SECRET_KEY), 'content-type': 'text/plain' };
    const post = (body: unknown) => app.inject({ method: 'POST', url: '/api/webhooks/prodamus', headers, payload: JSON.stringify(body) });
    expect((await post({ ...signed, sum: '1' })).statusCode).toBe(400);
    expect((await post(signed)).body).toBe('success');
    expect((await deliver({ ...signed, order_id: '123456789012' })).body).toBe('success');
    expect(await sql`SELECT status FROM orders WHERE id = ${order.id}`).toEqual([{ status: 'FULFILLED' }]);
    expect(await sql`SELECT credits_total::text FROM api_keys WHERE order_id = ${order.id}`).toEqual([{ creditsTotal: '12.34000000' }]);
    expect(await sql`SELECT event_id FROM payment_events WHERE provider = 'prodamus' AND payload->>'orderId' = ${order.id}`)
      .toEqual([{ eventId: '123456789012:success' }]);
  });
  it('verifies multipart dashboard forms with signed nested products and rejects duplicated fields', async () => {
    const order = (await create()).json().order;
    const fields = payload(order.id, '90000009');
    const product = { name: 'Доступ к API · 12.34 USD', price: '1234.00', quantity: '1', sum: '1234.00' };
    const sign = prodamusSignature({ ...fields, products: [product] }, config.PRODAMUS_SECRET_KEY);
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
    for (const [k, v] of Object.entries(product)) form.append(`products[0][${k}]`, v);
    const send = async () => {
      const body = new Response(form);
      return app.inject({ method: 'POST', url: '/api/webhooks/prodamus',
        headers: { sign, 'content-type': body.headers.get('content-type')! }, payload: Buffer.from(await body.arrayBuffer()) });
    };
    form.append('sum', '1234.00');
    expect((await send()).statusCode).toBe(400);
    form.set('sum', '1234.00');
    form.set('products[0][price]', '0.01');
    expect((await send()).statusCode).toBe(400);
    form.set('products[0][price]', product.price);
    expect((await send()).body).toBe('success');
    expect((await send()).body).toBe('success');
    expect(await sql`SELECT credits_total::text FROM api_keys WHERE order_id = ${order.id}`).toEqual([{ creditsTotal: '12.34000000' }]);
  });
  it('credits an expired order exactly once for a JSON UUIDv7 payment and prevents its reuse', async () => {
    const order = (await create()).json().order;
    await sql`UPDATE orders SET status = 'EXPIRED', reserved_until = now() - interval '1 hour' WHERE id = ${order.id}`;
    const ref = '019a2fc7-b619-7ad7-9f6b-b01cc7432f68';
    const send = (id: string, paymentId: string) => {
      const data = payload(id, paymentId, { callbackType: 'json', attempt: '4' });
      return app.inject({ method: 'POST', url: '/api/webhooks/prodamus',
        headers: { sign: prodamusSignature(data, config.PRODAMUS_SECRET_KEY) }, payload: data });
    };
    const results = await Promise.all([send(order.id, ref), send(order.id, ref.toUpperCase())]);
    expect(results.map(r => [r.statusCode, r.body])).toEqual([[200, 'success'], [200, 'success']]);
    expect(await sql`SELECT status, paid_at IS NOT NULL AS paid FROM orders WHERE id = ${order.id}`)
      .toEqual([{ status: 'FULFILLED', paid: true }]);
    expect(await sql`SELECT credits_total::text FROM api_keys WHERE order_id = ${order.id}`).toEqual([{ creditsTotal: '12.34000000' }]);
    expect(await sql`SELECT event_id FROM payment_events WHERE provider = 'prodamus' AND payload->>'orderId' = ${order.id}`)
      .toEqual([{ eventId: `${ref}:success` }]);
    const other = (await create()).json().order;
    expect((await send(other.id, ref)).statusCode).toBe(400);
    expect(await sql`SELECT status FROM orders WHERE id = ${other.id}`).toEqual([{ status: 'PENDING' }]);
  });
  it('acknowledges a verified late payment without reopening a refunded order', async () => {
    const id = (await create()).json().order.id;
    await sql`UPDATE orders SET status = 'REFUNDED' WHERE id = ${id}`;
    const data = payload(id, '90000007');
    expect((await deliver(data)).body).toBe('success');
    expect((await deliver(data)).body).toBe('success');
    expect(await sql`SELECT status FROM orders WHERE id = ${id}`).toEqual([{ status: 'REFUNDED' }]);
    expect(await sql`SELECT id FROM api_keys WHERE order_id = ${id}`).toHaveLength(0);
  });
  it('rejects altered, underpaid, foreign-merchant and demo confirmations without granting access', async () => {
    const order = (await create()).json().order;
    for (const fields of [{ sum: '1233.99' }, { sum: '1234.01' }, { currency: 'usd' }, { domain: 'elsewhere.payform.ru' }, { demo_mode: '1' }]) {
      expect((await deliver(payload(order.id, '90000003', fields))).statusCode).toBe(400);
    }
    const invalid = await app.inject({ method: 'POST', url: '/api/webhooks/prodamus', payload: payload(order.id, '90000003'), headers: { sign: '0'.repeat(64) } });
    expect(invalid.statusCode).toBe(400);
    expect(await sql`SELECT id FROM api_keys WHERE order_id = ${order.id}`).toHaveLength(0);
    expect((await sql`SELECT status FROM orders WHERE id = ${order.id}`)[0]!.status).toBe('PENDING');
  });
  it('debits USD at the quoted margin while retaining provider cost in USD', async () => {
    const [key] = await sql`SELECT id, encrypted_key FROM api_keys WHERE user_id = ${userId} AND credits_total = 24.68`;
    const response = await app.inject({ method: 'POST', url: '/v1/responses',
      headers: { authorization: `Bearer ${decryptSecret(key!.encryptedKey)}` }, payload: { model: 'rub-model', input: 'synthetic check', max_output_tokens: 500 } });
    expect(response.statusCode).toBe(200);
    await vi.waitFor(async () => {
      const [usage] = await sql`SELECT cost::text, retail_cost::text, status FROM usage_records WHERE api_key_id = ${key!.id}`;
      expect(usage).toEqual({ cost: '0.00182000', retailCost: '0.00364000', status: 'SUCCEEDED' });
    });
    expect(await sql`SELECT credits_used::text, currency FROM api_keys WHERE id = ${key!.id}`)
      .toEqual([{ creditsUsed: '0.00364000', currency: 'USD' }]);
  });
  it('validates amount and offer before writing an order or calling Prodamus', async () => {
    const before = calls;
    const [count] = await sql`SELECT count(*)::int AS n FROM orders WHERE user_id = ${userId}`;
    for (const balanceUsd of [undefined, '', '0.99', '100.01', '-1', '0', '100001', '1e3', '100.001', 1000]) expect((await create({ balanceUsd })).statusCode).toBe(400);
    expect((await create({ offerAccepted: false })).statusCode).toBe(400);
    expect((await sql`SELECT count(*)::int AS n FROM orders WHERE user_id = ${userId}`)[0]).toEqual(count);
    expect(calls).toBe(before);
  });
  it('rejects a stale quote before calling Prodamus', async () => {
    const before = calls;
    expect((await create({ expectedUsdRubRate: '99.9' })).statusCode).toBe(409);
    expect(calls).toBe(before);
  });
  it('rounds a half-kopeck invoice once and honors its rate after the market changes', async () => {
    Object.assign(config, { USD_RUB_RATE: '87.5' });
    try {
      const response = await create({ balanceUsd: '1.01', expectedUsdRubRate: '87.50000000' });
      expect(response.statusCode).toBe(201);
      const order = response.json().order;
      expect(order).toMatchObject({ amount: '88.38000000', creditAmount: '1.01000000', usdRubRate: '87.50000000' });
      Object.assign(config, { USD_RUB_RATE: '98' });
      expect((await deliver(payload(order.id, '90000008', { sum: '88.38' }))).body).toBe('success');
      expect(await sql`SELECT credits_total::text, currency FROM api_keys WHERE order_id = ${order.id}`)
        .toEqual([{ creditsTotal: '1.01000000', currency: 'USD' }]);
    } finally { Object.assign(config, { USD_RUB_RATE: '100' }); }
  });
  it('releases the order reservation when the provider fails, without issuing a key', async () => {
    failCheckout = true;
    const response = await create(); expect(response.statusCode).toBe(502);
    const [order] = await sql`SELECT id, status FROM orders WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1`;
    expect(order!.status).toBe('FAILED');
    expect(await sql`SELECT id FROM api_keys WHERE order_id = ${order!.id}`).toHaveLength(0);
    const late = payload(order!.id, '90000006');
    expect((await deliver(late)).body).toBe('success');
    expect((await deliver(late)).body).toBe('success');
    expect(await sql`SELECT credits_total::text FROM api_keys WHERE order_id = ${order!.id}`).toEqual([{ creditsTotal: '12.34000000' }]);
  });
  it('rejects a checkout link on an unrelated domain', async () => {
    failCheckout = false; invalidLink = true;
    expect((await create()).statusCode).toBe(502);
    const [order] = await sql`SELECT status FROM orders WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1`;
    expect(order!.status).toBe('FAILED');
  });
});
