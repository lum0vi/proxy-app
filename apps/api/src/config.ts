import { z } from 'zod';
import { tonAddress } from './lib/ton.js';
import { browserOrigins } from './lib/browser-origins.js';
import { loadEnvironment } from './lib/environment.js';

loadEnvironment();

const envBoolean = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .transform((value) => typeof value === 'boolean' ? value : value === 'true');
const booleanString = (defaultValue = false) => envBoolean.default(defaultValue);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().min(1).default('Ksapi'),
  PUBLIC_APP_URL: z.string().url().default('http://localhost:8080'),
  ADDITIONAL_BROWSER_ORIGINS: z.string().default(''),
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.string().default('info'),
  TRUST_PROXY: z.union([z.boolean(), z.string()]).default(false).transform((value) => {
    if (value === true || value === 'true') return (_address: string, hop: number) => hop === 0;
    if (value === false || value === 'false') return false;
    return value;
  }),
  DATABASE_URL: z.string().min(1),
  ADMIN_EMAIL: z.string().email().default('admin@example.com'),
  ADMIN_PASSWORD: z.string().min(12).default('ChangeThisAdminPassword123!'),
  SESSION_SECRET: z.string().min(32),
  KEY_ENCRYPTION_SECRET: z.string().regex(/^[a-fA-F0-9]{64}$/),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  API_KEY_PREFIX: z.string().min(3).max(24).default('pk_live_'),
  PRICE_MARKUP: z.string().regex(/^\d+(?:\.\d+)?$/).default('2.5'),
  USD_RATES_URL: z.string().url().default('https://www.cbr.ru/scripts/XML_daily.asp'),
  USD_RUB_RATE: z.string().regex(/^(?:\d+(?:\.\d{1,8})?)?$/).default(''),
  PRICE_RATES_URL: z.string().url().default('https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=usd,rub&include_last_updated_at=true'),
  PRICE_RATES_API_KEY: z.string().default(''),
  USDT_RUB_RATE: z.string().regex(/^(?:\d+(?:\.\d{1,8})?)?$/).default(''),
  BILLING_USDT_PER_USD: z.string().regex(/^\d+(?:\.\d{1,8})?$/).default('1'),
  BILLING_RUB_PER_USD: z.string().regex(/^\d+(?:\.\d{1,8})?$/).default('100'),
  BALANCE_MIGRATION_USD_RUB_RATE: z.string().regex(/^(?:\d+(?:\.\d{1,8})?)?$/).default(''),
  // Compatibility with the previously documented setting, before the USD migration was merged.
  BALANCE_MIGRATION_USDT_RUB_RATE: z.string().regex(/^(?:\d+(?:\.\d{1,8})?)?$/).default(''),
  BALANCE_MIN_RUB: z.coerce.number().min(1).max(1_000_000).multipleOf(0.01).default(100),
  BALANCE_MAX_RUB: z.coerce.number().min(1).max(1_000_000).multipleOf(0.01).default(100_000),
  BALANCE_DEFAULT_RUB: z.coerce.number().min(1).max(1_000_000).multipleOf(0.01).default(1000),
  CUSTOM_BALANCE_PRODUCT_ID: z.union([z.literal(''), z.string().uuid()]).default(''),
  USERS_PER_UPSTREAM_KEY: z.coerce.number().int().positive().default(2),
  UPSTREAM_KEY_SLOT_LIMIT: z.preprocess(value => value === '' ? undefined : value,
    z.coerce.number().int().min(0).max(1000).optional()),
  // Accept the old setting during upgrades; customer accounting is now always RUB.
  DEFAULT_CURRENCY: z.enum(['RUB', 'USD', 'USDT']).default('RUB').transform(() => 'RUB' as const),
  DEFAULT_UPSTREAM_NAME: z.string().default('Codex Everywhere'),
  DEFAULT_UPSTREAM_SLUG: z.string().regex(/^[a-z0-9-]+$/).default('codex-everywhere'),
  UPSTREAM_BASE_URL: z.string().url().default('https://codex-everywhere.com'),
  CE_AUTO_PROVISION_KEYS: booleanString(),
  CE_BALANCE_MONITOR_ENABLED: booleanString(),
  CE_KEY_SYNC_ENABLED: booleanString(),
  CE_KEY_SYNC_INTERVAL_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(300_000),
  PROVIDER_BALANCE_LOW_USD: z.string().regex(/^\d+(?:\.\d{1,8})?$/).default('20'),
  PROVIDER_BALANCE_CHECK_INTERVAL_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(300_000),
  PROVIDER_BALANCE_ALERT_REPEAT_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  CE_PROVISION_GROUPS: z.string().default(''),
  CE_PROVISION_FREE_SLOTS: z.coerce.number().int().min(1).max(100).default(2),
  UPSTREAM_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(900_000),
  UPSTREAM_HEALTH_INTERVAL_MS: z.coerce.number().int().positive().default(300_000),
  VIDEO_GENERATION_ENABLED: booleanString(false),
  VIDEO_JOB_TIMEOUT_MS: z.coerce.number().int().min(60_000).max(604_800_000).default(86_400_000),
  PROXY_ASSUMED_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1).max(1_000_000).default(128_000),
  PROXY_UNCONFIRMED_COOLDOWN_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  PROXY_CONCURRENCY_WAIT_MS: z.coerce.number().int().min(0).max(60_000).default(10_000),
  PROXY_MAX_ACTIVE_REQUESTS: z.coerce.number().int().positive().default(200),
  PROXY_ACTIVE_BODY_BYTES: z.coerce.number().int().positive().default(256 * 1024 * 1024),
  PROXY_MAX_QUEUED_REQUESTS: z.coerce.number().int().nonnegative().default(128),
  PROXY_QUEUED_BODY_BYTES: z.coerce.number().int().nonnegative().default(32 * 1024 * 1024),
  PROXY_MAX_BODY_BYTES: z.coerce.number().int().min(1).max(32 * 1024 * 1024).default(32 * 1024 * 1024),
  PROXY_REQUESTS_PER_SECOND: z.coerce.number().int().positive().default(100),
  PROXY_BODY_BYTES_PER_SECOND: z.coerce.number().int().positive().default(25 * 1024 * 1024),
  PROXY_BODY_TIMEOUT_MS: z.coerce.number().int().min(1).max(60_000).default(60_000),
  PROXY_DATABASE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),
  FORCE_STREAM_USAGE: booleanString(true),
  AFFINITY_TTL_HOURS: z.coerce.number().int().positive().default(24),
  PROXY_ALLOWED_PATHS: z.string().default('/v1/models,/v1/responses,/v1/responses/compact,/v1/chat/completions,/v1/images/generations,/v1/images/edits,/v1/videos,/v1/messages,/v1/messages/count_tokens,/v1beta/models,/v1beta/generateContent,/v1beta/streamGenerateContent,/v1beta/countTokens'),
  CRYPTO_PAYMENTS_ENABLED: booleanString(),
  PAYMENT_METHODS: z.string().default('prodamus'),
  PAYMENT_CURRENCIES: z.string().default('RUB'),
  SALES_ENABLED: envBoolean.optional(),
  ALLOW_MOCK_PAYMENTS: booleanString(),
  STRIPE_SECRET_KEY: z.string().default(''),
  STRIPE_WEBHOOK_SECRET: z.string().default(''),
  NOWPAYMENTS_API_KEY: z.string().default(''),
  NOWPAYMENTS_IPN_SECRET: z.string().default(''),
  NOWPAYMENTS_PAY_CURRENCY: z.literal('usdtton').default('usdtton'),
  NOWPAYMENTS_API_URL: z.string().url().default('https://api.nowpayments.io/v1'),
  TON_RECEIVER_ADDRESS: z.string().trim().default('').refine(value => {
    try { return !value || Boolean(tonAddress(value)); } catch { return false; }
  }, 'Use a valid mainnet TON wallet address'),
  TONCENTER_API_KEY: z.string().default(''),
  TONCENTER_API_URL: z.string().url().default('https://toncenter.com/api/v3'),
  TON_AUTO_APPROVE: booleanString(true),
  TON_INVOICE_TTL_MINUTES: z.coerce.number().int().min(10).max(1440).default(15),
  PRODAMUS_PAYMENT_URL: z.string().trim().default(''),
  PRODAMUS_FORM_URL: z.string().trim().default(''),
  PRODAMUS_SECRET_KEY: z.string().trim().default(''),
  PRODAMUS_SYS: z.string().trim().max(128).default(''),
  PRODAMUS_TEST_MODE: booleanString(),
  ROBOKASSA_MERCHANT_LOGIN: z.string().trim().max(100).default(''),
  ROBOKASSA_PASSWORD_1: z.string().default(''),
  ROBOKASSA_PASSWORD_2: z.string().default(''),
  ROBOKASSA_HASH_ALGORITHM: z.enum(['sha256', 'sha384', 'sha512', 'md5']).default('sha256'),
  ROBOKASSA_TEST_MODE: booleanString(),
  ROBOKASSA_RECEIPTS_ENABLED: booleanString(),
  ROBOKASSA_RECEIPT_TAX: z.enum(['none', 'vat0', 'vat5', 'vat7', 'vat10', 'vat20', 'vat22']).default('none'),
  ROBOKASSA_RECEIPT_SNO: z.enum(['osn', 'usn_income', 'usn_income_outcome', 'esn', 'patent']).optional(),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: booleanString(),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  SMTP_FROM: z.string().default('Ksapi <noreply@example.com>'),
  ADMIN_ALERT_EMAIL: z.string().email().default('admin@example.com'),
  KEY_EXPIRY_NOTICE_DAYS: z.string().default('7,3,1'),
  KEY_BALANCE_NOTICE_PERCENT: z.string().default('20,10,5'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${z.prettifyError(parsed.error)}`);
}

// Both names have shipped in setup guides. Never silently choose between two shops.
const { PRODAMUS_FORM_URL, PRODAMUS_PAYMENT_URL } = parsed.data;
if (PRODAMUS_FORM_URL && PRODAMUS_PAYMENT_URL && new URL(PRODAMUS_FORM_URL).href !== new URL(PRODAMUS_PAYMENT_URL).href) {
  throw new Error('PRODAMUS_FORM_URL and PRODAMUS_PAYMENT_URL must refer to the same merchant page');
}
parsed.data.PRODAMUS_PAYMENT_URL ||= PRODAMUS_FORM_URL;

const paymentMethods = [...new Set(parsed.data.PAYMENT_METHODS.split(',')
  .map((value) => value.trim().toLowerCase()).map(value => value === 'robokassa' ? 'prodamus' : value)
  .filter(method => method && (parsed.data.CRYPTO_PAYMENTS_ENABLED || !['ton', 'nowpayments'].includes(method))))];
const allowedPaymentCurrencies = [...new Set(parsed.data.PAYMENT_CURRENCIES.split(',').map(value => value.trim().toUpperCase()).filter(Boolean))];
if (!allowedPaymentCurrencies.length || allowedPaymentCurrencies.some(value => !['USD', 'USDT', 'RUB'].includes(value))) {
  throw new Error('PAYMENT_CURRENCIES contains an unsupported currency');
}
const paymentCurrencies = allowedPaymentCurrencies.filter(currency => currency !== 'USD' && paymentMethods.some(method => method === 'mock'
  || (currency === 'RUB' ? ['prodamus', 'robokassa'].includes(method) : ['nowpayments', 'ton'].includes(method))));

if (parsed.data.USD_RUB_RATE && !/[1-9]/.test(parsed.data.USD_RUB_RATE)) throw new Error('USD_RUB_RATE must be positive');
if (!/[1-9]/.test(parsed.data.PRICE_MARKUP)) throw new Error('PRICE_MARKUP must be positive');
if (!/[1-9]/.test(parsed.data.BILLING_USDT_PER_USD)) throw new Error('BILLING_USDT_PER_USD must be positive');
if (!/[1-9]/.test(parsed.data.BILLING_RUB_PER_USD)) throw new Error('BILLING_RUB_PER_USD must be positive');
if (parsed.data.BALANCE_MIN_RUB > parsed.data.BALANCE_DEFAULT_RUB || parsed.data.BALANCE_DEFAULT_RUB > parsed.data.BALANCE_MAX_RUB) {
  throw new Error('BALANCE_MIN_RUB <= BALANCE_DEFAULT_RUB <= BALANCE_MAX_RUB is required');
}
if (parsed.data.PRODAMUS_PAYMENT_URL) {
  const url = new URL(parsed.data.PRODAMUS_PAYMENT_URL);
  const localTest = parsed.data.NODE_ENV === 'test' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if ((!localTest && (url.protocol !== 'https:' || url.port || !/^[a-z0-9][a-z0-9-]*\.payform\.ru$/.test(url.hostname)))
    || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) {
    throw new Error('PRODAMUS_PAYMENT_URL must be the HTTPS merchant page at https://shop.payform.ru/');
  }
}
if (parsed.data.USDT_RUB_RATE && !/[1-9]/.test(parsed.data.USDT_RUB_RATE)) throw new Error('USDT_RUB_RATE must be positive');

for (const method of paymentMethods) {
  if (!['prodamus', 'robokassa', 'nowpayments', 'ton', 'mock'].includes(method)) {
    throw new Error(`Unsupported payment method: ${method}`);
  }
}

if (parsed.data.NODE_ENV === 'production' && paymentMethods.includes('mock')) {
  throw new Error('Mock payments cannot be enabled in production');
}

if (parsed.data.NODE_ENV === 'production') {
  const env = parsed.data;
  if (new URL(env.PUBLIC_APP_URL).protocol !== 'https:') throw new Error('PUBLIC_APP_URL must use HTTPS in production');
  if (new URL(env.UPSTREAM_BASE_URL).protocol !== 'https:') throw new Error('UPSTREAM_BASE_URL must use HTTPS in production');
  if (env.SALES_ENABLED && paymentMethods.length === 0) throw new Error('Enable a real payment method before enabling production sales');
  if (env.SALES_ENABLED && paymentCurrencies.length === 0) throw new Error('No enabled payment method supports PAYMENT_CURRENCIES');
  if (env.ALLOW_MOCK_PAYMENTS) throw new Error('ALLOW_MOCK_PAYMENTS must be false in production');
  if (env.PRODAMUS_TEST_MODE) throw new Error('PRODAMUS_TEST_MODE must be false in production');
  if (env.SALES_ENABLED && paymentCurrencies.length === 1 && paymentCurrencies[0] === 'RUB'
    && !hasProdamusCredentials(env)) throw new Error('Configure Prodamus before enabling RUB-only sales');
  if (paymentMethods.includes('prodamus') && new URL(env.PRODAMUS_PAYMENT_URL || 'https://unconfigured.invalid').hostname === 'demo.payform.ru') {
    throw new Error('Use your own Prodamus merchant page in production');
  }
  if (new URL(env.DATABASE_URL).password === 'change-me-in-production') throw new Error('Replace the default PostgreSQL password before starting in production');
  if (['local-development-session-secret-32-chars', 'replace-with-at-least-32-random-characters'].includes(env.SESSION_SECRET)
    || env.KEY_ENCRYPTION_SECRET.toLowerCase() === '0123456789abcdef'.repeat(4)
    || env.ADMIN_PASSWORD === 'ChangeThisAdminPassword123!') {
    throw new Error('Replace development secrets before starting in production');
  }
  if (paymentMethods.includes('nowpayments') && (!env.NOWPAYMENTS_API_KEY || !env.NOWPAYMENTS_IPN_SECRET)) {
    throw new Error('NOWPayments is enabled but its API key or IPN secret is missing');
  }
  if (env.NOWPAYMENTS_API_URL !== 'https://api.nowpayments.io/v1') throw new Error('Use the official NOWPayments API in production');
  if (paymentMethods.includes('ton') && (!env.TON_RECEIVER_ADDRESS || !env.TONCENTER_API_KEY)) {
    throw new Error('Configure TON_RECEIVER_ADDRESS and TONCENTER_API_KEY before enabling direct TON payments');
  }
  if (env.TONCENTER_API_URL !== 'https://toncenter.com/api/v3') throw new Error('Use the mainnet TON Center API in production');
  if (env.ROBOKASSA_MERCHANT_LOGIN
    && env.ROBOKASSA_PASSWORD_1 && env.ROBOKASSA_PASSWORD_2 && env.ROBOKASSA_TEST_MODE) {
    throw new Error('ROBOKASSA_TEST_MODE must be false in production; use a separate staging environment');
  }
}

export function hasProdamusCredentials(env: Pick<z.infer<typeof envSchema>, 'PRODAMUS_PAYMENT_URL' | 'PRODAMUS_SECRET_KEY'>) {
  return Boolean(env.PRODAMUS_PAYMENT_URL && env.PRODAMUS_SECRET_KEY);
}

export const config = {
  ...parsed.data,
  browserOrigins: browserOrigins(parsed.data.PUBLIC_APP_URL, parsed.data.ADDITIONAL_BROWSER_ORIGINS, parsed.data.NODE_ENV === 'production'),
  ceBalanceMonitorEnabled: parsed.data.CE_AUTO_PROVISION_KEYS || parsed.data.CE_BALANCE_MONITOR_ENABLED,
  ceKeySyncEnabled: parsed.data.CE_AUTO_PROVISION_KEYS || parsed.data.CE_KEY_SYNC_ENABLED,
  paymentMethods,
  paymentCurrencies,
  testUpstreamsEnabled: parsed.data.NODE_ENV !== 'production' && parsed.data.ALLOW_MOCK_PAYMENTS
    && paymentMethods.length === 1 && paymentMethods[0] === 'mock',
  salesEnabled: parsed.data.SALES_ENABLED ?? parsed.data.NODE_ENV !== 'production',
  expiryNoticeDays: parsed.data.KEY_EXPIRY_NOTICE_DAYS.split(',').map(Number).filter(Number.isFinite),
  balanceNoticePercent: parsed.data.KEY_BALANCE_NOTICE_PERCENT.split(',').map(Number).filter(Number.isFinite),
  proxyAllowedPaths: parsed.data.PROXY_ALLOWED_PATHS.split(',').map((value) => value.trim()).filter(Boolean),
} as const;

export type AppConfig = typeof config;
