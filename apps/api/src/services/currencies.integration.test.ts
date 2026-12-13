import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { sessionCookieName } from '../auth/session.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { CHECKOUT_OFFER_SHA256, CHECKOUT_OFFER_VERSION } from '../legal/offer.js';
import { encryptSecret, sha256, upstreamKeyFingerprint } from '../lib/crypto.js';
import { requireRubRate } from './price-rates.js';

const offerAcceptance = { offerAccepted: true, offerVersion: CHECKOUT_OFFER_VERSION, offerIp: '203.0.113.7' } as const;

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('RUB checkout and USD ledger with HTTP payment providers', () => {
  let app: FastifyInstance;
  let provider: FastifyInstance;
  let poolId = '', productId = '', userId = '';
  let sessionHeaders: { cookie: string };
  let rubRate = 100;
  let quoteAvailable = true;
  const originalMethods = [...config.paymentMethods];
  const orderIds: string[] = [];

  async function withMockOnly(run: () => Promise<void>) {
    const enabled = [...config.paymentMethods];
    config.paymentMethods.splice(0, config.paymentMethods.length, 'mock');
    try { await run(); }
    finally { config.paymentMethods.splice(0, config.paymentMethods.length, ...enabled); }
  }

  beforeAll(async () => {
    provider = Fastify();
    provider.get('/price', async (_request, reply) => quoteAvailable
      ? `<ValCurs Date="${new Date(Date.now()).toISOString().slice(0, 10).split("-").reverse().join(".")}"><Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>${rubRate}</Value></Valute></ValCurs>` : reply.code(503).send({}));
    provider.post('/v1/responses', async () => ({
      id: 'resp_currency_test', object: 'response', status: 'completed', output: [],
      usage: { input_tokens: 1000, output_tokens: 500, total_tokens: 1500, input_tokens_details: { cached_tokens: 200 } },
    }));
    const base = await provider.listen({ host: '127.0.0.1', port: 0 });
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.hostname === 'rates.invalid') return originalFetch(`${base}${url.pathname}`, init);
      if (url.origin === base) return originalFetch(input, init);
      throw new Error(`Unexpected outbound request to ${url.hostname}`);
    });
    config.paymentMethods.push('prodamus');
    const suffix = randomUUID();
    const [pool] = await sql<{ id: string }[]>`INSERT INTO upstream_pools (name, slug, base_url, credential_capacity)
      VALUES ('Currency test', ${`currency-${suffix}`}, ${base}, 5) RETURNING id`;
    poolId = pool!.id;
    await sql`INSERT INTO upstream_credentials (pool_id, label, encrypted_key, key_hint, key_fingerprint, available_models, catalog_valid_until, status)
      VALUES (${poolId}, 'Currency test', ${encryptSecret(suffix)}, 'synthetic', ${upstreamKeyFingerprint(suffix)}, ARRAY['currency-model'], now() + interval '1 day', 'ACTIVE')`;
    const [product] = await sql<{ id: string }[]>`INSERT INTO products (pool_id, name, slug, wholesale_credits, currency, duration_days, concurrency_limit)
      VALUES (${poolId}, 'Currency key', ${`currency-${suffix}`}, 10, 'USD', NULL, 2) RETURNING id`;
    productId = product!.id;
    await sql`INSERT INTO model_rates (pool_id, model, input_per_million, cached_input_per_million, output_per_million)
      VALUES (${poolId}, 'currency-model', 1, 0.1, 2)`;
    const [user] = await sql<{ id: string }[]>`INSERT INTO users (email, password_hash) VALUES (${`${suffix}@example.test`}, 'unused') RETURNING id`;
    userId = user!.id;
    const session = randomUUID();
    await sql`INSERT INTO sessions (user_id, token_hash, expires_at)
      VALUES (${userId}, ${sha256(`${config.SESSION_SECRET}:${session}`)}, now() + interval '1 day')`;
    sessionHeaders = { cookie: `${sessionCookieName}=${session}` };
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    config.paymentMethods.splice(0, config.paymentMethods.length, ...originalMethods);
    await app?.close();
    await provider?.close();
    if (userId) {
      await sql`DELETE FROM usage_records WHERE api_key_id IN (SELECT id FROM api_keys WHERE user_id = ${userId})`;
      await sql`DELETE FROM request_leases WHERE api_key_id IN (SELECT id FROM api_keys WHERE user_id = ${userId})`;
      await sql`DELETE FROM orders WHERE user_id = ${userId} AND top_up_key_id IS NOT NULL`;
      await sql`DELETE FROM api_keys WHERE user_id = ${userId}`;
      await sql`DELETE FROM orders WHERE user_id = ${userId}`;
      await sql`DELETE FROM sessions WHERE user_id = ${userId}`;
      await sql`DELETE FROM users WHERE id = ${userId}`;
    }
    if (productId) await sql`DELETE FROM products WHERE id = ${productId}`;
    if (poolId) {
      await sql`DELETE FROM upstream_credentials WHERE pool_id = ${poolId}`;
      await sql`DELETE FROM upstream_pools WHERE id = ${poolId}`;
    }
  });

  it.each([
    {},
    { offerAccepted: false, offerVersion: CHECKOUT_OFFER_VERSION },
    { offerAccepted: 'true', offerVersion: CHECKOUT_OFFER_VERSION },
    { offerAccepted: true },
    { offerAccepted: true, offerVersion: '2026-12-09' },
  ])('rejects invalid offer acceptance %j before reserving stock or requesting payment', async acceptance => {
    const ordersBefore = await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`;
    const slotsBefore = await sql`SELECT id, assigned, reserved FROM sellable_upstream_slots WHERE pool_id = ${poolId} ORDER BY id`;
    const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { productId, paymentProvider: 'prodamus', balanceUsd: '10.00', ...acceptance } });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    expect(await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`).toEqual(ordersBefore);
    expect(await sql`SELECT id, assigned, reserved FROM sellable_upstream_slots WHERE pool_id = ${poolId} ORDER BY id`).toEqual(slotsBefore);
  });

  it('locks a RUB mock invoice and tops up its test key in USD exactly once through the authenticated endpoints', () => withMockOnly(async () => {
    rubRate = 100;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    const created = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { ...offerAcceptance, productId, paymentProvider: 'mock', paymentCurrency: 'RUB',
        offerDocumentSha256: 'untrusted-client-value', offerAcceptedAt: '2000-01-01T00:00:00Z' } });
    expect(created.statusCode).toBe(201);
    const order = created.json().order;
    orderIds.push(order.id);
    const acceptanceFor = async (id: string) => (await sql`SELECT offer_version, offer_document_sha256,
      offer_accepted_at, host(offer_accepted_ip) AS offer_accepted_ip,
      offer_accepted_at = created_at AS accepted_on_creation FROM orders WHERE id = ${id}`)[0];
    const initialAcceptance = await acceptanceFor(order.id);
    expect(initialAcceptance).toMatchObject({ offerVersion: CHECKOUT_OFFER_VERSION,
      offerDocumentSha256: CHECKOUT_OFFER_SHA256, offerAcceptedIp: '127.0.0.1', acceptedOnCreation: true });
    expect(order).toMatchObject({ amount: '2000.00000000', currency: 'RUB', creditAmount: '20.00000000',
      usdRubRate: '100.00000000', metadata: { mode: 'mock' } });
    expect(Number.isFinite(Date.parse(order.exchangeRateAt))).toBe(true);

    rubRate = 160;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    expect((await requireRubRate()).usdToRub).toBe('160.00000000');
    const complete = (id: string) => app.inject({ method: 'POST', url: `/api/payments/mock/${id}/complete`, headers: sessionHeaders });
    const completions = await Promise.all([complete(order.id), complete(order.id)]);
    expect(completions.map(response => response.statusCode)).toEqual([200, 200]);
    const [mockKey] = await sql<{ id: string; creditsTotal: string; creditsUsed: string; currency: string }[]>`
      SELECT id, credits_total::text, credits_used::text, currency FROM api_keys WHERE order_id = ${order.id}`;
    expect(mockKey).toMatchObject({ creditsTotal: '20.00000000', creditsUsed: '0.00000000', currency: 'USD' });
    expect(await sql`SELECT amount::text, credit_amount::text, usd_rub_rate::text, status FROM orders WHERE id = ${order.id}`)
      .toEqual([{ amount: '2000.00000000', creditAmount: '20.00000000', usdRubRate: '100.00000000', status: 'FULFILLED' }]);

    const missingAcceptance = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { productId, paymentProvider: 'mock', paymentCurrency: 'RUB', topUpKeyId: mockKey!.id } });
    expect(missingAcceptance.statusCode).toBe(400);

    const topUpResponse = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { ...offerAcceptance, productId, paymentProvider: 'mock', paymentCurrency: 'RUB', topUpKeyId: mockKey!.id } });
    expect(topUpResponse.statusCode).toBe(201);
    const topUp = topUpResponse.json().order;
    orderIds.push(topUp.id);
    expect(topUp).toMatchObject({ currency: 'RUB', amount: '3200.00000000', creditAmount: '20.00000000',
      usdRubRate: '160.00000000', topUpKeyId: mockKey!.id });
    const topUpAcceptance = await acceptanceFor(topUp.id);
    expect(topUpAcceptance).toMatchObject({ offerVersion: CHECKOUT_OFFER_VERSION,
      offerDocumentSha256: CHECKOUT_OFFER_SHA256, offerAcceptedIp: '127.0.0.1', acceptedOnCreation: true });
    const topUpCompletions = await Promise.all([complete(topUp.id), complete(topUp.id)]);
    expect(topUpCompletions.map(response => response.statusCode)).toEqual([200, 200]);
    expect(await sql`SELECT id, credits_total::text, credits_used::text, currency FROM api_keys WHERE order_id IN (${order.id}, ${topUp.id})`)
      .toEqual([{ id: mockKey!.id, creditsTotal: '40.00000000', creditsUsed: '0.00000000', currency: 'USD' }]);
    expect(await acceptanceFor(order.id)).toEqual(initialAcceptance);
    expect(await acceptanceFor(topUp.id)).toEqual(topUpAcceptance);
  }));

  it('still fulfils an existing unpaid order without inventing retrospective offer acceptance', () => withMockOnly(async () => {
    const [key] = await sql<{ id: string; creditsTotal: string }[]>`SELECT ak.id, ak.credits_total::text
      FROM api_keys ak JOIN orders o ON o.id = ak.order_id
      WHERE ak.user_id = ${userId} AND o.payment_provider = 'mock' ORDER BY ak.created_at LIMIT 1`;
    const created = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { ...offerAcceptance, productId, paymentProvider: 'mock', topUpKeyId: key!.id } });
    expect(created.statusCode).toBe(201);
    const orderId = created.json().order.id as string;
    orderIds.push(orderId);
    // Simulate a pending order created before migration 026: its evidence is NULL.
    await sql`UPDATE orders SET offer_version = NULL, offer_document_sha256 = NULL,
      offer_accepted_at = NULL, offer_accepted_ip = NULL WHERE id = ${orderId}`;
    const response = await app.inject({ method: 'POST', url: `/api/payments/mock/${orderId}/complete`, headers: sessionHeaders });
    expect(response.statusCode).toBe(200);
    expect(await sql`SELECT status, offer_version, offer_document_sha256, offer_accepted_at, offer_accepted_ip FROM orders WHERE id = ${orderId}`)
      .toEqual([{ status: 'FULFILLED', offerVersion: null, offerDocumentSha256: null, offerAcceptedAt: null, offerAcceptedIp: null }]);
    const [balance] = await sql<{ total: string }[]>`SELECT credits_total::text AS total FROM api_keys WHERE id = ${key!.id}`;
    expect(Number(balance!.total)).toBe(Number(key!.creditsTotal) + 20);
  }));

  it('preserves default USD mock checkout when paymentCurrency is omitted', () => withMockOnly(async () => {
    const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { ...offerAcceptance, productId, paymentProvider: 'mock' } });
    expect(response.statusCode).toBe(201);
    const order = response.json().order;
    orderIds.push(order.id);
    expect(order).toMatchObject({ currency: 'USD', amount: '20.00000000', creditAmount: '20.00000000',
      usdRubRate: null, exchangeRateAt: null, metadata: { mode: 'mock' } });
  }));

  it('rejects payment currencies incompatible with real providers before creating an order or calling checkout', async () => {
    const before = await sql`SELECT id, status, upstream_credential_id FROM orders WHERE user_id = ${userId} ORDER BY id`;
    const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { ...offerAcceptance, productId, balanceUsd: '10.00', paymentProvider: 'prodamus', paymentCurrency: 'USD' } });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_PAYMENT_CURRENCY');
    expect(await sql`SELECT id, status, upstream_credential_id FROM orders WHERE user_id = ${userId} ORDER BY id`).toEqual(before);
  });

  it('does not create or reserve a RUB order when a fresh exchange rate is unavailable', async () => {
    quoteAvailable = false;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60_000);
    try {
      const mock = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
        payload: { ...offerAcceptance, productId, paymentProvider: 'mock', paymentCurrency: 'RUB' } });
      expect(mock.statusCode).toBe(503);
      expect(mock.json().error.code).toBe('EXCHANGE_RATE_UNAVAILABLE');
      expect(await sql`SELECT id FROM orders WHERE user_id = ${userId}`).toHaveLength(orderIds.length);
    } finally { clock.mockRestore(); }
  });

  it('shows the RUB equivalent but rejects RUB checkout before reserving stock when rubles are disabled', async () => {
    const original = [...config.paymentCurrencies];
    const originalRate = config.USD_RUB_RATE;
    Object.assign(config, { USD_RUB_RATE: '90' });
    config.paymentCurrencies.splice(0, config.paymentCurrencies.length, 'USD');
    const before = await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`;
    try {
      expect((await app.inject('/api/config')).json().paymentCurrencies).toEqual(['USD']);
      expect((await app.inject('/api/products')).json().paymentCurrencies).toEqual(['USD']);
      expect((await app.inject('/api/price-rates')).json().rates).toMatchObject({ usdToRub: '90.00000000', source: 'configured' });
      const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
        payload: { ...offerAcceptance, productId, paymentProvider: 'mock', paymentCurrency: 'RUB' } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('PAYMENT_CURRENCY_DISABLED');
      expect(await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`).toEqual(before);
    } finally { config.paymentCurrencies.splice(0, config.paymentCurrencies.length, ...original); Object.assign(config, { USD_RUB_RATE: originalRate }); }
  });
});
