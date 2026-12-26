import { z } from 'zod';
import { Decimal } from 'decimal.js';
import { config } from '../config.js';

export const balanceUsdSchema = z.string().refine(value => {
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) return false;
  const amount = new Decimal(value);
  return amount.gte(config.BALANCE_MIN_USD) && amount.lte(config.BALANCE_MAX_USD);
}, 'The balance must be within the configured USD purchase limits');

export function balancePurchaseOptions() {
  return { currency: 'USD' as const, min: config.BALANCE_MIN_USD.toFixed(2), max: config.BALANCE_MAX_USD.toFixed(2),
    default: config.BALANCE_DEFAULT_USD.toFixed(2), step: '0.01' };
}
