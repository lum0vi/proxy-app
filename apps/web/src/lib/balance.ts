import type { BalanceLimits } from './store';

export function selectedUsd(value: string | null, limits: BalanceLimits) {
  return value && /^\d{1,7}(?:\.\d{1,2})?$/.test(value) && Number(value) >= Number(limits.min) && Number(value) <= Number(limits.max)
    ? Number(value).toFixed(2) : limits.default;
}

// The API publishes eight decimal places.
function scaledRate(rate: string) {
  const [whole, fraction = ''] = rate.split('.');
  return BigInt(whole + fraction.padEnd(8, '0'));
}

// Orders are denominated in whole USD cents. Round once, without float drift.
export function usdFromRub(rubles: string, rate: string) {
  const kopecks = BigInt(Math.round(Number(rubles) * 100));
  const divisor = scaledRate(rate);
  return Number((kopecks * 100_000_000n + divisor / 2n) / divisor) / 100;
}

export function rubPrice(usd: string, rate: string) {
  const fixedRate = scaledRate(rate);
  const cents = BigInt(Math.round(Number(usd) * 100));
  return Number((cents * fixedRate + 50_000_000n) / 100_000_000n) / 100;
}
