import type { Locale } from './preferences';

export type Protocol = 'OPENAI' | 'OPENAI_CHAT' | 'ANTHROPIC' | 'GEMINI' | 'IMAGES' | 'VIDEOS';

export interface ModelOption {
  model: string;
  protocol: Protocol;
  mediaOptions?: Record<string, (string | number | boolean)[]>;
}

export interface ModelRate extends ModelOption {
  available: boolean;
  inputPerMillion: string;
  cachedInputPerMillion: string;
  outputPerMillion: string;
  perRequest: string;
  perSecond: string;
  mediaOptions: Record<string, (string | number | boolean)[]>;
  longContextThreshold: number | null;
  longContextMultiplier: string;
  peakMultiplier: string;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  usageAllowance: string;
  retailPrice: string;
  currency: string;
  durationDays: number | null;
  concurrencyLimit: number;
  inventory: number;
  models: ModelRate[];
  unpricedModels: ModelOption[];
}

// Keep dormant payment screens out of the public build. Re-enable together with CRYPTO_PAYMENTS_ENABLED on the API.
export const cryptoPayments = false;
export type PaymentMethod = 'prodamus' | 'nowpayments' | 'ton' | 'mock';
export type PaymentCurrency = 'RUB' | 'USD' | 'USDT';

export interface BalanceLimits { min: string; max: string; default: string; step: string; currency: 'USD' }

export interface StoreCatalog {
  balancePurchase: BalanceLimits;
  purchaseProductId: string | null;
  videoGenerationEnabled?: boolean;
  products: Product[];
  paymentMethods: PaymentMethod[];
  testPaymentMethods?: PaymentMethod[];
  paymentCurrencies: PaymentCurrency[];
  currency: 'USD';
}

export interface PriceRates {
  usdToRub: string;
  checkedAt: string;
  source: 'cbr' | 'configured';
}

export interface CustomerKeySummary {
  id: string;
  label: string;
  keyHint: string;
  status: string;
  creditsTotal: string;
  creditsUsed: string;
  reservedCredits: string;
  currency: 'USD';
  concurrencyLimit: number;
  expiresAt: string | null;
  testKey: boolean;
  trialKey?: boolean;
  topUpProductIds: string[];
  lastUsedAt: string | null;
  createdAt: string;
}

export interface CustomerKey extends CustomerKeySummary {
  models: string[];
  modelOptions: ModelOption[];
}

export function money(value: string | number, locale: Locale, currency = 'USD', maximumFractionDigits = 2) {
  if (currency === 'USD') return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits }).format(Number(value))} USD`;
  return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits }).format(Number(value));
}

export function paymentMethodLabel(method: string, locale: Locale) {
  if (method === 'admin_grant') return locale === 'ru' ? 'Бесплатный пробный ключ' : 'Free trial key';
  if (method === 'prodamus' || method === 'robokassa') return locale === 'ru' ? 'СБП' : 'SBP';
  if (method === 'archived') return locale === 'ru' ? 'Архивный заказ' : 'Archived order';
  if (cryptoPayments && ['nowpayments', 'ton'].includes(method)) return 'USDT · TON';
  return method;
}

export function concurrentRequestSummary(limit: number, locale: Locale) {
  if (locale === 'en') return `Up to ${limit} model ${limit === 1 ? 'request' : 'requests'} at once per key`;
  const requests = new Intl.PluralRules(locale).select(limit) === 'one' ? 'запроса' : 'запросов';
  return `До ${limit} ${requests} одновременно с одним ключом`;
}
