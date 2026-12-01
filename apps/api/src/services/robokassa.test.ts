import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { createRobokassaCheckout, parseRobokassaFields, verifyRobokassaResult } from './robokassa.js';
import { availablePaymentMethods } from './payment-options.js';

const settings = { ROBOKASSA_TEST_MODE: config.ROBOKASSA_TEST_MODE, ROBOKASSA_RECEIPTS_ENABLED: config.ROBOKASSA_RECEIPTS_ENABLED,
  ROBOKASSA_PASSWORD_2: config.ROBOKASSA_PASSWORD_2, ROBOKASSA_HASH_ALGORITHM: config.ROBOKASSA_HASH_ALGORITHM, NODE_ENV: config.NODE_ENV };
afterEach(() => Object.assign(config, settings));
const order = { id: '1063ab07-71a8-4597-9321-c11b60062fef', invoiceId: '12345', amount: '100.50', currency: 'RUB',
  productName: 'Ключ API', userEmail: 'synthetic@example.test', reservedUntil: new Date('2030-01-01') };
const result = { InvId: '12345', OutSum: '100.500000', Shp_order: order.id, Shp_test: '0' };
function signed(fields: Record<string, string> = result, password = 'synthetic-callback-password') {
  // ResultURL contract: exact incoming OutSum, invoice, Password #2, sorted Shp_*.
  const signature = createHash(config.ROBOKASSA_HASH_ALGORITHM).update([
    fields.OutSum, fields.InvId, password,
    ...Object.keys(fields).filter(key => key.startsWith('Shp_')).sort().map(key => `${key}=${fields[key]}`),
  ].join(':')).digest('hex').toUpperCase();
  return { ...fields, SignatureValue: signature };
}

describe('Robokassa SBP payment contract', () => {
  it('signs the fixed RUB amount, persisted invoice, encoded return URLs and sorted custom fields using password #1', () => {
    Object.assign(config, { ROBOKASSA_RECEIPTS_ENABLED: false });
    const checkout = createRobokassaCheckout(order);
    const url = new URL(checkout.checkoutUrl);
    const fields = url.searchParams;
    const success = `http%3A%2F%2Flocalhost%3A8080%2Fdashboard%2Forders%2F${order.id}`;
    const fail = `${success}%3Fpayment%3Dcancelled`;
    const expected = createHash('sha256').update(`test-shop:100.50:12345:${success}:GET:${fail}:GET:synthetic-checkout-password:Shp_order=${order.id}:Shp_test=0`).digest('hex');
    expect(fields.get('SignatureValue')).toBe(expected);
    expect(fields.get('SuccessUrl2')).toBe(success);
    expect(url.href).toContain('SuccessUrl2=http%253A');
    expect(fields.get('PaymentMethods')).toBe('SBP');
    expect(fields.get('IncCurrLabel')).toBe('SBP');
    expect(fields.get('Receipt')).toBeNull();
    expect(fields.get('IsTest')).toBeNull();
    expect(checkout.externalId).toBe('12345');
    expect(url.href).not.toContain('synthetic-checkout-password');
    expect(url.href).not.toContain('synthetic-callback-password');
  });

  it('includes URL-encoded receipt before return URLs in the signature and labels test invoices', () => {
    Object.assign(config, { ROBOKASSA_TEST_MODE: true, ROBOKASSA_RECEIPTS_ENABLED: true });
    const checkout = createRobokassaCheckout(order);
    const fields = new URL(checkout.checkoutUrl).searchParams;
    const receipt = fields.get('Receipt')!;
    expect(JSON.parse(decodeURIComponent(receipt))).toMatchObject({ items: [{ name: 'Ключ API', quantity: 1, sum: 100.5, tax: 'none' }] });
    expect(receipt.startsWith('%7B')).toBe(true);
    const expected = createHash('sha256').update(`test-shop:100.50:12345:${receipt}:${fields.get('SuccessUrl2')}:GET:${fields.get('FailUrl2')}:GET:synthetic-checkout-password:Shp_order=${order.id}:Shp_test=1`).digest('hex');
    expect(fields.get('SignatureValue')).toBe(expected);
    expect(fields.get('IsTest')).toBe('1');
    expect(checkout.metadata).toMatchObject({ testPayment: true, paymentMethod: 'SBP' });
  });

  it.each(['sha256', 'sha384', 'sha512', 'md5'])('accepts a signed form with uppercase %s signature and six decimal places', algorithm => {
    Object.assign(config, { ROBOKASSA_HASH_ALGORITHM: algorithm });
    const confirmation = verifyRobokassaResult(Buffer.from(new URLSearchParams(signed()).toString()));
    expect(confirmation).toMatchObject({ externalId: '12345', orderId: order.id, currency: 'rub', testPayment: false });
    expect(confirmation.amount.toFixed(2)).toBe('100.50');
  });

  it('rejects a browser success signature made with password #1 and tampered signed values', () => {
    expect(() => verifyRobokassaResult(signed(result, 'synthetic-checkout-password'))).toThrow('Invalid Robokassa');
    for (const change of [{ OutSum: '100.50' }, { InvId: '12346' }, { Shp_test: '1' }, { Shp_extra: 'injected' }]) {
      expect(() => verifyRobokassaResult({ ...signed(), ...change })).toThrow('Invalid Robokassa');
    }
  });

  it.each(['0', '-1', '1e3', 'no-number', '9223372036854775808', '000123'])('rejects malformed or oversized invoice %s without crashing', InvId => {
    expect(() => verifyRobokassaResult(signed({ ...result, InvId }))).toThrow('Invalid Robokassa');
    expect(() => createRobokassaCheckout({ ...order, invoiceId: InvId })).toThrow('invoice must be recorded');
  });

  it('rejects duplicate parameters, arrays, oversized fields and absent order binding', () => {
    expect(() => parseRobokassaFields('InvId=1&InvId=2')).toThrow('Invalid Robokassa');
    expect(() => parseRobokassaFields({ InvId: ['1', '2'] })).toThrow('Invalid Robokassa');
    expect(() => parseRobokassaFields({ InvId: '1'.repeat(2049) })).toThrow('Invalid Robokassa');
    const fields = signed(); delete (fields as Record<string, string>).Shp_order;
    expect(() => verifyRobokassaResult(fields)).toThrow('Invalid Robokassa');
  });

  it('allows test confirmation only on a test-enabled non-production deployment', () => {
    const fields = signed({ ...result, Shp_test: '1' });
    expect(() => verifyRobokassaResult(fields)).toThrow('Invalid Robokassa');
    Object.assign(config, { ROBOKASSA_TEST_MODE: true });
    expect(verifyRobokassaResult(fields).testPayment).toBe(true);
    Object.assign(config, { NODE_ENV: 'production' });
    expect(() => verifyRobokassaResult(fields)).toThrow('Invalid Robokassa');
  });

  it('does not expose an incomplete payment method or create an unsigned checkout', () => {
    Object.assign(config, { ROBOKASSA_PASSWORD_2: '' });
    expect(availablePaymentMethods()).not.toContain('robokassa');
    expect(() => createRobokassaCheckout(order)).toThrow('not configured');
    expect(() => verifyRobokassaResult(signed())).toThrow('not configured');
  });

  it.each(['0', '-1', '0.001', 'NaN', 'Infinity'])('rejects invalid RUB amount %s', amount => {
    expect(() => createRobokassaCheckout({ ...order, amount })).toThrow('Invalid RUB amount');
  });
});
