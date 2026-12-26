import { describe, expect, it, vi, afterEach } from 'vitest';
import { config } from '../config.js';
import { createProdamusCheckout, parseProdamusForm, prodamusSignature, verifyProdamusNotification } from './prodamus.js';

// Published one-time webhook structure, with synthetic merchant/order details.
// https://help.prodamus.ru/payform/tekhnicheskaya-dokumentaciya/webhook-ob-oplate
const payload = { date: '2026-05-15T00:00:00+03:00', order_id: '1', order_num: '11111111-1111-4111-8111-111111111111',
  domain: 'ksapi-test.payform.ru', sum: '1234.56', currency: 'rub',
  products: [{ name: 'Доступ / API', price: '1234.56', quantity: '1', sum: '1234.56' }], payment_status: 'success', _param_ksapi_test: '0' };
// Independently calculated from Hmac.php's canonical JSON, using Python hmac.
const signature = '3750968bbd08d69d20394e7a0bc0a7d68ccc6c3ec1cabf4eb671d01be2024da8';
const settings = { NODE_ENV: config.NODE_ENV, PRODAMUS_TEST_MODE: config.PRODAMUS_TEST_MODE,
  PRODAMUS_SECRET_KEY: config.PRODAMUS_SECRET_KEY, PRODAMUS_SYS: config.PRODAMUS_SYS };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); Object.assign(config, settings); });

describe('Prodamus SBP checkout', () => {
  const order = { id: payload.order_num, amount: '100.50000000', currency: 'RUB', productName: 'Ключ / API',
    userEmail: 'synthetic@example.test', reservedUntil: new Date('2030-01-01T22:43:09Z') };
  it.each(['', 'ksapi-test'])('signs the expiring invoice with SYS=%j', async sys => {
    Object.assign(config, { PRODAMUS_SYS: sys });
    const fetch = vi.fn().mockResolvedValue(new Response('https://payform.ru/test123/\n'));
    vi.stubGlobal('fetch', fetch);
    const checkout = await createProdamusCheckout(order);
    expect(checkout.checkoutUrl).toBe('https://payform.ru/test123/');
    const body = fetch.mock.calls[0]![1].body as URLSearchParams;
    const fields = { do: 'link', order_id: order.id, customer_email: order.userEmail,
      callbackType: 'json', currency: 'rub', payment_method: 'SBP', available_payment_methods: 'SBP',
      installments_disabled: '1', payments_limit: '1', link_expired: '02.01.2030 01:43', _param_ksapi_test: '0',
      ...(sys ? { sys, urlNotification: 'http://localhost:8080/api/webhooks/prodamus' } : {}),
      urlSuccess: 'http://localhost:8080/dashboard/orders/' + order.id,
      urlReturn: 'http://localhost:8080/dashboard/orders/' + order.id + '?payment=cancelled',
      products: [{ name: order.productName, quantity: '1', price: '100.50', type: 'service',
        sku: order.id, paymentMethod: '3', paymentObject: '4' }] };
    expect(parseProdamusForm(body.toString())).toEqual({ ...fields, signature: prodamusSignature(fields, config.PRODAMUS_SECRET_KEY) });
    expect(body.toString()).not.toContain(config.PRODAMUS_SECRET_KEY);
  });
  it('accepts a Prodamus short link for a live checkout with dashboard notifications', async () => {
    Object.assign(config, { PRODAMUS_SYS: '', PRODAMUS_TEST_MODE: false });
    const url = 'https://tiny.payform.ru/abc123';
    const fetch = vi.fn().mockResolvedValue(new Response(url));
    vi.stubGlobal('fetch', fetch);
    const checkout = await createProdamusCheckout(order);
    expect(checkout.checkoutUrl).toBe(url);
    expect(checkout.metadata?.testPayment).toBe(false);
    const fields = fetch.mock.calls[0]![1].body as URLSearchParams;
    expect(fields.get('_param_ksapi_test')).toBe('0');
    for (const key of ['demo_mode', 'sys', 'urlNotification']) expect(fields.has(key)).toBe(false);
  });
  it.each(['error', 'http://payform.ru/x', 'https://payform.ru.evil.invalid/x', 'https://user@payform.ru/x',
    'https://tiny.payform.ru.evil.invalid/x', 'https://tiny.payform.ru:8443/x', 'http://tiny.payform.ru/x',
    'https://another.payform.ru/x', 'https://payform.ru/'])('rejects an invalid checkout link %s', async link => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(link)));
    await expect(createProdamusCheckout(order)).rejects.toMatchObject({ statusCode: 502 });
  });
  it('does not send invalid amounts or incomplete credentials to the shop', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const amount of ['0', '-1', '0.001', 'NaN', 'Infinity']) {
      await expect(createProdamusCheckout({ ...order, amount })).rejects.toMatchObject({ statusCode: 400 });
    }
    Object.assign(config, { PRODAMUS_SECRET_KEY: '' });
    await expect(createProdamusCheckout(order)).rejects.toThrow('not configured');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Prodamus signatures and delivery formats', () => {
  it('matches the independent UTF-8 / nested-array signature vector', () => {
    expect(prodamusSignature(payload, config.PRODAMUS_SECRET_KEY)).toBe(signature);
    expect(verifyProdamusNotification(payload, signature).confirmation).toMatchObject({ orderId: payload.order_num, currency: 'rub', testPayment: false });
    expect(verifyProdamusNotification({ ...payload, products: [{ sum: '1234.56', quantity: 1, price: '1234.56', name: 'Доступ / API' }] }, signature).confirmation?.amount.toFixed(2)).toBe('1234.56');
  });
  it('parses the standard PHP bracket form before verifying Sign', () => {
    const form = new URLSearchParams(Object.entries(payload).filter(([key]) => key !== 'products') as [string, string][]);
    for (const [key, value] of Object.entries(payload.products[0]!)) form.set(`products[0][${key}]`, value);
    expect(parseProdamusForm(form.toString())).toEqual(payload);
    expect(verifyProdamusNotification(Buffer.from(form.toString()), signature).confirmation?.orderId).toBe(payload.order_num);
  });
  it('uses only signed submit fields, ignoring attacker-controlled JSON envelope values', () => {
    expect(verifyProdamusNotification({ order_num: 'another-order', sum: '999999', submit: payload }, signature).confirmation?.amount.toFixed(2)).toBe('1234.56');
  });
  it('distinguishes the signed Prodamus UUIDv7 from the merchant order UUID in a RUB notification', () => {
    const data = { ...payload, order_id: '019a2fc7-b619-7ad7-9f6b-b01cc7432f68', sum: '82.79',
      products: [{ name: 'Доступ к API · 1.00 USD', price: '82.79', quantity: '1', sum: '82.79' }], callbackType: 'json' };
    const sign = prodamusSignature(data, config.PRODAMUS_SECRET_KEY);
    const event = verifyProdamusNotification(data, sign);
    expect(event.confirmation).toMatchObject({ orderId: payload.order_num, externalId: payload.order_num,
      providerPaymentId: data.order_id, testPayment: false, currency: 'rub' });
    expect(event.confirmation?.amount.toFixed(2)).toBe('82.79');
    expect(() => verifyProdamusNotification({ ...data, order_id: data.order_id.toUpperCase() }, sign)).toThrow();
  });
  it.each(['', '0', 'unrelated', '019a2fc7-b619-7ad7-9f6b-b01cc7432f6', '123:success'])('rejects invalid payment reference %j', order_id => {
    const data = { ...payload, order_id };
    expect(() => verifyProdamusNotification(data, prodamusSignature(data, config.PRODAMUS_SECRET_KEY))).toThrow();
  });
  it('accepts a live dashboard delivery without custom fields and normalizes a formatted receipt after verification', () => {
    Object.assign(config, { NODE_ENV: 'production', PRODAMUS_SYS: '', PRODAMUS_TEST_MODE: false });
    const { _param_ksapi_test, ...fields } = payload;
    for (const order_id of ['12-34567-89012', 123456789012]) {
      const signed = { ...fields, order_id };
      const sign = prodamusSignature(signed, config.PRODAMUS_SECRET_KEY);
      const body = Buffer.from(JSON.stringify({ submit: signed, sum: '1', _param_ksapi_test: '1' }));
      expect(verifyProdamusNotification(body, sign).confirmation).toMatchObject({
        orderId: payload.order_num, testPayment: false, providerPaymentId: '123456789012',
      });
      expect(() => verifyProdamusNotification({ ...signed, sum: '1' }, sign)).toThrow();
    }
  });
  it('does not infer live mode for demo notifications or accept an invalid marker', () => {
    const { _param_ksapi_test, ...fields } = payload;
    for (const change of [{ demo_mode: '1' }, { _param_ksapi_test: '' }, { _param_ksapi_test: null }, { _param_ksapi_test: '1' }]) {
      const signed = { ...fields, ...change };
      expect(() => verifyProdamusNotification(signed, prodamusSignature(signed, config.PRODAMUS_SECRET_KEY))).toThrow();
    }
    Object.assign(config, { PRODAMUS_TEST_MODE: true });
    for (const key of [config.PRODAMUS_SECRET_KEY, config.PRODAMUS_SECRET_KEY + 'demo']) {
      expect(() => verifyProdamusNotification(fields, prodamusSignature(fields, key))).toThrow();
    }
  });
  it.each(['products[0][name]=a&products[0][name]=b', '__proto__[admin]=true', 'products=one&products[0][name]=two', 'products[][]=a'])('rejects ambiguous/unsafe form: %s', form => {
    expect(() => parseProdamusForm(form)).toThrow();
  });
  it('rejects missing/wrong signature and modified fields', () => {
    for (const sign of [undefined, '', '00'.repeat(32)]) expect(() => verifyProdamusNotification(payload, sign)).toThrow();
    expect(() => verifyProdamusNotification({ ...payload, sum: '1234.57' }, signature)).toThrow();
  });
  it.each([{ currency: 'usd' }, { domain: 'other.payform.ru' }, { order_num: '1' }, { demo_mode: '1' }, { subscription: { id: '1' } }, { _param_ksapi_test: '1' }])('rejects signed incompatible payment %j', change => {
    const data = { ...payload, ...change };
    expect(() => verifyProdamusNotification(data, prodamusSignature(data, config.PRODAMUS_SECRET_KEY))).toThrow();
  });
  it('does not treat a signed cancellation as a successful payment', () => {
    const data = { ...payload, payment_status: 'order_canceled' };
    expect(verifyProdamusNotification(data, prodamusSignature(data, config.PRODAMUS_SECRET_KEY)).confirmation).toBeNull();
  });
  it('accepts demo suffix only for a test-marked order with staging mode enabled', () => {
    const data = { ...payload, _param_ksapi_test: '1', demo_mode: '1' };
    const sign = prodamusSignature(data, config.PRODAMUS_SECRET_KEY + 'demo');
    expect(() => verifyProdamusNotification(data, sign)).toThrow();
    Object.assign(config, { PRODAMUS_TEST_MODE: true });
    expect(verifyProdamusNotification(data, sign).confirmation?.testPayment).toBe(true);
    expect(() => verifyProdamusNotification(payload, prodamusSignature(payload, config.PRODAMUS_SECRET_KEY + 'demo'))).toThrow();
    Object.assign(config, { NODE_ENV: 'production' });
    expect(() => verifyProdamusNotification(data, sign)).toThrow();
  });
});
