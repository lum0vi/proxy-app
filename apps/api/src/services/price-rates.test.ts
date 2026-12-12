import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { parseUsdRub } from './price-rates.js';
import { visibleOrder } from './payment-options.js';

describe('USD billing', () => {
  const cryptoEnabled = config.CRYPTO_PAYMENTS_ENABLED;
  afterEach(() => { Object.assign(config, { CRYPTO_PAYMENTS_ENABLED: cryptoEnabled }); });
  const now = Date.UTC(2026, 11, 10);
  const xml = '<ValCurs Date="10.12.2026"><Valute><CharCode>EUR</CharCode><Value>99</Value></Valute>'
    + '<Valute><CharCode>USD</CharCode><Nominal>10</Nominal><Value>871,2345</Value></Valute></ValCurs>';

  it('selects only USD and accounts for nominal units and decimal commas', () => {
    expect(parseUsdRub(xml, now)).toBe('87.12345000');
  });

  it('rejects stale, missing and non-positive rates', () => {
    expect(() => parseUsdRub(xml, now + 30 * 86400000)).toThrow();
    expect(() => parseUsdRub(xml.replace('USD', 'GBP'), now)).toThrow();
    expect(() => parseUsdRub(xml.replace('871,2345', '0'), now)).toThrow();
  });

  it.each(['ton', 'nowpayments'])('hides archived %s instructions while keeping key history', paymentProvider => {
    Object.assign(config, { CRYPTO_PAYMENTS_ENABLED: false });
    const order = { paymentProvider, apiKeyId: 'key', amount: '20', currency: 'USDT', creditAmount: '20',
      metadata: { payAddress: 'old address' }, checkoutUrl: 'old link', externalId: 'old reference' };
    expect(visibleOrder(order)).toEqual({ paymentProvider: 'archived', apiKeyId: 'key', amount: null,
      currency: null, creditAmount: '20', metadata: {}, checkoutUrl: null, externalId: null });
    expect(order.currency).toBe('USDT');
  });
});
