import { createHash, timingSafeEqual } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { robokassaConfigured } from './payment-options.js';
import type { CheckoutOrder, CheckoutResult } from './payments.js';

const checkoutEndpoint = 'https://auth.robokassa.ru/Merchant/Index.aspx';
const invalid = () => new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Robokassa payment confirmation');
const invoice = z.string().refine(value => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n);
const amount = z.string().max(30).regex(/^\d+(?:\.\d{1,6})?$/);
const orderId = z.string().uuid();
const hash = (parts: string[]) => createHash(config.ROBOKASSA_HASH_ALGORITHM).update(parts.join(':'), 'utf8').digest('hex');
// RFC 3986 encoding: receipt/return URLs are encoded BEFORE signing, and again
// by URLSearchParams when constructing the request, as required by Robokassa.
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const customParts = (fields: Record<string, string>) => Object.keys(fields).filter(key => key.startsWith('Shp_')).sort().map(key => `${key}=${fields[key]}`);

export function createRobokassaCheckout(order: CheckoutOrder): CheckoutResult {
  if (!robokassaConfigured()) throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'SBP payments are not configured');
  if (order.currency !== 'RUB') throw new AppError(400, 'INVALID_CURRENCY', 'Robokassa checkout requires RUB');
  if (!invoice.safeParse(order.invoiceId).success || !orderId.safeParse(order.id).success) {
    throw new AppError(500, 'INVOICE_NOT_RECORDED', 'The payment invoice must be recorded before checkout');
  }
  const outSum = new Decimal(order.amount);
  if (!outSum.isFinite() || outSum.lte(0) || outSum.decimalPlaces() > 2) throw new AppError(400, 'INVALID_AMOUNT', 'Invalid RUB amount');
  const fields: Record<string, string> = {
    MerchantLogin: config.ROBOKASSA_MERCHANT_LOGIN,
    OutSum: outSum.toFixed(2), InvId: order.invoiceId!,
    Description: order.productName.replace(/[^\p{L}\p{N}\s.,-]/gu, '').slice(0, 100),
    IncCurrLabel: 'SBP', PaymentMethods: 'SBP', Encoding: 'utf-8', Culture: 'ru', Email: order.userEmail,
    Shp_order: order.id, Shp_test: config.ROBOKASSA_TEST_MODE ? '1' : '0',
  };
  if (config.ROBOKASSA_TEST_MODE) fields.IsTest = '1';
  const parts = [fields.MerchantLogin!, fields.OutSum!, fields.InvId!];
  if (config.ROBOKASSA_RECEIPTS_ENABLED) {
    fields.Receipt = encode(JSON.stringify({
      ...(config.ROBOKASSA_RECEIPT_SNO && { sno: config.ROBOKASSA_RECEIPT_SNO }),
      items: [{ name: fields.Description, quantity: 1, sum: Number(fields.OutSum),
        payment_method: 'full_payment', payment_object: 'service', tax: config.ROBOKASSA_RECEIPT_TAX }],
    }));
    parts.push(fields.Receipt);
  }
  const returnUrl = `${config.PUBLIC_APP_URL.replace(/\/$/, '')}/dashboard/orders/${order.id}`;
  fields.SuccessUrl2 = encode(returnUrl);
  fields.SuccessUrl2Method = 'GET';
  fields.FailUrl2 = encode(returnUrl + '?payment=cancelled');
  fields.FailUrl2Method = 'GET';
  parts.push(fields.SuccessUrl2, 'GET', fields.FailUrl2, 'GET', config.ROBOKASSA_PASSWORD_1, ...customParts(fields));
  fields.SignatureValue = hash(parts);
  return { externalId: order.invoiceId!, checkoutUrl: `${checkoutEndpoint}?${new URLSearchParams(fields)}`,
    metadata: { testPayment: config.ROBOKASSA_TEST_MODE, paymentMethod: 'SBP' } };
}

export function parseRobokassaFields(input: unknown): Record<string, string> {
  const fields: Record<string, string> = Object.create(null);
  const pairs = Buffer.isBuffer(input) || typeof input === 'string'
    ? [...new URLSearchParams(String(input))]
    : input && typeof input === 'object' && !Array.isArray(input) ? Object.entries(input) : [];
  if (!pairs.length || pairs.length > 40) throw invalid();
  for (const [key, value] of pairs) {
    if (Object.hasOwn(fields, key) || typeof value !== 'string' || value.length > 2048 || key.length > 100) throw invalid();
    fields[key] = value;
  }
  return fields;
}

export function verifyRobokassaResult(input: unknown) {
  // Outstanding ResultURL notifications only require the merchant login and password #2.
  if (!config.ROBOKASSA_MERCHANT_LOGIN || !config.ROBOKASSA_PASSWORD_2) throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Robokassa is not configured');
  const fields = parseRobokassaFields(input);
  if (!invoice.safeParse(fields.InvId).success || !amount.safeParse(fields.OutSum).success
    || !orderId.safeParse(fields.Shp_order).success || !['0', '1'].includes(fields.Shp_test ?? '')) throw invalid();
  const expected = hash([fields.OutSum!, fields.InvId!, config.ROBOKASSA_PASSWORD_2, ...customParts(fields)]);
  if (!new RegExp(`^[a-f0-9]{${expected.length}}$`, 'i').test(fields.SignatureValue ?? '')
    || !timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(fields.SignatureValue!, 'hex'))) throw invalid();
  if (fields.Shp_test === '1' && (config.NODE_ENV === 'production' || !config.ROBOKASSA_TEST_MODE)) throw invalid();
  return { orderId: fields.Shp_order!, externalId: fields.InvId!, amount: new Decimal(fields.OutSum!),
    currency: 'rub', testPayment: fields.Shp_test === '1' };
}
