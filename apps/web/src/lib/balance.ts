import type { BalanceLimits } from './store';

export function selectedUsd(value: string | null, limits: BalanceLimits) {
  return value && /^\d{1,7}(?:\.\d{1,2})?$/.test(value) && Number(value) >= Number(limits.min) && Number(value) <= Number(limits.max)
    ? Number(value).toFixed(2) : limits.default;
}

// The API publishes eight decimal places. Round the invoice once, to kopecks.
export function rubPrice(usd: string, rate: string) {
  const [whole, fraction = ''] = rate.split('.');
  const fixedRate = BigInt(whole + fraction.padEnd(8, '0'));
  const cents = BigInt(Math.round(Number(usd) * 100));
  return Number((cents * fixedRate + 50_000_000n) / 100_000_000n) / 100;
}
