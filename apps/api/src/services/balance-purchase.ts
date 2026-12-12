import { z } from 'zod';
import { Decimal } from 'decimal.js';
import { config } from '../config.js';

export const balanceRubSchema = z.string().regex(/^\d{1,7}(?:\.\d{1,2})?$/).refine(value => {
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) return false;
  const amount = new Decimal(value);
  return amount.gte(config.BALANCE_MIN_RUB) && amount.lte(config.BALANCE_MAX_RUB);
}, 'The balance must be within the configured RUB purchase limits');

export function balancePurchaseOptions() {
  return { currency: 'RUB' as const, min: config.BALANCE_MIN_RUB.toFixed(2), max: config.BALANCE_MAX_RUB.toFixed(2),
    default: config.BALANCE_DEFAULT_RUB.toFixed(2), step: '0.01' };
}
