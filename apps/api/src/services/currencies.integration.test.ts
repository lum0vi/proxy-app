import { createHash, createHmac, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { sessionCookieName } from '../auth/session.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { decryptSecret, encryptSecret, sha256, upstreamKeyFingerprint } from '../lib/crypto.js';
import { createOrder } from './orders.js';
import { canonicalWebhookPayload } from './payments.js';
import { prodamusSignature } from './prodamus.js';
import { requireRubRate } from './price-rates.js';

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('RUB checkout and USDT ledger with HTTP payment providers', () => {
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

  const buy = async (paymentProvider: 'prodamus' | 'nowpayments', topUpKeyId?: string) => {
    const order = await createOrder({ userId, userEmail: 'currencies@example.test', productId, paymentProvider, ...(topUpKeyId && { topUpKeyId }) });
    orderIds.push(String(order.id));
    return order;
  };
  const forms = new Map<string, URLSearchParams>();
  let paymentId = 10000;
  const findPayment = (order: Record<string, unknown>) => {
    const fields = forms.get(String(order.id))!;
    return { order_id: String(++paymentId), order_num: fields.get('order_id')!, sum: fields.get('products[0][price]')!,
      currency: 'rub', domain: 'test-shop.payform.ru', payment_status: 'success', demo_mode: fields.get('demo_mode') ?? '0' };
  };
  const deliverRub = (payment: Record<string, string>, options: { signature?: string; form?: boolean } = {}) => {
    eventIds.push(payment.order_id + ':success');
    const sign = options.signature ?? prodamusSignature(payment, config.PRODAMUS_SECRET_KEY);
    return app.inject({ method: 'POST', url: '/api/webhooks/prodamus',
      headers: { sign, 'content-type': options.form ? 'application/x-www-form-urlencoded' : 'application/json' },
      payload: options.form ? new URLSearchParams(payment).toString() : payment });
  };

  beforeAll(async () => {
    provider = Fastify();
    provider.get('/price', async (_request, reply) => quoteAvailable
      ? { tether: { rub: rubRate, last_updated_at: Math.floor(Date.now() / 1000) } } : reply.code(503).send({}));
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
      if (url.origin === config.PRODAMUS_FORM_URL && init?.body instanceof URLSearchParams) {
        forms.set(init.body.get('order_id')!, init.body);
        return Promise.resolve(new Response('https://payform.ru/abc123/'));
      }
      if (['nowpayments.invalid', 'rates.invalid'].includes(url.hostname)) return originalFetch(`${base}${url.pathname}`, init);
      if (url.origin === base) return originalFetch(input, init);
      throw new Error(`Unexpected outbound request to ${url.hostname}`);
    });
    config.paymentMethods.push('prodamus', 'nowpayments');
    const suffix = randomUUID();
    const [pool] = await sql<{ id: string }[]>`INSERT INTO upstream_pools (name, slug, base_url, credential_capacity)
      VALUES ('Currency test', ${`currency-${suffix}`}, ${base}, 5) RETURNING id`;
    poolId = pool!.id;
    await sql`INSERT INTO upstream_credentials (pool_id, label, encrypted_key, key_hint, key_fingerprint, available_models, catalog_valid_until, status)
      VALUES (${poolId}, 'Currency test', ${encryptSecret(suffix)}, 'synthetic', ${upstreamKeyFingerprint(suffix)}, ARRAY['currency-model'], now() + interval '1 day', 'ACTIVE')`;
    const [product] = await sql<{ id: string }[]>`INSERT INTO products (pool_id, name, slug, wholesale_credits, currency, duration_days, concurrency_limit)
      VALUES (${poolId}, 'Currency key', ${`currency-${suffix}`}, 10, 'USDT', NULL, 2) RETURNING id`;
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

  it('locks 2000 RUB for 20 USDT and credits once after expiry and a rate change, only on a signed Prodamus notification', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { productId, paymentProvider: 'prodamus' } });
    expect(response.statusCode).toBe(201);
    expect(response.body).not.toContain(config.PRODAMUS_SECRET_KEY);
    const order = response.json().order;
    orderIds.push(order.id);
    expect(order).toMatchObject({ amount: '2000.00000000', currency: 'RUB', creditAmount: '20.00000000', usdtRubRate: '100.00000000' });
    expect(order.checkoutUrl).toBe('https://payform.ru/abc123/');
    const fields = forms.get(String(order.id))!;
    expect(fields.get('payment_method')).toBe('SBP');
    expect(fields.get('products[0][price]')).toBe('2000.00');
    const payment = findPayment(order);
    expect((await deliverRub(payment, { signature: '0'.repeat(64) })).statusCode).toBe(400);
    expect(await sql`SELECT id FROM api_keys WHERE user_id = ${userId}`).toHaveLength(0);
    rubRate = 150;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    expect((await requireRubRate()).usdtToRub).toBe('150.00000000');
    await sql`UPDATE orders SET status = 'EXPIRED', reserved_until = now() - interval '1 minute' WHERE id = ${String(order.id)}`;
    // Decimal formatting may differ from the checkout price.
    payment.sum = '2000.000000';
    const responses = await Promise.all([deliverRub(payment), deliverRub(payment, { form: true })]);
    expect(responses.map(response => response.statusCode)).toEqual([200, 200]);
    expect(responses.map(response => response.body)).toEqual(['success', 'success']);
    expect(responses[0]!.headers['content-type']).toContain('text/plain');
    expect(await sql`SELECT id FROM payment_events WHERE provider = 'prodamus' AND event_id = ${`${payment.order_id}:success`}`).toHaveLength(1);
    const keys = await sql<{ id: string; creditsTotal: string; currency: string }[]>`
      SELECT id, credits_total::text, currency FROM api_keys WHERE user_id = ${userId}`;
    expect(keys).toMatchObject([{ creditsTotal: '20.00000000', currency: 'USDT' }]);
    keyId = keys[0]!.id;
  });

  it('charges USDT, not RUB, for usage of a key bought in rubles', async () => {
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
    const order = await buy('prodamus', keyId);
    expect(order).toMatchObject({ amount: '3000.00000000', creditAmount: '20.00000000' });
    const payment = findPayment(order);
    expect((await deliverRub({ ...payment, sum: '2999.99' })).statusCode).toBe(400);
    expect((await deliverRub({ ...payment, order_id: '10001' })).statusCode).toBe(400);
    expect((await deliverRub({ ...payment, order_num: randomUUID() })).statusCode).toBe(400);
    expect((await deliverRub({ ...payment, currency: 'usd' })).statusCode).toBe(400);
    expect((await deliverRub({ ...payment, payment_status: 'pending' })).statusCode).toBe(200);
    expect((await deliverRub({ ...payment, payment_status: 'failed' })).statusCode).toBe(200);
    expect(await sql`SELECT status, external_id FROM orders WHERE id = ${String(order.id)}`).toEqual([{ status: 'PENDING', externalId: null }]);
    expect((await deliverRub({ ...payment, demo_mode: '1' })).statusCode).toBe(400);
    await sql`UPDATE orders SET metadata = metadata || '{"paymentForm":"another-shop"}'::jsonb WHERE id = ${String(order.id)}`;
    expect((await deliverRub(payment)).statusCode).toBe(400);
    await sql`UPDATE orders SET metadata = metadata || ${sql.json({ paymentForm: config.PRODAMUS_FORM_URL })} WHERE id = ${String(order.id)}`;
    expect((await deliverRub(payment)).statusCode).toBe(200);
    expect((await deliverRub(payment)).body).toBe('success');
    expect((await deliverRub({ ...payment, order_id: '22222' })).statusCode).toBe(400);
    // Validation still applies to an already processed invoice.
    expect((await deliverRub({ ...payment, sum: '0.01' })).statusCode).toBe(400);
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

  it('binds the provider ID on late confirmation after a checkout failure exactly once', async () => {
    const order = await buy('prodamus', keyId);
    const payment = findPayment(order);
    await sql`UPDATE orders SET status = 'FAILED', checkout_url = NULL WHERE id = ${String(order.id)}`;
    expect((await deliverRub(payment, { signature: 'f'.repeat(64) })).statusCode).toBe(400);
    expect((await deliverRub({ ...payment, sum: '0.01' })).statusCode).toBe(400);
    expect(await sql`SELECT status, external_id FROM orders WHERE id = ${String(order.id)}`)
      .toEqual([{ status: 'FAILED', externalId: null }]);
    const results = await Promise.all([deliverRub(payment), deliverRub(payment)]);
    expect(results.map(response => response.body)).toEqual(['success', 'success']);
    expect(await sql`SELECT status, external_id, metadata->>'testPayment' AS test FROM orders WHERE id = ${String(order.id)}`)
      .toEqual([{ status: 'FULFILLED', externalId: payment.order_id, test: 'false' }]);
    expect(await sql`SELECT id, credits_total::text FROM api_keys WHERE user_id = ${userId}`)
      .toEqual([{ id: keyId, creditsTotal: '80.00000000' }]);
  });

  it('acknowledges a verified late confirmation without reopening a refunded order', async () => {
    const order = await buy('prodamus', keyId);
    await sql`UPDATE orders SET status = 'REFUNDED' WHERE id = ${String(order.id)}`;
    const payment = findPayment(order);
    expect((await deliverRub(payment)).body).toBe('success');
    expect(await sql`SELECT status FROM orders WHERE id = ${String(order.id)}`).toEqual([{ status: 'REFUNDED' }]);
    expect(await sql`SELECT credits_total::text FROM api_keys WHERE id = ${keyId}`).toEqual([{ creditsTotal: '80.00000000' }]);
  });

  it('hides unconfigured SBP from payable methods and rejects checkout without reserving inventory', async () => {
    const password = config.PRODAMUS_SECRET_KEY;
    const before = await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`;
    Object.assign(config, { PRODAMUS_SECRET_KEY: '' });
    try {
      expect((await app.inject('/api/products')).json().paymentMethods).not.toContain('prodamus');
      expect((await app.inject('/api/config')).json().paymentMethods).not.toContain('prodamus');
      await expect(buy('prodamus')).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_DISABLED' });
      expect(await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`).toEqual(before);
    } finally { Object.assign(config, { PRODAMUS_SECRET_KEY: password }); }
  });

  it('does not allow test Prodamus money to top up a live key', async () => {
    Object.assign(config, { PRODAMUS_TEST_MODE: true });
    try { await expect(buy('prodamus', keyId)).rejects.toMatchObject({ code: 'TOP_UP_PAYMENT_METHOD_MISMATCH' }); }
    finally { Object.assign(config, { PRODAMUS_TEST_MODE: false }); }
  });

  it('locks a RUB mock invoice and tops up its test key in USDT exactly once through the authenticated endpoints', () => withMockOnly(async () => {
    rubRate = 100;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    const created = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { productId, paymentProvider: 'mock', paymentCurrency: 'RUB' } });
    expect(created.statusCode).toBe(201);
    const order = created.json().order;
    orderIds.push(order.id);
    expect(order).toMatchObject({ amount: '2000.00000000', currency: 'RUB', creditAmount: '20.00000000',
      usdtRubRate: '100.00000000', metadata: { mode: 'mock' } });
    expect(Number.isFinite(Date.parse(order.exchangeRateAt))).toBe(true);

    rubRate = 160;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    expect((await requireRubRate()).usdtToRub).toBe('160.00000000');
    const complete = (id: string) => app.inject({ method: 'POST', url: `/api/payments/mock/${id}/complete`, headers: sessionHeaders });
    const completions = await Promise.all([complete(order.id), complete(order.id)]);
    expect(completions.map(response => response.statusCode)).toEqual([200, 200]);
    const [mockKey] = await sql<{ id: string; creditsTotal: string; creditsUsed: string; currency: string }[]>`
      SELECT id, credits_total::text, credits_used::text, currency FROM api_keys WHERE order_id = ${order.id}`;
    expect(mockKey).toMatchObject({ creditsTotal: '20.00000000', creditsUsed: '0.00000000', currency: 'USDT' });
    expect(await sql`SELECT amount::text, credit_amount::text, usdt_rub_rate::text, status FROM orders WHERE id = ${order.id}`)
      .toEqual([{ amount: '2000.00000000', creditAmount: '20.00000000', usdtRubRate: '100.00000000', status: 'FULFILLED' }]);

    const topUpResponse = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { productId, paymentProvider: 'mock', paymentCurrency: 'RUB', topUpKeyId: mockKey!.id } });
    expect(topUpResponse.statusCode).toBe(201);
    const topUp = topUpResponse.json().order;
    orderIds.push(topUp.id);
    expect(topUp).toMatchObject({ currency: 'RUB', amount: '3200.00000000', creditAmount: '20.00000000',
      usdtRubRate: '160.00000000', topUpKeyId: mockKey!.id });
    const topUpCompletions = await Promise.all([complete(topUp.id), complete(topUp.id)]);
    expect(topUpCompletions.map(response => response.statusCode)).toEqual([200, 200]);
    expect(await sql`SELECT id, credits_total::text, credits_used::text, currency FROM api_keys WHERE order_id IN (${order.id}, ${topUp.id})`)
      .toEqual([{ id: mockKey!.id, creditsTotal: '40.00000000', creditsUsed: '0.00000000', currency: 'USDT' }]);
  }));

  it('preserves default USDT mock checkout when paymentCurrency is omitted', () => withMockOnly(async () => {
    const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { productId, paymentProvider: 'mock' } });
    expect(response.statusCode).toBe(201);
    const order = response.json().order;
    orderIds.push(order.id);
    expect(order).toMatchObject({ currency: 'USDT', amount: '20.00000000', creditAmount: '20.00000000',
      usdtRubRate: null, exchangeRateAt: null, metadata: { mode: 'mock' } });
  }));

  it('rejects payment currencies incompatible with real providers before creating an order or calling checkout', async () => {
    const before = await sql`SELECT id, status, upstream_credential_id FROM orders WHERE user_id = ${userId} ORDER BY id`;
    const beforeCryptoCreations = cryptoCheckoutRequests;
    for (const [paymentProvider, paymentCurrency] of [['prodamus', 'USDT'], ['nowpayments', 'RUB']]) {
      const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
        payload: { productId, paymentProvider, paymentCurrency } });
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
      await expect(buy('prodamus', keyId)).rejects.toMatchObject({ code: 'EXCHANGE_RATE_UNAVAILABLE' });
      const mock = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
        payload: { productId, paymentProvider: 'mock', paymentCurrency: 'RUB' } });
      expect(mock.statusCode).toBe(503);
      expect(mock.json().error.code).toBe('EXCHANGE_RATE_UNAVAILABLE');
      expect(await sql`SELECT id FROM orders WHERE user_id = ${userId}`).toHaveLength(orderIds.length);
    } finally { clock.mockRestore(); }
  });

  it('creates and tops up a clearly marked Prodamus test key without allowing real funds to top it up', async () => {
    const savedRate = config.USDT_RUB_RATE;
    Object.assign(config, { PRODAMUS_TEST_MODE: true, USDT_RUB_RATE: '100' });
    try {
      const order = await buy('prodamus');
      expect((order.metadata as Record<string, unknown>).testPayment).toBe(true);
      expect(forms.get(String(order.id))!.get('demo_mode')).toBe('1');
      const payment = findPayment(order);
      expect((await deliverRub(payment)).statusCode).toBe(200);
      const [testKey] = await sql<{ id: string }[]>`SELECT id FROM api_keys WHERE order_id = ${String(order.id)}`;
      const catalog = (await app.inject('/api/products')).json();
      expect(catalog.testPaymentMethods).toContain('prodamus');
      const keys = (await app.inject({ url: '/api/keys', headers: sessionHeaders })).json().keys;
      expect(keys.find((key: { id: string }) => key.id === testKey!.id).testKey).toBe(true);
      const topUp = await buy('prodamus', testKey!.id);
      const topUpPayment = findPayment(topUp);
      const confirmations = await Promise.all([deliverRub(topUpPayment), deliverRub(topUpPayment)]);
      expect(confirmations.map(response => response.statusCode)).toEqual([200, 200]);
      expect(await sql`SELECT credits_total::text FROM api_keys WHERE id = ${testKey!.id}`).toEqual([{ creditsTotal: '40.00000000' }]);
      await expect(buy('nowpayments', testKey!.id)).rejects.toMatchObject({ code: 'TOP_UP_PAYMENT_METHOD_MISMATCH' });
    } finally { Object.assign(config, { PRODAMUS_TEST_MODE: false, USDT_RUB_RATE: savedRate }); }
  });

  it('shows the RUB equivalent but rejects RUB checkout before reserving stock when rubles are disabled', async () => {
    const original = [...config.paymentCurrencies];
    const originalRate = config.USDT_RUB_RATE;
    Object.assign(config, { USDT_RUB_RATE: '90' });
    config.paymentCurrencies.splice(0, config.paymentCurrencies.length, 'USDT');
    const before = await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`;
    try {
      expect((await app.inject('/api/config')).json().paymentCurrencies).toEqual(['USDT']);
      expect((await app.inject('/api/products')).json().paymentCurrencies).toEqual(['USDT']);
      expect((await app.inject('/api/price-rates')).json().rates).toMatchObject({ usdtToRub: '90.00000000', source: 'configured' });
      const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
        payload: { productId, paymentProvider: 'mock', paymentCurrency: 'RUB' } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('PAYMENT_CURRENCY_DISABLED');
      expect(await sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY id`).toEqual(before);
    } finally { config.paymentCurrencies.splice(0, config.paymentCurrencies.length, ...original); Object.assign(config, { USDT_RUB_RATE: originalRate }); }
  });

  it('accepts a legacy paid invoice but rejects new Robokassa checkout', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/orders', headers: sessionHeaders,
      payload: { productId, paymentProvider: 'robokassa', paymentCurrency: 'RUB' } });
    expect(response.statusCode).toBe(400);
    const [legacy] = await sql`
      INSERT INTO orders (user_id, product_id, pool_id, payment_provider, currency, amount, credit_amount,
        usdt_rub_rate, exchange_rate_at, price_markup, wholesale_credits, reserved_until, grant_label,
        grant_concurrency_limit, external_id, metadata)
      VALUES (${userId}, ${productId}, ${poolId}, 'robokassa', 'RUB', 2000, 20, 100, now(),
        2, 10, now(), 'Legacy purchase', 2, nextval('robokassa_invoice_id_seq')::text,
        ${sql.json({ merchantLogin: config.ROBOKASSA_MERCHANT_LOGIN, testPayment: false })})
      RETURNING id, external_id`;
    const fields = { OutSum: '2000.00', InvId: legacy!.externalId, Shp_order: legacy!.id, Shp_test: '0' };
    const signature = createHash('sha256').update([fields.OutSum, fields.InvId, config.ROBOKASSA_PASSWORD_2,
      'Shp_order=' + fields.Shp_order, 'Shp_test=0'].join(':')).digest('hex');
    eventIds.push(fields.InvId + ':succeeded');
    const result = await app.inject({ method: 'POST', url: '/api/webhooks/robokassa',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ ...fields, SignatureValue: signature }).toString() });
    expect(result.body).toBe('OK' + fields.InvId);
    expect(await sql`SELECT status FROM orders WHERE id = ${legacy!.id}`).toEqual([{ status: 'FULFILLED' }]);
  });

  it('blocks keys originally paid with the Prodamus test shop in production', async () => {
    const [key] = await sql<{ encryptedKey: string }[]>`SELECT encrypted_key FROM api_keys WHERE id = ${keyId}`;
    const mode = config.NODE_ENV;
    await sql`UPDATE orders SET metadata = metadata || '{"testPayment":true}'::jsonb WHERE id = (SELECT order_id FROM api_keys WHERE id = ${keyId})`;
    Object.assign(config, { NODE_ENV: 'production' });
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/responses',
        headers: { authorization: `Bearer ${decryptSecret(key!.encryptedKey)}` }, payload: { model: 'currency-model', input: 'test' } });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('TEST_KEY_DISABLED');
      await expect(createOrder({ userId, userEmail: 'test@example.test', productId,
        paymentProvider: 'nowpayments', topUpKeyId: keyId })).rejects.toMatchObject({ code: 'KEY_TOP_UP_UNAVAILABLE' });
    } finally { Object.assign(config, { NODE_ENV: mode }); }
  });
});
