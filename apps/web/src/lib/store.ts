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

// Crypto screens remain disabled in the current public build.
export const cryptoPayments = false;
export type PaymentMethod = 'prodamus' | 'nowpayments' | 'ton' | 'mock';
export type PaymentCurrency = 'RUB' | 'USDT';

export interface StoreCatalog {
  balancePurchase: { currency: 'RUB'; min: string; max: string; default: string; step: string };
  purchaseProductId: string | null;
  videoGenerationEnabled?: boolean;
  products: Product[];
  paymentMethods: PaymentMethod[];
  testPaymentMethods?: PaymentMethod[];
  paymentCurrencies: PaymentCurrency[];
  cryptoCurrency: string | null;
  cryptoNetwork: string | null;
  currency: 'RUB';
}

export interface PriceRates {
  usdtToRub?: string;
  usdToRub: string;
  checkedAt: string;
  source: 'cbr' | 'coingecko' | 'configured';
}

export interface CustomerKeySummary {
  id: string;
  label: string;
  keyHint: string;
  status: string;
  creditsTotal: string;
  creditsUsed: string;
  reservedCredits: string;
  currency: 'RUB';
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

export function money(value: string | number, locale: Locale, currency = 'RUB', maximumFractionDigits = 2) {
  if (currency === 'USDT') return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits }).format(Number(value))} USDT`;
  return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits }).format(Number(value));
}

export function paymentMethodLabel(method: string, locale: Locale) {
  if (method === 'admin_grant') return locale === 'ru' ? 'Бесплатный пробный ключ' : 'Free trial key';
  if (method === 'archived') return locale === 'ru' ? 'Архивный заказ' : 'Archived order';
  if (method === 'robokassa') return locale === 'ru' ? 'СБП · Robokassa' : 'SBP · Robokassa';
  if (method === 'prodamus') return locale === 'ru' ? 'СБП · Prodamus' : 'SBP · Prodamus';
  if (['nowpayments', 'ton'].includes(method)) return 'USDT · TON';
  return method;
}

export function concurrentRequestSummary(limit: number, locale: Locale) {
  if (locale === 'en') return `Up to ${limit} model ${limit === 1 ? 'request' : 'requests'} at once per key`;
  const requests = new Intl.PluralRules(locale).select(limit) === 'one' ? 'запроса' : 'запросов';
  return `До ${limit} ${requests} одновременно с одним ключом`;
}
