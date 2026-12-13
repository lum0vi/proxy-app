import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { parseRobokassaFields, verifyRobokassaResult } from './robokassa.js';
const settings = { ROBOKASSA_PASSWORD_2: config.ROBOKASSA_PASSWORD_2, ROBOKASSA_HASH_ALGORITHM: config.ROBOKASSA_HASH_ALGORITHM };
afterEach(() => Object.assign(config, settings));
const orderId = '1063ab07-71a8-4597-9321-c11b60062fef';
const result = { InvId: '12345', OutSum: '100.500000', Shp_order: orderId, Shp_test: '0' };
function signed(fields: Record<string, string> = result, password = 'synthetic-callback-password') {
  // ResultURL contract: exact incoming OutSum, invoice, Password #2, sorted Shp_*.
  const signature = createHash(config.ROBOKASSA_HASH_ALGORITHM).update([
    fields.OutSum, fields.InvId, password,
    ...Object.keys(fields).filter(key => key.startsWith('Shp_')).sort().map(key => `${key}=${fields[key]}`),
  ].join(':')).digest('hex').toUpperCase();
  return { ...fields, SignatureValue: signature };
}

describe('Legacy Robokassa confirmations', () => {
  it.each(['sha256', 'sha384', 'sha512', 'md5'])('accepts a signed form with uppercase %s signature and six decimal places', algorithm => {
    Object.assign(config, { ROBOKASSA_HASH_ALGORITHM: algorithm });
    const confirmation = verifyRobokassaResult(Buffer.from(new URLSearchParams(signed()).toString()));
    expect(confirmation).toMatchObject({ externalId: '12345', orderId, currency: 'rub', testPayment: false });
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
  });

  it('rejects duplicate parameters, arrays, oversized fields and absent order binding', () => {
    expect(() => parseRobokassaFields('InvId=1&InvId=2')).toThrow('Invalid Robokassa');
    expect(() => parseRobokassaFields({ InvId: ['1', '2'] })).toThrow('Invalid Robokassa');
    expect(() => parseRobokassaFields({ InvId: '1'.repeat(2049) })).toThrow('Invalid Robokassa');
    const fields = signed(); delete (fields as Record<string, string>).Shp_order;
    expect(() => verifyRobokassaResult(fields)).toThrow('Invalid Robokassa');
  });

  it('rejects late test payments', () => {
    expect(() => verifyRobokassaResult(signed({ ...result, Shp_test: '1' }))).toThrow('Invalid Robokassa');
  });
});
