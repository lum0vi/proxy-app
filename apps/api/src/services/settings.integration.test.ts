import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;
integration('database-backed admin settings', () => {
  const name = 'settings_' + randomUUID().replaceAll('-', '');
  const root = postgres(process.env.DATABASE_URL!, { max: 1 });
  let db: postgres.Sql, app: FastifyInstance;
  let settings: typeof import('./settings.js');
  let admin: { cookie: string; origin: string }, customer: typeof admin;
  const url = '/api/admin/settings';
  const read = () => app.inject({ url, headers: admin });
  const patch = (revision: number, values: Record<string, string>, extra = {}, headers = admin) =>
    app.inject({ url, method: 'PATCH', headers, payload: { revision, changes: Object.entries(values).map(([name, value]) => ({ name, value })), ...extra } });
  const version = async () => (await read()).json().revision as number;

  beforeAll(async () => {
    await root.unsafe(`CREATE DATABASE ${name}`);
    const database = new URL(process.env.DATABASE_URL!);
    database.pathname = '/' + name;
    vi.stubEnv('DATABASE_URL', database.toString());
    vi.stubEnv('TRUST_PROXY', 'true');
    vi.stubEnv('TONCENTER_API_KEY', 'private-test-toncenter');
    vi.stubEnv('NOWPAYMENTS_API_URL', 'https://login:private-test-password@example.test/private-test-path?token=private-test-query');
    vi.stubEnv('GRAFANA_ADMIN_PASSWORD', 'private-test-grafana');
    vi.stubEnv('UNRELATED_PROCESS_ENV', 'private-test-environment');
    db = (await import('../db/index.js')).sql;
    const directory = new URL('../../migrations/', import.meta.url);
    for (const file of (await readdir(directory)).filter(f => f.endsWith('.sql')).sort()) {
      const script = await readFile(new URL(file, directory), 'utf8');
      await db.begin(tx => tx.unsafe(script));
    }
    const { config } = await import('../config.js');
    const { sha256 } = await import('../lib/crypto.js');
    const { sessionCookieName } = await import('../auth/session.js');
    async function user(role: string) {
      const token = randomUUID();
      const [person] = await db`INSERT INTO users (role, email, password_hash) VALUES
        (${role}, ${role+'@settings.test'}, 'unused') RETURNING id`;
      await db`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES
        (${person!.id}, ${sha256(config.SESSION_SECRET+':'+token)}, now() + interval '1 day')`;
      return { cookie: sessionCookieName+'='+token, origin: config.PUBLIC_APP_URL };
    }
    admin = await user('ADMIN');
    customer = await user('USER');
    settings = await import('./settings.js');
    await settings.syncSettingsOnStartup();
    app = await (await import('../app.js')).buildApp();
    await app.ready();
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await db?.end({ timeout: 1 });
    vi.unstubAllEnvs();
    await root.unsafe(`DROP DATABASE IF EXISTS ${name}`);
    await root.end();
  });

  it('requires an active admin, checks origin and never persists or discloses environment secrets', async () => {
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url, headers: customer })).statusCode).toBe(403);
    const response = await read();
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    const { revision, items } = response.json();
    expect(items).toContainEqual(expect.objectContaining({ name: 'USD_RUB_RATE', value: '', source: 'env' }));
    expect((await patch(revision, { PRICE_MARKUP: '3' }, {}, customer)).statusCode).toBe(403);
    expect((await patch(revision, { PRICE_MARKUP: '3' }, {}, { ...admin, origin: 'https://other.invalid' })).statusCode).toBe(403);
    const stored = JSON.stringify(await db`SELECT * FROM app_settings`);
    for (const key of ['SESSION_SECRET', 'PRODAMUS_SECRET_KEY', 'DATABASE_URL', 'ADMIN_PASSWORD', 'KEY_ENCRYPTION_SECRET']) {
      expect(response.body).not.toContain(process.env[key]!);
      expect(stored).not.toContain(process.env[key]!);
      expect((await patch(revision, { [key]: 'other' })).statusCode).toBe(400);
      expect((await patch(revision, {}, { create: { name: key, kind: 'text', value: 'other' } })).statusCode).toBe(400);
    }
    expect(await version()).toBe(revision);
  });

  it('lists every schema and template setting once, masks secrets and protects server-only fields', async () => {
    const { envSchema } = await import('../config.js');
    const templates = await Promise.all(['.env.example', 'deploy/production.env.example'].map(file =>
      readFile(new URL('../../../../'+file, import.meta.url), 'utf8')));
    const names = new Set([...Object.keys(envSchema.shape), ...templates.flatMap(file =>
      Array.from(file.matchAll(/^([A-Z][A-Z_0-9]*)=/gm), match => match[1]!)),
      'DOTENV_CONFIG_PATH', 'CE_PROVISION_EMAIL', 'CE_PROVISION_PASSWORD', 'CE_PROVISION_REFRESH_TOKEN', 'TOPAPI_USER_ID', 'TOPAPI_ACCESS_TOKEN']);
    const response = await read();
    const { revision, items, environment } = response.json();
    expect([...items, ...environment].map(row => row.name).sort()).toEqual([...names].sort());
    expect(response.body).not.toContain('private-test-');
    expect(response.body).not.toContain('UNRELATED_PROCESS_ENV');
    expect(environment).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'TRUST_PROXY', value: 'true' }),
      expect.objectContaining({ name: 'SMTP_SECURE', configured: true, source: 'default', value: 'false' }),
      expect.objectContaining({ name: 'GRAFANA_ADMIN_PASSWORD', configured: true, value: null }),
      expect.objectContaining({ name: 'TONCENTER_API_KEY', group: 'inactive', configured: true, value: null }),
      expect.objectContaining({ name: 'NOWPAYMENTS_API_URL', value: 'https://example.test/…' }),
      expect.objectContaining({ name: 'PRODAMUS_FORM_URL', value: null, configured: false }),
    ]));
    for (const key of ['TON_AUTO_APPROVE', 'CE_PROVISION_REFRESH_TOKEN', 'TOPAPI_ACCESS_TOKEN', 'TOPAPI_USER_ID', 'APP_BIND_ADDRESS', 'SMTP_SECURE']) {
      expect((await patch(revision, { [key]: 'true' })).statusCode).toBe(400);
      expect((await patch(revision, {}, { create: { name: key, kind: 'text', value: 'other' } })).statusCode).toBe(400);
    }
    expect(await version()).toBe(revision);
  });

  it('only reports fresh worker credential presence without changing the editable revision', async () => {
    const { reportWorkerSettings } = await import('./settings-environment.js');
    const revision = await version();
    async function workerRows() {
      const response = await read();
      expect(response.body).not.toContain('worker-private');
      return response.json().environment.filter((row: { group: string }) => row.group === 'worker');
    }
    expect(await workerRows()).toHaveLength(5);
    expect(await workerRows()).toEqual(Array(5).fill(expect.objectContaining({ configured: null, value: null })));
    await reportWorkerSettings({ CE_PROVISION_EMAIL: 'worker-private@example.org', CE_PROVISION_PASSWORD: 'worker-private',
      TOPAPI_USER_ID: '99', TOPAPI_ACCESS_TOKEN: 'worker-private-token' });
    expect(await workerRows()).toEqual([
      expect.objectContaining({ name: 'CE_PROVISION_EMAIL', configured: true, value: null }),
      expect.objectContaining({ name: 'CE_PROVISION_PASSWORD', configured: true, value: null }),
      expect.objectContaining({ name: 'CE_PROVISION_REFRESH_TOKEN', configured: false, value: null }),
      expect.objectContaining({ name: 'TOPAPI_USER_ID', configured: true, value: null }),
      expect.objectContaining({ name: 'TOPAPI_ACCESS_TOKEN', configured: true, value: null }),
    ]);
    await reportWorkerSettings({ CE_PROVISION_REFRESH_TOKEN: 'worker-private-token' });
    expect(await workerRows()).toContainEqual(expect.objectContaining({ name: 'CE_PROVISION_REFRESH_TOKEN', configured: true, value: null }));
    const stored = await db`SELECT * FROM worker_settings_status`;
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain('worker-private');
    await db`UPDATE worker_settings_status SET checked_at = now() - interval '6 minutes'`;
    expect(await workerRows()).toEqual(Array(5).fill(expect.objectContaining({ configured: null, value: null })));
    expect(await version()).toBe(revision);
  });

  it('updates live quotes, the catalog, derived config and already open SQL connections in one save', async () => {
    const connection = await db.reserve();
    const limit = async () => (await connection`SELECT upstream_key_slot_limit(2) AS n`)[0]!.n;
    try {
      expect(await limit()).toBe(2);
      const result = await patch(await version(), { USD_RUB_RATE: '93.125', PRICE_MARKUP: '2.35',
        BALANCE_MIN_USD: '12', BALANCE_DEFAULT_USD: '15', UPSTREAM_KEY_SLOT_LIMIT: '5',
        CE_KEY_SYNC_ENABLED: 'false', KEY_EXPIRY_NOTICE_DAYS: '8, 2', SALES_ENABLED: 'false' });
      expect(result.statusCode, result.body).toBe(200);
      expect((await app.inject('/api/price-rates')).json().rates).toMatchObject({ usdToRub: '93.12500000', source: 'configured' });
      expect((await app.inject('/api/products')).json()).toMatchObject({
        balancePurchase: { min: '12.00', default: '15.00' }, paymentMethods: [],
      });
      const { config } = await import('../config.js');
      expect(config.ceKeySyncEnabled).toBe(false);
      expect(config.expiryNoticeDays).toEqual([8, 2]);
      expect((await import('./pricing.js')).retailPrice('10').toFixed(2)).toBe('23.50');
      expect(await limit()).toBe(5);
      await patch(await version(), { UPSTREAM_KEY_SLOT_LIMIT: '0' });
      expect(await limit()).toBeNull();
      await patch(await version(), { UPSTREAM_KEY_SLOT_LIMIT: '' });
      expect(await limit()).toBe(2);
      const log = await db`SELECT actor_user_id, metadata FROM audit_logs WHERE action = 'UPDATE_SETTINGS'`;
      expect(log).toHaveLength(3);
      expect(JSON.stringify(log)).not.toContain('93.125');
    } finally { connection.release(); }
  });

  it('rolls back invalid batches and refuses stale concurrent writes', async () => {
    const revision = await version();
    for (const [name, value] of [['USD_RUB_RATE', '0'], ['PRICE_MARKUP', '-1'], ['BALANCE_MAX_USD', '9'],
      ['UPSTREAM_KEY_SLOT_LIMIT', '1001'], ['ROUTING_MAX_ATTEMPTS', '0'], ['SALES_ENABLED', 'yes'],
      ['SESSION_TTL_DAYS', ''], ['CE_AUTO_PROVISION_KEYS', 'true'], ['PROXY_ALLOWED_PATHS', '/admin']] as const) {
      expect((await patch(revision, { APP_NAME: 'Should roll back', [name]: value })).statusCode).toBe(400);
    }
    expect((await patch(revision, {}, { remove: 'PRICE_MARKUP' })).statusCode).toBe(400);
    expect(await version()).toBe(revision);
    expect((await app.inject('/api/config')).json().appName).not.toBe('Should roll back');
    const results = await Promise.all(['101', '104'].map(value => patch(revision, { USD_RUB_RATE: value })));
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const [row] = await db`SELECT value FROM app_settings WHERE name = 'USD_RUB_RATE'`;
    expect((await app.inject('/api/price-rates')).json().rates.usdToRub).toBe(Number(row!.value).toFixed(8));
  });

  it('overwrites only explicit environment values at restart, including blank, and keeps custom parameters isolated', async () => {
    const create = { name: 'DISCOUNT', value: '4.5', kind: 'number', description: 'Custom field' };
    expect((await patch(await version(), { PRICE_MARKUP: '2.75' }, { create })).statusCode).toBe(200);
    expect(settings.customSetting('DISCOUNT')).toBe(4.5);
    expect((await patch(await version(), {}, { create })).statusCode).toBe(409);
    expect((await patch(await version(), { DISCOUNT: 'bad' })).statusCode).toBe(400);
    await settings.syncSettingsOnStartup({ USD_RUB_RATE: '', DISCOUNT: '999' });
    expect(settings.customSetting('DISCOUNT')).toBe(4.5);
    const { items } = (await read()).json();
    expect(items).toContainEqual(expect.objectContaining({ name: 'PRICE_MARKUP', value: '2.75' }));
    expect(items).toContainEqual(expect.objectContaining({ name: 'USD_RUB_RATE', value: '', source: 'env' }));
    await settings.syncSettingsOnStartup({ USD_RUB_RATE: '87', KSAPI_PARAM_DISCOUNT: '8.5' });
    expect(settings.customSetting('DISCOUNT')).toBe(8.5);
    expect((await app.inject('/api/price-rates')).json().rates.usdToRub).toBe('87.00000000');
    expect((await patch(await version(), {}, { remove: 'DISCOUNT' })).statusCode).toBe(200);
    expect(settings.customSetting('DISCOUNT')).toBeUndefined();
  });

  it('applies worker and replica refresh only after a committed version change', async () => {
    await settings.syncSettingsOnStartup({ USD_RUB_RATE: '87' });
    await db.begin(async tx => {
      await tx`UPDATE app_settings SET value = '97' WHERE name = 'USD_RUB_RATE'`;
      await tx`UPDATE app_settings_version SET revision = revision + 1`;
      await settings.refreshSettings();
      expect((await app.inject('/api/price-rates')).json().rates.usdToRub).toBe('87.00000000');
    });
    await settings.refreshSettings();
    expect((await app.inject('/api/price-rates')).json().rates.usdToRub).toBe('97.00000000');
  });

  it('switches from a manual rate to a central bank quote and rejects stale client prices', async () => {
    const date = new Date().toISOString().slice(0, 10).split('-').reverse().join('.');
    const xml = `<ValCurs Date="${date}"><Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>89,5</Value></Valute></ValCurs>`;
    const fetch = vi.fn(async () => new Response(xml));
    vi.stubGlobal('fetch', fetch);
    try {
      await patch(await version(), { USD_RUB_RATE: '92', SALES_ENABLED: 'true', BALANCE_MIN_USD: '1' });
      expect((await app.inject('/api/price-rates')).json().rates.usdToRub).toBe('92.00000000');
      expect(fetch).not.toHaveBeenCalled();
      await patch(await version(), { USD_RUB_RATE: '' });
      expect((await app.inject('/api/price-rates')).json().rates).toMatchObject({ usdToRub: '89.50000000', source: 'cbr' });
      const { CHECKOUT_OFFER_VERSION } = await import('../legal/offer.js');
      const order = await app.inject({ url: '/api/orders', method: 'POST', headers: customer, payload: {
        productId: randomUUID(), paymentProvider: 'mock', paymentCurrency: 'RUB', expectedUsdRubRate: '92.00',
        balanceUsd: '15', offerAccepted: true, offerVersion: CHECKOUT_OFFER_VERSION,
      } });
      expect(order.json().error.code).toBe('EXCHANGE_RATE_CHANGED');
      expect(await db`SELECT id FROM orders`).toHaveLength(0);
    } finally { vi.unstubAllGlobals(); }
  });

  it('changes the ingress limit and exported gauges without restarting Fastify', async () => {
    const request = () => app.inject({ url: '/v1/responses', method: 'POST', payload: { model: 'example', input: 'a short question' } });
    expect((await patch(await version(), { PROXY_MAX_BODY_BYTES: '20', PROXY_MAX_ACTIVE_REQUESTS: '71' })).statusCode).toBe(200);
    expect((await request()).statusCode).toBe(413);
    expect((await app.inject('/metrics')).body).toContain('proxiapp_proxy_admission_slot_limit 71');
    expect((await patch(await version(), { PROXY_MAX_BODY_BYTES: '1024' })).statusCode).toBe(200);
    expect((await request()).statusCode).toBe(401);
  });

  it('pins the timeout and routing budget of an existing generation', async () => {
    const { RouteScope } = await import('../proxy/routing.js');
    const existing = new RouteScope();
    const timeoutMs = existing.timeoutMs + 1;
    const maxAttempts = existing.maxAttempts === 1 ? 2 : 1;
    const priceTolerance = existing.priceTolerance === 0 ? 1 : 0;
    const saved = await patch(await version(), { UPSTREAM_REQUEST_TIMEOUT_MS: String(timeoutMs),
      ROUTING_MAX_ATTEMPTS: String(maxAttempts), ROUTING_PRICE_TOLERANCE_PERCENT: String(priceTolerance) });
    expect(saved.statusCode).toBe(200);
    expect(existing.timeoutMs).not.toBe(timeoutMs);
    expect(existing.maxAttempts).not.toBe(maxAttempts);
    expect(existing.priceTolerance).not.toBe(priceTolerance);
    expect(new RouteScope()).toMatchObject({ timeoutMs, maxAttempts, priceTolerance });
  });
});
