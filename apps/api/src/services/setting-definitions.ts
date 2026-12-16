import { z } from 'zod';
import { envSchema, parseConfig, startupConfig } from '../config.js';
import { AppError } from '../lib/errors.js';

// Explicit allowlist. A future environment variable must never automatically
// become readable or writable through the dashboard.
export const groups = {
  pricing: ['USD_RUB_RATE', 'PRICE_MARKUP', 'SALES_ENABLED', 'BALANCE_MIN_USD', 'BALANCE_DEFAULT_USD',
    'BALANCE_MAX_USD', 'CUSTOM_BALANCE_PRODUCT_ID'],
  routing: ['UPSTREAM_KEY_SLOT_LIMIT', 'USERS_PER_UPSTREAM_KEY', 'ROUTING_PRICE_TOLERANCE_PERCENT',
    'ROUTING_MAX_ATTEMPTS', 'UPSTREAM_REQUEST_TIMEOUT_MS', 'UPSTREAM_HEALTH_INTERVAL_MS'],
  providers: ['CE_KEY_SYNC_ENABLED', 'CE_KEY_SYNC_INTERVAL_MS', 'CE_BALANCE_MONITOR_ENABLED',
    'CE_AUTO_PROVISION_KEYS', 'CE_PROVISION_GROUPS', 'CE_PROVISION_FREE_SLOTS'],
  notifications: ['PROVIDER_BALANCE_LOW_USD', 'PROVIDER_BALANCE_CHECK_INTERVAL_MS', 'PROVIDER_BALANCE_ALERT_REPEAT_HOURS',
    'ADMIN_ALERT_EMAIL', 'KEY_BALANCE_NOTICE_PERCENT', 'KEY_EXPIRY_NOTICE_DAYS'],
  proxy: ['PROXY_MAX_ACTIVE_REQUESTS', 'PROXY_MAX_QUEUED_REQUESTS', 'PROXY_CONCURRENCY_WAIT_MS',
    'PROXY_REQUESTS_PER_SECOND', 'PROXY_MAX_BODY_BYTES', 'PROXY_ACTIVE_BODY_BYTES', 'PROXY_QUEUED_BODY_BYTES',
    'PROXY_BODY_BYTES_PER_SECOND', 'PROXY_BODY_TIMEOUT_MS', 'PROXY_DATABASE_TIMEOUT_MS',
    'PROXY_ASSUMED_MAX_OUTPUT_TOKENS', 'PROXY_UNCONFIRMED_COOLDOWN_MS', 'FORCE_STREAM_USAGE', 'PROXY_ALLOWED_PATHS'],
  app: ['APP_NAME', 'SESSION_TTL_DAYS', 'API_KEY_PREFIX', 'VIDEO_GENERATION_ENABLED', 'VIDEO_JOB_TIMEOUT_MS'],
} as const satisfies Record<string, readonly (keyof typeof envSchema.shape)[]>;

export const settingNames = Object.values(groups).flat();
type Name = typeof settingNames[number];
export const groupFor = new Map<string, string>(Object.entries(groups).flatMap(([group, names]) =>
  names.map(name => [name, group] as const)));
// The API container also receives the Compose environment. Only these names
// may be reported, even as a presence/absence flag.
const serviceEnvironment = ['APP_BIND_ADDRESS', 'APP_PORT', 'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD',
  'POSTGRES_HOST_PORT', 'GRAFANA_ADMIN_USER', 'GRAFANA_ADMIN_PASSWORD', 'PROMETHEUS_PORT',
  'PROMETHEUS_RETENTION', 'PROMETHEUS_RETENTION_SIZE'];
const envOnlyNames = [...Object.keys(envSchema.shape), ...serviceEnvironment].filter(name => !groupFor.has(name));
const visibleStartup = new Set(['NODE_ENV', 'PUBLIC_APP_URL', 'API_HOST', 'API_PORT', 'LOG_LEVEL', 'SMTP_PORT', 'SMTP_SECURE',
  'DEFAULT_UPSTREAM_NAME', 'DEFAULT_UPSTREAM_SLUG', 'PAYMENT_METHODS', 'PAYMENT_CURRENCIES', 'PRODAMUS_TEST_MODE',
  'ALLOW_MOCK_PAYMENTS', 'AFFINITY_TTL_HOURS', 'APP_PORT', 'APP_BIND_ADDRESS', 'POSTGRES_HOST_PORT', 'PROMETHEUS_PORT',
  'PROMETHEUS_RETENTION', 'PROMETHEUS_RETENTION_SIZE']);

export function environmentOnly() {
  return envOnlyNames.map(name => {
    const value = serviceEnvironment.includes(name) ? process.env[name] : startupConfig[name as keyof typeof envSchema.shape];
    const configured = value != null && value !== '';
    return { name, value: visibleStartup.has(name) && configured ? String(value) : null, configured };
  });
}

export const settingName = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/);
const value = z.string().max(2048).refine(v => !v.includes('\0'));
export const changesSchema = z.object({
  revision: z.number().int().nonnegative(),
  changes: z.array(z.object({ name: settingName, value }).strict()).max(150).default([]),
  create: z.object({ name: settingName, kind: z.enum(['number', 'text', 'boolean']), value,
    description: z.string().trim().max(240).refine(v => !v.includes('\0')).default('') }).strict().optional(),
  remove: settingName.optional(),
}).strict().refine(b => b.changes.length || b.create || b.remove);

export type Setting = {
  name: string;
  kind: 'number' | 'boolean' | 'text';
  custom: boolean;
  value: string;
  description: string;
  source: 'default' | 'env' | 'admin';
};

export function envName(row: Setting) {
  return row.custom ? `KSAPI_PARAM_${row.name}` : row.name;
}

export function builtin(name: Name): Setting {
  const initial = name === 'SALES_ENABLED' ? startupConfig.salesEnabled : startupConfig[name];
  const kind = typeof initial === 'boolean' ? 'boolean'
    : typeof initial === 'number' || ['UPSTREAM_KEY_SLOT_LIMIT', 'USD_RUB_RATE', 'PRICE_MARKUP', 'PROVIDER_BALANCE_LOW_USD'].includes(name)
      ? 'number' : 'text';
  return { name, value: String(initial ?? ''), kind, custom: false, description: '', source: 'default' };
}

export function checkCustomName(name: string) {
  if (!settingName.safeParse(name).success || Object.hasOwn(envSchema.shape, name) || serviceEnvironment.includes(name) || name.startsWith('KSAPI_PARAM_')
    || /(?:SECRET|PASSWORD|PASSWD|TOKEN|CREDENTIAL|PRIVATE_KEY|API_KEY|DATABASE_URL|^POSTGRES_|^GRAFANA_|^SMTP_|^PRODAMUS_|^CE_PROVISION_)/.test(name)) {
    throw new AppError(400, 'RESERVED_SETTING', 'Choose a unique, non-secret parameter name', { name });
  }
}

function invalid(name: string): never {
  throw new AppError(400, 'INVALID_SETTING', `Invalid setting: ${name}`, { name });
}

export function normalize(row: Setting, input: string): string {
  const { name, kind, custom } = row;
  const raw = custom && kind === 'text' ? input : input.trim();
  if (raw.length > 2048 || raw.includes('\0')) invalid(name);
  if (kind === 'boolean' && !['true', 'false'].includes(raw)) invalid(name);
  if (custom) {
    checkCustomName(name);
    if (kind === 'number' && (!/^-?\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw)))) invalid(name);
    return raw;
  }
  if (!groupFor.has(name)) invalid(name);
  const key = name as Name;
  if (kind !== builtin(key).kind) invalid(name);
  if (kind === 'number' && !(raw === '' && ['USD_RUB_RATE', 'UPSTREAM_KEY_SLOT_LIMIT'].includes(name))
    && !/^\d{1,15}(?:\.\d{1,8})?$/.test(raw)) invalid(name);
  const parsed = envSchema.shape[key].safeParse(raw);
  if (!parsed.success) invalid(name);
  if (key === 'USD_RUB_RATE' && raw && (Number(raw) <= 0 || Number(raw) >= 1e12)) invalid(name);
  if (key === 'PRICE_MARKUP' && (Number(raw) <= 0 || Number(raw) >= 1e12)) invalid(name);
  if (key === 'PROVIDER_BALANCE_LOW_USD' && Number(raw) >= 1e12) invalid(name);
  if (key === 'USERS_PER_UPSTREAM_KEY' && Number(raw) > 1000) invalid(name);
  if (key === 'SESSION_TTL_DAYS' && Number(raw) > 3650) invalid(name);
  if (key.endsWith('_MS') && Number(raw) > 2_147_483_647) invalid(name);
  if (key === 'API_KEY_PREFIX' && !/^[a-zA-Z0-9_-]+$/.test(raw)) invalid(name);
  if (key === 'KEY_EXPIRY_NOTICE_DAYS' || key === 'KEY_BALANCE_NOTICE_PERCENT') {
    const tokens = raw ? raw.split(',').map(s => s.trim()) : [];
    const max = key === 'KEY_EXPIRY_NOTICE_DAYS' ? 3650 : 100;
    if (tokens.length > 32 || tokens.some(s => !/^\d+$/.test(s) || Number(s) < 1 || Number(s) > max)) invalid(name);
    return [...new Set(tokens.map(Number))].join(',');
  }
  if (key === 'CE_PROVISION_GROUPS' && raw) {
    const slugs = new Set<string>();
    for (const pair of raw.split(',')) {
      const match = /^([a-z0-9-]{1,80}):(\d+)$/.exec(pair.trim());
      if (!match || slugs.has(match[1]!) || !Number.isSafeInteger(Number(match[2])) || Number(match[2]) < 1) invalid(name);
      slugs.add(match[1]!);
    }
  }
  if (key === 'PROXY_ALLOWED_PATHS' && raw && raw.split(',').some(s => !startupConfig.proxyAllowedPaths.includes(s.trim()))) invalid(name);
  return String(parsed.data ?? '');
}

export function compileSettings(rows: Setting[]) {
  const overrides: Record<string, string> = {};
  for (const row of rows) {
    if (!row.custom) overrides[row.name] = normalize(row, row.value);
  }
  if (Number(overrides.BALANCE_MIN_USD) > Number(overrides.BALANCE_DEFAULT_USD)
    || Number(overrides.BALANCE_DEFAULT_USD) > Number(overrides.BALANCE_MAX_USD)) {
    throw new AppError(400, 'INVALID_BALANCE_RANGE', 'Require minimum <= default <= maximum');
  }
  if (overrides.CE_AUTO_PROVISION_KEYS === 'true' && !overrides.CE_PROVISION_GROUPS) invalid('CE_PROVISION_GROUPS');
  try {
    return parseConfig(overrides);
  } catch {
    // Never forward the original environment parser error or its values to the browser.
    throw new AppError(400, 'INVALID_SETTINGS', 'Check settings and payment configuration');
  }
}
