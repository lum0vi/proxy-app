import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../config.js';
import { createProdamusCheckout, prodamusSignature, verifyProdamusResult } from './prodamus.js';

const settings = { PRODAMUS_TEST_MODE: config.PRODAMUS_TEST_MODE, PRODAMUS_SECRET_KEY: config.PRODAMUS_SECRET_KEY,
  PRODAMUS_SYS: config.PRODAMUS_SYS };
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(config, settings);
});
const order = { id: '1063ab07-71a8-4597-9321-c11b60062fef', amount: '100.50000000', currency: 'RUB',
  productName: 'Ключ / API', userEmail: 'synthetic@example.test', reservedUntil: new Date('2030-01-01T22:43:09Z') };
const result = { order_id: '12345', order_num: order.id, payment_status: 'success', currency: 'rub', sum: '100.50' };
const sign = (payload: unknown) => prodamusSignature(payload, config.PRODAMUS_SECRET_KEY);

describe('Prodamus SBP checkout', () => {
  it('sorts nested fields, escapes slashes and stringifies numbers before signing', () => {
    const canonical = '{"products":[{"name":"Ключ \\/ API","quantity":"1"}],"url":"https:\\/\\/shop.test\\/"}';
    expect(sign({ url: 'https://shop.test/', products: [{ quantity: 1, name: order.productName }] }))
      .toBe(createHmac('sha256', 'synthetic-prodamus-key').update(canonical).digest('hex'));
  });

  it.each(['', 'test-shop'])('signs the RUB invoice with the correct notification settings for SYS=%j', async sys => {
    Object.assign(config, { PRODAMUS_SYS: sys });
    const fetch = vi.fn().mockResolvedValue(new Response('https://payform.ru/test123/\n'));
    vi.stubGlobal('fetch', fetch);
    const checkout = await createProdamusCheckout(order);
    expect(checkout).toEqual({ externalId: null, checkoutUrl: 'https://payform.ru/test123/', metadata: { paymentMethod: 'SBP' } });
    expect(fetch).toHaveBeenCalledWith('https://test-shop.payform.ru/', expect.objectContaining({ method: 'POST', redirect: 'error' }));
    const body = fetch.mock.calls[0]![1].body as URLSearchParams;
    const fields = { do: 'link', order_id: order.id, customer_email: order.userEmail,
      callbackType: 'json', currency: 'rub', payment_method: 'SBP', available_payment_methods: 'SBP',
      installments_disabled: '1', payments_limit: '1', link_expired: '02.01.2030 01:43',
      ...(sys ? { sys, urlNotification: 'http://localhost:8080/api/webhooks/prodamus' } : {}),
      urlSuccess: 'http://localhost:8080/dashboard/orders/' + order.id,
      urlReturn: 'http://localhost:8080/dashboard/orders/' + order.id + '?payment=cancelled' };
    const product = { name: order.productName, quantity: '1', price: '100.50', type: 'service' };
    expect(Object.fromEntries(body)).toEqual({ ...fields, 'products[0][name]': product.name,
      'products[0][quantity]': '1', 'products[0][price]': '100.50', 'products[0][type]': 'service',
      signature: sign({ ...fields, products: [product] }) });
    expect(body.toString()).not.toContain(config.PRODAMUS_SECRET_KEY);
  });

  it.each(['error', 'http://payform.ru/x', 'https://payform.ru.evil.invalid/x', 'https://user@payform.ru/x'])
  ('rejects malformed or untrusted provider response %s', async link => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(link)));
    await expect(createProdamusCheckout(order)).rejects.toMatchObject({ statusCode: expect.any(Number) });
  });

  it('does not send invalid amounts or incomplete credentials to the shop', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const amount of ['0', '-1', '0.001', 'NaN', 'Infinity']) {
      await expect(createProdamusCheckout({ ...order, amount })).rejects.toThrow('Invalid RUB amount');
    }
    Object.assign(config, { PRODAMUS_SECRET_KEY: '' });
    await expect(createProdamusCheckout(order)).rejects.toThrow('not configured');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not expose provider errors or partial links to buyers', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private failure details', { status: 500 })));
    await expect(createProdamusCheckout(order)).rejects.toMatchObject({
      statusCode: 503, message: 'Prodamus could not create a payment link',
    });
  });
});

describe('Prodamus notifications', () => {
  it('checks the complete nested payload for both JSON and form delivery', () => {
    const payload = { ...result, products: [{ name: order.productName, price: '100.50' }] };
    const form = new URLSearchParams({ ...result, 'products[0][name]': order.productName, 'products[0][price]': '100.50' });
    for (const input of [payload, Buffer.from(form.toString())]) {
      const confirmed = verifyProdamusResult(input, sign(payload).toUpperCase());
      expect(confirmed).toMatchObject({ orderId: order.id, externalId: '12345', testPayment: false });
      expect(confirmed!.amount.toFixed(2)).toBe('100.50');
      expect(() => verifyProdamusResult(input, sign(result))).toThrow('Invalid Prodamus');
    }
    form.append('sum', '100.50');
    expect(() => verifyProdamusResult(Buffer.from(form.toString()), sign(payload))).toThrow();
  });

  it('rejects invalid signatures, malformed payments and other merchants', () => {
    for (const signature of [undefined, [], '0'.repeat(64), 'x'.repeat(64)]) {
      expect(() => verifyProdamusResult(result, signature)).toThrow('Invalid Prodamus');
    }
    for (const change of [{ domain: 'other.payform.ru' }, { sum: '1e2' }, { order_id: [] }, { currency: 'usd' },
      { order_num: 'bad' }, { demo_mode: '1' }]) {
      const input = { ...result, ...change };
      expect(() => verifyProdamusResult(input, sign(input))).toThrow('Invalid Prodamus');
    }
  });

  it('never accepts a demo signature as live', () => {
    const demo = prodamusSignature(result, config.PRODAMUS_SECRET_KEY + 'demo');
    expect(() => verifyProdamusResult(result, demo)).toThrow('Invalid Prodamus');
    Object.assign(config, { PRODAMUS_TEST_MODE: true });
    expect(verifyProdamusResult(result, demo)?.testPayment).toBe(true);
    expect(verifyProdamusResult(result, sign(result))?.testPayment).toBe(true);
  });
});
