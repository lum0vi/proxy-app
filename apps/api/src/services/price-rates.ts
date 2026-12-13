import { Decimal } from 'decimal.js';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';

export interface PriceRates {
  usdToRub: string;
  checkedAt: string;
  source: 'cbr' | 'configured';
}

// The Bank of Russia publishes daily rates per nominal unit, with decimal commas.
export function parseUsdRub(xml: string, now = Date.now()): string {
  const date = /<ValCurs\b[^>]*Date="(\d{2})\.(\d{2})\.(\d{4})"/.exec(xml);
  const published = date && Date.UTC(Number(date[3]), Number(date[2]) - 1, Number(date[1]));
  // Allow the next business day's publication and extended holiday closures.
  if (!published || published > now + 4 * 86400000 || now - published > 14 * 86400000) throw new Error('Invalid rate date');
  const entry = xml.match(/<Valute\b[^>]*>[\s\S]*?<\/Valute>/g)?.find(row => /<CharCode>USD<\/CharCode>/.test(row)) ?? '';
  const nominal = Number(/<Nominal>(\d+)<\/Nominal>/.exec(entry)?.[1]);
  const value = new Decimal(/<Value>(\d+(?:,\d+)?)<\/Value>/.exec(entry)?.[1]?.replace(',', '.') ?? '0');
  if (!(nominal > 0) || !value.gt(0)) throw new Error('Invalid USD rate');
  return value.div(nominal).toFixed(8);
}
let cached: PriceRates | null = null;
let inFlight: Promise<PriceRates | null> | undefined;
let retryAt = 0;
const fresh = (rates: PriceRates | null, ageMs: number) => {
  const age = rates ? Date.now() - Date.parse(rates.checkedAt) : NaN;
  return age >= -60_000 && age <= ageMs ? rates : null;
};

export async function getPriceRates(): Promise<PriceRates | null> {
  if (config.USD_RUB_RATE) return { usdToRub: new Decimal(config.USD_RUB_RATE).toFixed(8), checkedAt: new Date().toISOString(), source: 'configured' };
  if (fresh(cached, 5 * 60_000)) return cached;
  if (inFlight) return inFlight;
  if (Date.now() < retryAt) return fresh(cached, 60 * 60_000);
  retryAt = Date.now() + 60_000;
  inFlight = (async () => {
    try {
      const response = await fetch(config.USD_RATES_URL, {
        headers: { accept: 'application/xml' },
        redirect: 'error', signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) throw new Error('Rate unavailable');
      cached = { usdToRub: parseUsdRub(await response.text()), checkedAt: new Date(Date.now()).toISOString(), source: 'cbr' };
    } catch { /* A display rate may be cached, but checkout requires a fresh quote. */ }
    return fresh(cached, 60 * 60_000);
  })().finally(() => { inFlight = undefined; });
  return inFlight;
}

export async function requireRubRate(): Promise<PriceRates> {
  const rates = fresh(await getPriceRates(), 15 * 60_000);
  if (!rates) throw new AppError(503, 'EXCHANGE_RATE_UNAVAILABLE', 'RUB checkout is temporarily unavailable. Retry later');
  return rates;
}
