import { spawnSync } from 'node:child_process';
import { devNull } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const valid = {
  DOTENV_CONFIG_PATH: devNull,
  NODE_ENV: 'production', DATABASE_URL: 'postgres://qa:qa-only@127.0.0.1/unused',
  PUBLIC_APP_URL: 'https://checkout.example', ADDITIONAL_BROWSER_ORIGINS: '',
  SESSION_SECRET: 'production-guard-synthetic-secret-32-characters', KEY_ENCRYPTION_SECRET: 'ab'.repeat(32),
  ADMIN_PASSWORD: 'SyntheticProductionAdminPassword!', PAYMENT_METHODS: 'nowpayments', PAYMENT_CURRENCIES: 'USDT',
  CRYPTO_PAYMENTS_ENABLED: 'true', ALLOW_MOCK_PAYMENTS: 'false', NOWPAYMENTS_API_KEY: 'synthetic-api-key', NOWPAYMENTS_IPN_SECRET: 'synthetic-ipn-secret',
  NOWPAYMENTS_API_URL: 'https://api.nowpayments.io/v1',
  TONCENTER_API_URL: 'https://toncenter.com/api/v3', TON_RECEIVER_ADDRESS: `0:${'11'.repeat(32)}`, TONCENTER_API_KEY: 'synthetic-key',
  ROBOKASSA_MERCHANT_LOGIN: '', ROBOKASSA_PASSWORD_1: '', ROBOKASSA_PASSWORD_2: '', ROBOKASSA_TEST_MODE: 'false',
  PRODAMUS_PAYMENT_URL: '', PRODAMUS_FORM_URL: '', PRODAMUS_SECRET_KEY: '', PRODAMUS_SYS: '', PRODAMUS_TEST_MODE: 'false',
  UPSTREAM_BASE_URL: 'https://provider.example', SALES_ENABLED: 'false',
};
function run(overrides: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', 'await import("./src/config.ts")'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), env: { ...process.env, ...valid, ...overrides }, encoding: 'utf8', timeout: 10_000,
  });
}
describe('production configuration', () => {
  it('rejects legacy-only checkout when the feature is disabled', () => {
    expect(run({ CRYPTO_PAYMENTS_ENABLED: 'false', SALES_ENABLED: 'true' }).status).not.toBe(0);
  });
  it('accepts a crypto-only configuration with sales held off', () => {
    expect(run({}).status).toBe(0);
  });
  it('accepts direct TON payments without a payment processor', () => {
    expect(run({ PAYMENT_METHODS: 'ton', NOWPAYMENTS_API_KEY: '', NOWPAYMENTS_IPN_SECRET: '' }).status).toBe(0);
  });
  it('keeps crypto available while Prodamus awaits credentials', () => {
    expect(run({ PAYMENT_METHODS: 'ton,prodamus', PAYMENT_CURRENCIES: 'USDT,RUB', SALES_ENABLED: 'true' }).status).toBe(0);
  });
  it.each(['PRODAMUS_PAYMENT_URL', 'PRODAMUS_FORM_URL'])('accepts %s with dashboard notifications', urlKey => {
    expect(run({ PAYMENT_METHODS: 'prodamus', PAYMENT_CURRENCIES: 'RUB', SALES_ENABLED: 'true',
      [urlKey]: 'https://merchant.payform.ru/', PRODAMUS_SECRET_KEY: 'synthetic-one' }).status).toBe(0);
  });
  it.each([
    [{ PRODAMUS_FORM_URL: 'https://other.payform.ru/', PRODAMUS_PAYMENT_URL: 'https://merchant.payform.ru/' }, 'same merchant page'],
    [{ PAYMENT_METHODS: 'prodamus', PAYMENT_CURRENCIES: 'RUB', SALES_ENABLED: 'true' }, 'Configure Prodamus'],
    [{ PRODAMUS_TEST_MODE: 'true' }, 'PRODAMUS_TEST_MODE must be false'],
    [{ PAYMENT_METHODS: 'prodamus', PRODAMUS_PAYMENT_URL: 'https://demo.payform.ru/' }, 'Use your own Prodamus merchant page'],
    [{ PRODAMUS_PAYMENT_URL: 'http://shop.payform.ru/' }, 'PRODAMUS_PAYMENT_URL must be'],
    [{ PRODAMUS_PAYMENT_URL: 'https://shop.payform.ru.untrusted.invalid/' }, 'PRODAMUS_PAYMENT_URL must be'],
    [{ BALANCE_MIN_USD: '200', BALANCE_DEFAULT_USD: '100' }, 'BALANCE_MIN_USD <='],
    [{ BALANCE_MAX_USD: '100', BALANCE_DEFAULT_USD: '200' }, 'BALANCE_MIN_USD <='],
    [{ BALANCE_MIN_USD: '1.001' }, 'Invalid environment configuration'],
    [{ PAYMENT_METHODS: 'robokassa', PAYMENT_CURRENCIES: 'RUB', ROBOKASSA_MERCHANT_LOGIN: 'shop',
      ROBOKASSA_PASSWORD_1: 'synthetic-one', ROBOKASSA_PASSWORD_2: 'synthetic-two', ROBOKASSA_TEST_MODE: 'true' }, 'ROBOKASSA_TEST_MODE must be false'],
    [{ PAYMENT_METHODS: 'mock' }, 'Mock payments cannot be enabled'],
    [{ ALLOW_MOCK_PAYMENTS: 'true' }, 'ALLOW_MOCK_PAYMENTS must be false'],
    [{ NOWPAYMENTS_IPN_SECRET: '' }, 'API key or IPN secret is missing'],
    [{ PAYMENT_METHODS: 'ton', TON_RECEIVER_ADDRESS: '' }, 'TON_RECEIVER_ADDRESS and TONCENTER_API_KEY'],
    [{ PAYMENT_METHODS: 'ton', TONCENTER_API_KEY: '' }, 'TON_RECEIVER_ADDRESS and TONCENTER_API_KEY'],
    [{ PAYMENT_METHODS: 'ton', TONCENTER_API_URL: 'https://testnet.toncenter.com/api/v3' }, 'mainnet TON Center API'],
    [{ NOWPAYMENTS_API_URL: 'https://sandbox.nowpayments.io/v1' }, 'official NOWPayments API'],
    [{ PUBLIC_APP_URL: 'http://checkout.example' }, 'PUBLIC_APP_URL must use HTTPS'],
    [{ PAYMENT_CURRENCIES: 'RUB', SALES_ENABLED: 'true' }, 'No enabled payment method supports'],
  ] as const)('rejects unsafe launch settings %j', (overrides, message) => {
    const result = run(overrides);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(message);
  });
});
