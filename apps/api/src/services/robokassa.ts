import { createHash, timingSafeEqual } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';

// Legacy ResultURL only. No new invoices are issued through Robokassa.
const invalid = () => new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Robokassa payment confirmation');
const invoice = z.string().refine(value => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n);
const amount = z.string().max(30).regex(/^\d+(?:\.\d{1,6})?$/);
const orderId = z.string().uuid();
const hash = (parts: string[]) => createHash(config.ROBOKASSA_HASH_ALGORITHM).update(parts.join(':'), 'utf8').digest('hex');
const customParts = (fields: Record<string, string>) => Object.keys(fields).filter(key => key.startsWith('Shp_')).sort().map(key => `${key}=${fields[key]}`);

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
  if (!config.ROBOKASSA_MERCHANT_LOGIN || !config.ROBOKASSA_PASSWORD_2) throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Robokassa is not configured');
  const fields = parseRobokassaFields(input);
  if (!invoice.safeParse(fields.InvId).success || !amount.safeParse(fields.OutSum).success
    || !orderId.safeParse(fields.Shp_order).success || fields.Shp_test !== '0') throw invalid();
  const expected = hash([fields.OutSum!, fields.InvId!, config.ROBOKASSA_PASSWORD_2, ...customParts(fields)]);
  if (!new RegExp(`^[a-f0-9]{${expected.length}}$`, 'i').test(fields.SignatureValue ?? '')
    || !timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(fields.SignatureValue!, 'hex'))) throw invalid();
  return { orderId: fields.Shp_order!, externalId: fields.InvId!, amount: new Decimal(fields.OutSum!),
    currency: 'rub', testPayment: false };
}
