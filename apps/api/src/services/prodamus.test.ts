import { describe, expect, it, vi, afterEach } from 'vitest';
import { config } from '../config.js';
import { parseProdamusForm, prodamusSignature, verifyProdamusNotification } from './prodamus.js';

// Published one-time webhook structure, with synthetic merchant/order details.
// https://help.prodamus.ru/payform/tekhnicheskaya-dokumentaciya/webhook-ob-oplate
const payload = { date: '2026-05-15T00:00:00+03:00', order_id: '1', order_num: '11111111-1111-4111-8111-111111111111',
  domain: 'ksapi-test.payform.ru', sum: '1234.56', currency: 'rub',
  products: [{ name: 'Доступ / API', price: '1234.56', quantity: '1', sum: '1234.56' }], payment_status: 'success', _param_ksapi_test: '0' };
// Independently calculated from Hmac.php's canonical JSON, using Python hmac.
const signature = '3750968bbd08d69d20394e7a0bc0a7d68ccc6c3ec1cabf4eb671d01be2024da8';
afterEach(() => { vi.restoreAllMocks(); Object.assign(config, { NODE_ENV: 'test', PRODAMUS_TEST_MODE: false }); });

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
