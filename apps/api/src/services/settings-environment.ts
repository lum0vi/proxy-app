import { envSchema, startupConfig } from '../config.js';
import { sql } from '../db/index.js';
import type { settingNames } from './setting-definitions.js';

// Keep server-only parameters separate from the editable database snapshot.
// Never enumerate process.env. An API container may inherit unrelated secrets.
const groups = {
  server: ['NODE_ENV', 'PUBLIC_APP_URL', 'ADDITIONAL_BROWSER_ORIGINS', 'API_HOST', 'API_PORT',
    'APP_BIND_ADDRESS', 'APP_PORT', 'TRUST_PROXY', 'LOG_LEVEL', 'DOTENV_CONFIG_PATH'],
  access: ['ADMIN_EMAIL', 'ADMIN_PASSWORD', 'SESSION_SECRET', 'KEY_ENCRYPTION_SECRET'],
  database: ['DATABASE_URL', 'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_HOST_PORT'],
  upstream: ['DEFAULT_UPSTREAM_NAME', 'DEFAULT_UPSTREAM_SLUG', 'UPSTREAM_BASE_URL', 'AFFINITY_TTL_HOURS'],
  worker: ['CE_PROVISION_EMAIL', 'CE_PROVISION_PASSWORD', 'CE_PROVISION_REFRESH_TOKEN', 'TOPAPI_USER_ID', 'TOPAPI_ACCESS_TOKEN'],
  payments: ['USD_RATES_URL', 'PAYMENT_METHODS', 'PAYMENT_CURRENCIES', 'ALLOW_MOCK_PAYMENTS',
    'PRODAMUS_FORM_URL', 'PRODAMUS_PAYMENT_URL', 'PRODAMUS_SECRET_KEY', 'PRODAMUS_SYS',
    'PRODAMUS_TEST_MODE', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
  mail: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_FROM', 'SMTP_USER', 'SMTP_PASSWORD'],
  monitoring: ['GRAFANA_ADMIN_USER', 'GRAFANA_ADMIN_PASSWORD', 'PROMETHEUS_PORT',
    'PROMETHEUS_RETENTION', 'PROMETHEUS_RETENTION_SIZE'],
  inactive: ['CRYPTO_PAYMENTS_ENABLED', 'TON_RECEIVER_ADDRESS', 'TONCENTER_API_KEY', 'TONCENTER_API_URL',
    'TON_AUTO_APPROVE', 'TON_INVOICE_TTL_MINUTES', 'NOWPAYMENTS_API_KEY', 'NOWPAYMENTS_IPN_SECRET',
    'NOWPAYMENTS_PAY_CURRENCY', 'NOWPAYMENTS_API_URL', 'ROBOKASSA_MERCHANT_LOGIN', 'ROBOKASSA_PASSWORD_2',
    'ROBOKASSA_HASH_ALGORITHM', 'ROBOKASSA_TEST_MODE'],
} as const;

type Name = (typeof groups)[keyof typeof groups][number];
// A new schema property must be assigned to one of the two catalogs.
type ServerName = Exclude<keyof typeof envSchema.shape, typeof settingNames[number]>;
export const serverNames: ReadonlySet<string> = new Set<Name>(Object.values(groups).flat());
const isSchemaName = (name: Name): name is ServerName => Object.hasOwn(envSchema.shape, name);

// Only explicitly safe fields may have a non-null value in the API response.
const visible = new Set<Name>(['NODE_ENV', 'ADDITIONAL_BROWSER_ORIGINS', 'API_HOST', 'API_PORT', 'LOG_LEVEL',
  'TRUST_PROXY', 'ADMIN_EMAIL', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_FROM',
  'DEFAULT_UPSTREAM_NAME', 'DEFAULT_UPSTREAM_SLUG', 'PAYMENT_METHODS', 'PAYMENT_CURRENCIES', 'PRODAMUS_TEST_MODE', 'PRODAMUS_SYS',
  'ALLOW_MOCK_PAYMENTS', 'AFFINITY_TTL_HOURS', 'APP_PORT', 'APP_BIND_ADDRESS', 'POSTGRES_HOST_PORT', 'POSTGRES_DB', 'GRAFANA_ADMIN_USER',
  'PROMETHEUS_PORT', 'PROMETHEUS_RETENTION', 'PROMETHEUS_RETENTION_SIZE', 'CRYPTO_PAYMENTS_ENABLED',
  'TON_AUTO_APPROVE', 'TON_INVOICE_TTL_MINUTES', 'NOWPAYMENTS_PAY_CURRENCY', 'ROBOKASSA_HASH_ALGORITHM',
  'ROBOKASSA_TEST_MODE']);
const endpoints = new Set<Name>(['PUBLIC_APP_URL', 'USD_RATES_URL', 'UPSTREAM_BASE_URL',
  'PRODAMUS_FORM_URL', 'PRODAMUS_PAYMENT_URL', 'TONCENTER_API_URL', 'NOWPAYMENTS_API_URL']);

function displayValue(name: Name, value: unknown): string | null {
  if (endpoints.has(name)) {
    // URL credentials, custom paths, query strings and fragments may contain keys.
    try {
      const url = new URL(String(value));
      if (!['http:', 'https:'].includes(url.protocol)) return null;
      const path = url.pathname === '/' ? '' : ['/v1', '/v1beta', '/api/v3', '/scripts/XML_daily.asp'].includes(url.pathname)
        ? url.pathname : '/…';
      return url.origin + path;
    } catch { return null; }
  }
  if (!visible.has(name) || (name === 'SMTP_HOST' && /[@/?#]/.test(String(value)))) return null;
  // The parsed true value of TRUST_PROXY is a Fastify predicate.
  return typeof value === 'function' ? 'true' : String(value);
}

export async function reportWorkerSettings(env: NodeJS.ProcessEnv = process.env) {
  await sql`INSERT INTO worker_settings_status (ce_email_set, ce_password_set, ce_refresh_token_set, topapi_user_id_set, topapi_access_token_set)
    VALUES (${Boolean(env.CE_PROVISION_EMAIL?.trim())}, ${Boolean(env.CE_PROVISION_PASSWORD)}, ${Boolean(env.CE_PROVISION_REFRESH_TOKEN?.trim())},
      ${Boolean(env.TOPAPI_USER_ID?.trim())}, ${Boolean(env.TOPAPI_ACCESS_TOKEN?.trim())})
    ON CONFLICT (singleton) DO UPDATE SET ce_email_set = EXCLUDED.ce_email_set, ce_password_set = EXCLUDED.ce_password_set,
      ce_refresh_token_set = EXCLUDED.ce_refresh_token_set, topapi_user_id_set = EXCLUDED.topapi_user_id_set,
      topapi_access_token_set = EXCLUDED.topapi_access_token_set, checked_at = now()`;
}

export async function environmentOnly() {
  const [status] = await sql<{ ceEmailSet: boolean; cePasswordSet: boolean; ceRefreshTokenSet: boolean;
    topapiUserIdSet: boolean | null; topapiAccessTokenSet: boolean | null }[]>`
    SELECT ce_email_set, ce_password_set, ce_refresh_token_set, topapi_user_id_set, topapi_access_token_set FROM worker_settings_status
    WHERE singleton AND checked_at > now() - interval '5 minutes'`;
  const worker = {
    CE_PROVISION_EMAIL: status?.ceEmailSet,
    CE_PROVISION_PASSWORD: status?.cePasswordSet,
    CE_PROVISION_REFRESH_TOKEN: status?.ceRefreshTokenSet,
    TOPAPI_USER_ID: status?.topapiUserIdSet,
    TOPAPI_ACCESS_TOKEN: status?.topapiAccessTokenSet,
  };
  return Object.entries(groups).flatMap(([group, names]) => names.map(name => {
    if (name in worker) {
      return { name, group, value: null, configured: worker[name as keyof typeof worker] ?? null, source: 'worker' };
    }
    const raw = process.env[name];
    const value = isSchemaName(name) ? startupConfig[name] : raw;
    const configured = value != null && value !== '';
    const source = name === 'PRODAMUS_PAYMENT_URL' && !raw?.trim() && configured ? 'PRODAMUS_FORM_URL'
      : raw !== undefined ? 'env' : configured ? 'default' : null;
    return { name, group, value: configured ? displayValue(name, value) : null, configured, source };
  }));
}
