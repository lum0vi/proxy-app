import { createHash, createHmac, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { sessionCookieName } from '../auth/session.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { CHECKOUT_OFFER_SHA256, CHECKOUT_OFFER_VERSION } from '../legal/offer.js';
import { decryptSecret, encryptSecret, sha256, upstreamKeyFingerprint } from '../lib/crypto.js';
import { createOrder } from './orders.js';
import { canonicalWebhookPayload } from './payments.js';
import { requireRubRate } from './price-rates.js';

const offerAcceptance = { offerAccepted: true, offerVersion: CHECKOUT_OFFER_VERSION, offerIp: '203.0.113.7' } as const;

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('RUB checkout and USD ledger with HTTP payment providers', () => {
  let app: FastifyInstance;
  let provider: FastifyInstance;
  let poolId = '', productId = '', userId = '', keyId = '';
  let sessionHeaders: { cookie: string };
  let rubRate = 100;
  let quoteAvailable = true;
  let cryptoCheckoutRequests = 0;
  const originalMethods = [...config.paymentMethods];
  const orderIds: string[] = [];
  const eventIds: string[] = [];

  async function withMockOnly(run: () => Promise<void>) {
    const enabled = [...config.paymentMethods];
    config.paymentMethods.splice(0, config.paymentMethods.length, 'mock');
    try { await run(); }
    finally { config.paymentMethods.splice(0, config.paymentMethods.length, ...enabled); }
  }

  const buy = async (paymentProvider: 'robokassa' | 'nowpayments', topUpKeyId?: string) => {
    const order = await createOrder({ ...offerAcceptance, userId, userEmail: 'currencies@example.test', productId, paymentProvider, ...(topUpKeyId && { topUpKeyId }) });
    orderIds.push(String(order.id));
    return order;
  };
  const findPayment = (order: Record<string, unknown>) => {
    const fields = new URL(String(order.checkoutUrl)).searchParams;
    return { InvId: fields.get('InvId')!, OutSum: fields.get('OutSum')!, Shp_order: fields.get('Shp_order')!, Shp_test: fields.get('Shp_test')! };
  };
  const deliverRub = (payment: Record<string, string>, options: { signature?: string; get?: boolean } = {}) => {
    eventIds.push(`${payment.InvId}:succeeded`);
    const signature = options.signature ?? createHash('sha256').update([
      payment.OutSum, payment.InvId, config.ROBOKASSA_PASSWORD_2,
      ...Object.keys(payment).filter(key => key.startsWith('Shp_')).sort().map(key => `${key}=${payment[key]}`),
    ].join(':')).digest('hex');
    const payload = new URLSearchParams({ ...payment, SignatureValue: signature }).toString();
    return options.get ? app.inject(`/api/webhooks/robokassa?${payload}`)
      : app.inject({ method: 'POST', url: '/api/webhooks/robokassa', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload });
  };

  beforeAll(async () => {
    provider = Fastify();
    provider.get('/price', async (_request, reply) => quoteAvailable
      ? `<ValCurs Date="${new Date(Date.now()).toISOString().slice(0, 10).split("-").reverse().join(".")}"><Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>${rubRate}</Value></Valute></ValCurs>` : reply.code(503).send({}));
    provider.post('/v1/payment', async request => {
      cryptoCheckoutRequests++;
      const payload = request.body as Record<string, any>;
      expect(payload).toMatchObject({ pay_currency: 'usdtton', pay_amount: 20 });
      return { payment_id: '173000000001', pay_address: 'synthetic-ton-address', pay_amount: payload.pay_amount, pay_currency: payload.pay_currency };
    });
    provider.post('/v1/responses', async () => ({
      id: 'resp_currency_test', object: 'response', status: 'completed', output: [],
      usage: { input_tokens: 1000, output_tokens: 500, total_tokens: 1500, input_tokens_details: { cached_tokens: 200 } },
    }));
    const base = await provider.listen({ host: '127.0.0.1', port: 0 });
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (['nowpayments.invalid', 'rates.invalid'].includes(url.hostname)) return originalFetch(`${base}${url.pathname}`, init);
      if (url.origin === base) return originalFetch(input, init);
      throw new Error(`Unexpected outbound request to ${url.hostname}`);
    });
    config.paymentCurrencies.push('USDT');
    config.paymentMethods.push('robokassa', 'nowpayments', 'prodamus');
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
    config.paymentCurrencies.splice(config.paymentCurrencies.indexOf('USDT'), 1);
    config.paymentMethods.splice(0, config.paymentMethods.length, ...originalMethods);
    await app?.close();
    await provider?.close();
    if (eventIds.length) await sql`DELETE FROM payment_events WHERE event_id IN ${sql(eventIds)}`;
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
    const requestsBefore = cryptoCheckoutRequests;
    const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { productId, paymentProvider: 'nowpayments', ...acceptance } });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    expect(await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`).toEqual(ordersBefore);
    expect(await sql`SELECT id, assigned, reserved FROM sellable_upstream_slots WHERE pool_id = ${poolId} ORDER BY id`).toEqual(slotsBefore);
    expect(cryptoCheckoutRequests).toBe(requestsBefore);
  });

  it('locks 2000 RUB for 20 USD and credits once after expiry and a rate change, only on a signed ResultURL', async () => {
    const order = await buy('robokassa');
    expect(order).toMatchObject({ amount: '2000.00000000', currency: 'RUB', creditAmount: '20.00000000', usdRubRate: '100.00000000' });
    const url = new URL(String(order.checkoutUrl));
    expect(url.origin).toBe('https://auth.robokassa.ru');
    expect(url.searchParams.get('IncCurrLabel')).toBe('SBP');
    expect(url.searchParams.get('OutSum')).toBe('2000.00');
    expect(JSON.parse(decodeURIComponent(url.searchParams.get('Receipt')!))).toMatchObject({ items: [{ sum: 2000, quantity: 1 }] });
    const payment = findPayment(order);
    expect((await deliverRub(payment, { signature: '0'.repeat(64) })).statusCode).toBe(400);
    expect(await sql`SELECT id FROM api_keys WHERE user_id = ${userId}`).toHaveLength(0);
    rubRate = 150;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    expect((await requireRubRate()).usdToRub).toBe('150.00000000');
    await sql`UPDATE orders SET status = 'EXPIRED', reserved_until = now() - interval '1 minute' WHERE id = ${String(order.id)}`;
    // Live notifications may have six decimals rather than checkout's two.
    payment.OutSum = '2000.000000';
    const responses = await Promise.all([deliverRub(payment), deliverRub(payment, { get: true })]);
    expect(responses.map(response => response.statusCode)).toEqual([200, 200]);
    expect(responses.map(response => response.body)).toEqual([`OK${payment.InvId}`, `OK${payment.InvId}`]);
    expect(responses[0]!.headers['content-type']).toContain('text/plain');
    expect(await sql`SELECT id FROM payment_events WHERE provider = 'robokassa' AND event_id = ${`${payment.InvId}:succeeded`}`).toHaveLength(1);
    const keys = await sql<{ id: string; creditsTotal: string; currency: string }[]>`
      SELECT id, credits_total::text, currency FROM api_keys WHERE user_id = ${userId}`;
    expect(keys).toMatchObject([{ creditsTotal: '20.00000000', currency: 'USD' }]);
    keyId = keys[0]!.id;
  });

  it('charges USD, not RUB, for usage of a key bought in rubles', async () => {
    const [key] = await sql<{ encryptedKey: string }[]>`SELECT encrypted_key FROM api_keys WHERE id = ${keyId}`;
    const response = await app.inject({ method: 'POST', url: '/v1/responses',
      headers: { authorization: `Bearer ${decryptSecret(key!.encryptedKey)}` }, payload: { model: 'currency-model', input: 'test' } });
    expect(response.statusCode).toBe(200);
    let used = '';
    for (let attempt = 0; attempt < 40; attempt++) {
      const [key] = await sql<{ used: string }[]>`SELECT credits_used::text AS used FROM api_keys WHERE id = ${keyId}`;
      used = key!.used;
      if (Number(used) > 0) break;
      await delay(25);
    }
    expect(used).toBe('0.00364000');
  });

  it('rejects amount, invoice, shop and payment-mode mismatches before accepting a RUB top-up', async () => {
    const order = await buy('robokassa', keyId);
    expect(order).toMatchObject({ amount: '3000.00000000', creditAmount: '20.00000000' });
    const payment = findPayment(order);
    expect((await deliverRub({ ...payment, OutSum: '2999.99' })).statusCode).toBe(400);
    expect((await deliverRub({ ...payment, InvId: '9223372036854775807' })).statusCode).toBe(400);
    expect((await deliverRub({ ...payment, Shp_test: '1' })).statusCode).toBe(400);
    await sql`UPDATE orders SET metadata = metadata || '{"merchantLogin":"another-shop"}'::jsonb WHERE id = ${String(order.id)}`;
    expect((await deliverRub(payment)).statusCode).toBe(400);
    await sql`UPDATE orders SET metadata = metadata || ${sql.json({ merchantLogin: config.ROBOKASSA_MERCHANT_LOGIN })} WHERE id = ${String(order.id)}`;
    expect((await deliverRub(payment)).statusCode).toBe(200);
    expect((await deliverRub(payment)).body).toBe(`OK${payment.InvId}`);
    // Validation still applies to an already processed invoice.
    expect((await deliverRub({ ...payment, OutSum: '0.01' })).statusCode).toBe(400);
    expect(await sql`SELECT id, credits_total::text FROM api_keys WHERE user_id = ${userId}`)
      .toEqual([{ id: keyId, creditsTotal: '40.00000000' }]);
  });

  it('accepts a full signed USDT-on-TON top-up of the same RUB-purchased key', async () => {
    const order = await buy('nowpayments', keyId);
    expect(order).toMatchObject({ currency: 'USDT', amount: '20.00000000', creditAmount: '20.00000000', metadata: { asset: 'USDT', network: 'TON' } });
    const eventId = '173000000001:finished';
    eventIds.push(eventId);
    const deliver = (paid: string, currency = 'usdtton') => {
      const payload = { payment_id: '173000000001', payment_status: 'finished', order_id: order.id,
        price_currency: 'usd', price_amount: 20, pay_currency: currency, actually_paid: paid };
      return app.inject({ method: 'POST', url: '/api/webhooks/nowpayments', payload,
        headers: { 'x-nowpayments-sig': createHmac('sha512', config.NOWPAYMENTS_IPN_SECRET).update(canonicalWebhookPayload(payload)).digest('hex') } });
    };
    expect((await deliver('19.99')).statusCode).toBe(400);
    expect((await deliver('20', 'ton')).statusCode).toBe(400);
    expect((await deliver('20')).statusCode).toBe(200);
    expect((await deliver('20')).json().duplicate).toBe(true);
    expect(await sql`SELECT id, credits_total::text, credits_used::text FROM api_keys WHERE user_id = ${userId}`)
      .toEqual([{ id: keyId, creditsTotal: '60.00000000', creditsUsed: '0.00364000' }]);
  });

  it('keeps a durable invoice ID and handles late confirmation after a checkout failure exactly once', async () => {
    const order = await buy('robokassa', keyId);
    const payment = findPayment(order);
    await sql`UPDATE orders SET status = 'FAILED', checkout_url = NULL WHERE id = ${String(order.id)}`;
    expect((await deliverRub(payment, { signature: 'f'.repeat(64) })).statusCode).toBe(400);
    expect((await deliverRub({ ...payment, OutSum: '0.01' })).statusCode).toBe(400);
    expect(await sql`SELECT status, external_id FROM orders WHERE id = ${String(order.id)}`)
      .toEqual([{ status: 'FAILED', externalId: payment.InvId }]);
    const results = await Promise.all([deliverRub(payment), deliverRub(payment)]);
    expect(results.map(response => response.body)).toEqual([`OK${payment.InvId}`, `OK${payment.InvId}`]);
    expect(await sql`SELECT status, external_id, metadata->>'testPayment' AS test FROM orders WHERE id = ${String(order.id)}`)
      .toEqual([{ status: 'FULFILLED', externalId: payment.InvId, test: 'false' }]);
    expect(await sql`SELECT id, credits_total::text FROM api_keys WHERE user_id = ${userId}`)
      .toEqual([{ id: keyId, creditsTotal: '80.00000000' }]);
  });

  it('acknowledges a verified late confirmation without reopening a refunded order', async () => {
    const order = await buy('robokassa', keyId);
    await sql`UPDATE orders SET status = 'REFUNDED' WHERE id = ${String(order.id)}`;
    const payment = findPayment(order);
    expect((await deliverRub(payment)).body).toBe(`OK${payment.InvId}`);
    expect(await sql`SELECT status FROM orders WHERE id = ${String(order.id)}`).toEqual([{ status: 'REFUNDED' }]);
    expect(await sql`SELECT credits_total::text FROM api_keys WHERE id = ${keyId}`).toEqual([{ creditsTotal: '80.00000000' }]);
  });

  it('hides unconfigured SBP from payable methods and rejects checkout without reserving inventory', async () => {
    const password = config.ROBOKASSA_PASSWORD_2;
    const before = await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`;
    Object.assign(config, { ROBOKASSA_PASSWORD_2: '' });
    try {
      expect((await app.inject('/api/products')).json().paymentMethods).not.toContain('robokassa');
      expect((await app.inject('/api/config')).json().paymentMethods).not.toContain('robokassa');
      await expect(buy('robokassa')).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_DISABLED' });
      expect(await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`).toEqual(before);
    } finally { Object.assign(config, { ROBOKASSA_PASSWORD_2: password }); }
  });

  it('does not allow test Robokassa money to top up a live key', async () => {
    Object.assign(config, { ROBOKASSA_TEST_MODE: true });
    try { await expect(buy('robokassa', keyId)).rejects.toMatchObject({ code: 'TOP_UP_PAYMENT_METHOD_MISMATCH' }); }
    finally { Object.assign(config, { ROBOKASSA_TEST_MODE: false }); }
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
    const beforeCryptoCreations = cryptoCheckoutRequests;
    for (const [paymentProvider, paymentCurrency] of [['prodamus', 'USDT'], ['nowpayments', 'RUB']]) {
      const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
        payload: { ...offerAcceptance, productId, balanceUsd: '10.00', paymentProvider, paymentCurrency } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_PAYMENT_CURRENCY');
    }
    expect(await sql`SELECT id, status, upstream_credential_id FROM orders WHERE user_id = ${userId} ORDER BY id`).toEqual(before);
    expect(cryptoCheckoutRequests).toBe(beforeCryptoCreations);
  });

  it('does not create or reserve a RUB order when a fresh exchange rate is unavailable', async () => {
    quoteAvailable = false;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60_000);
    try {
      await expect(buy('robokassa', keyId)).rejects.toMatchObject({ code: 'EXCHANGE_RATE_UNAVAILABLE' });
      const mock = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
        payload: { ...offerAcceptance, productId, paymentProvider: 'mock', paymentCurrency: 'RUB' } });
      expect(mock.statusCode).toBe(503);
      expect(mock.json().error.code).toBe('EXCHANGE_RATE_UNAVAILABLE');
      expect(await sql`SELECT id FROM orders WHERE user_id = ${userId}`).toHaveLength(orderIds.length);
    } finally { clock.mockRestore(); }
  });

  it('creates and tops up a clearly marked Robokassa test key without allowing real funds to top it up', async () => {
    const savedRate = config.USD_RUB_RATE;
    Object.assign(config, { ROBOKASSA_TEST_MODE: true, USD_RUB_RATE: '100' });
    try {
      const order = await buy('robokassa');
      expect((order.metadata as Record<string, unknown>).testPayment).toBe(true);
      expect(new URL(String(order.checkoutUrl)).searchParams.get('IsTest')).toBe('1');
      const payment = findPayment(order);
      expect((await deliverRub(payment)).statusCode).toBe(200);
      const [testKey] = await sql<{ id: string }[]>`SELECT id FROM api_keys WHERE order_id = ${String(order.id)}`;
      const catalog = (await app.inject('/api/products')).json();
      expect(catalog.testPaymentMethods).toContain('robokassa');
      const keys = (await app.inject({ url: '/api/keys', headers: sessionHeaders })).json().keys;
      expect(keys.find((key: { id: string }) => key.id === testKey!.id).testKey).toBe(true);
      const topUp = await buy('robokassa', testKey!.id);
      const confirmations = await Promise.all([deliverRub(findPayment(topUp)), deliverRub(findPayment(topUp))]);
      expect(confirmations.map(response => response.statusCode)).toEqual([200, 200]);
      expect(await sql`SELECT credits_total::text FROM api_keys WHERE id = ${testKey!.id}`).toEqual([{ creditsTotal: '40.00000000' }]);
      await expect(buy('nowpayments', testKey!.id)).rejects.toMatchObject({ code: 'TOP_UP_PAYMENT_METHOD_MISMATCH' });
    } finally { Object.assign(config, { ROBOKASSA_TEST_MODE: false, USD_RUB_RATE: savedRate }); }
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

  it('blocks keys originally paid with the Robokassa test shop in production', async () => {
    const [key] = await sql<{ encryptedKey: string }[]>`SELECT encrypted_key FROM api_keys WHERE id = ${keyId}`;
    const mode = config.NODE_ENV;
    await sql`UPDATE orders SET metadata = metadata || '{"testPayment":true}'::jsonb WHERE id = (SELECT order_id FROM api_keys WHERE id = ${keyId})`;
    Object.assign(config, { NODE_ENV: 'production' });
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/responses',
        headers: { authorization: `Bearer ${decryptSecret(key!.encryptedKey)}` }, payload: { model: 'currency-model', input: 'test' } });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('TEST_KEY_DISABLED');
      await expect(createOrder({ ...offerAcceptance, userId, userEmail: 'test@example.test', productId,
        paymentProvider: 'nowpayments', topUpKeyId: keyId })).rejects.toMatchObject({ code: 'KEY_TOP_UP_UNAVAILABLE' });
    } finally { Object.assign(config, { NODE_ENV: mode }); }
  });
});
