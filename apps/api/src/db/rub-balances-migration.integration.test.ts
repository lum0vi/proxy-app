import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { sql } from './index.js';

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;
integration('offline migration of existing USD balances to RUB', () => {
  it('preserves receipts and supplier USD while converting balances, holds, video snapshots and unsent notices', async () => {
    const name = `rub_upgrade_${randomUUID().replaceAll('-', '')}`;
    await sql.unsafe(`CREATE DATABASE ${name}`);
    const url = new URL(config.DATABASE_URL); url.pathname = '/' + name;
    const db = postgres(url.toString(), { max: 1, transform: postgres.camel, onnotice: () => undefined });
    const directory = new URL('../../migrations/', import.meta.url);
    try {
      for (const file of (await readdir(directory)).filter(f => f.endsWith('.sql') && f < '027').sort()) await db.unsafe(await readFile(new URL(file, directory), 'utf8'));
      const [user] = await db`INSERT INTO users (email, password_hash) VALUES ('rub-upgrade@example.test', 'synthetic') RETURNING id`;
      const [pool] = await db`INSERT INTO upstream_pools (name, slug, base_url) VALUES ('Upgrade', 'upgrade', 'https://example.invalid') RETURNING id`;
      const [credential] = await db`INSERT INTO upstream_credentials (pool_id, label, encrypted_key, key_hint) VALUES (${pool!.id}, 'Upgrade', 'synthetic', 'test') RETURNING id`;
      const [product] = await db`INSERT INTO products (pool_id, name, slug, wholesale_credits) VALUES (${pool!.id}, 'Upgrade', 'upgrade', 10) RETURNING id`;
      const [order] = await db`INSERT INTO orders (user_id, product_id, pool_id, upstream_credential_id, payment_provider, currency,
        amount, credit_amount, price_markup, wholesale_credits, grant_label, grant_concurrency_limit, reserved_until, status)
        VALUES (${user!.id}, ${product!.id}, ${pool!.id}, ${credential!.id}, 'ton', 'USDT', 20, 20, 2, 10, 'Upgrade', 2, now(), 'FULFILLED') RETURNING id`;
      const [key] = await db`INSERT INTO api_keys (user_id, product_id, order_id, upstream_credential_id, key_hash, encrypted_key, key_hint, label, credits_total, credits_used)
        VALUES (${user!.id}, ${product!.id}, ${order!.id}, ${credential!.id}, 'synthetic-key', 'synthetic', 'test', 'Upgrade', 40, 5) RETURNING id`;
      const requestId = randomUUID();
      await db`INSERT INTO usage_records (api_key_id, upstream_credential_id, request_id, endpoint, model, cost, retail_cost, status)
        VALUES (${key!.id}, ${credential!.id}, ${requestId}, '/v1/videos', 'test-video', 2.5, 5, 'STARTED')`;
      const [lease] = await db`INSERT INTO request_leases (api_key_id, upstream_credential_id, reserved_cost, retail_reserved_cost, expires_at)
        VALUES (${key!.id}, ${credential!.id}, 0.75, 1.5, now() + interval '1 day') RETURNING id`;
      await db`INSERT INTO video_jobs (id, api_key_id, upstream_credential_id, lease_id, request_id, model, seconds, input_hash, accounting)
        VALUES (${randomUUID()}, ${key!.id}, ${credential!.id}, ${lease!.id}, ${requestId}, 'test-video', 8, 'synthetic',
          ${db.json({ key: { amount: '20', creditsTotal: '40', creditsUsed: '5' }, credential: { spendUsed: '2.5' } })})`;
      await db`INSERT INTO notifications (user_id, api_key_id, kind, dedupe_key, payload)
        VALUES (${user!.id}, ${key!.id}, 'KEY_BALANCE', 'synthetic', '{"detail":"35","threshold":20}')`;
      const migration = await readFile(new URL('027_rub_balances_and_prodamus.sql', directory), 'utf8');
      await expect(db.begin(tx => tx.unsafe(migration))).rejects.toThrow('BALANCE_MIGRATION_USD_RUB_RATE');
      await expect(db.begin(async tx => {
        await tx`SELECT set_config('ksapi.balance_migration_rate', '90', true)`;
        await tx.unsafe(migration);
      })).rejects.toThrow('Stop API and worker');
      expect(await db`SELECT currency, credits_total::text FROM api_keys`).toEqual([{ currency: 'USD', creditsTotal: '40.00000000' }]);
      await db.begin(async tx => {
        await tx`SELECT set_config('ksapi.balance_migration_rate', '90', true), set_config('ksapi.balance_migration_offline', 'true', true)`;
        await tx.unsafe(migration);
      });
      expect(await db`SELECT currency, amount::text, credit_amount::text, legacy_credit_amount::text, wholesale_credits::text FROM orders`)
        .toEqual([{ currency: 'USDT', amount: '20.00000000', creditAmount: '1800.00000000', legacyCreditAmount: '20.00000000', wholesaleCredits: '10.00000000' }]);
      expect(await db`SELECT currency, credits_total::text, credits_used::text, legacy_credits_total::text FROM api_keys`)
        .toEqual([{ currency: 'RUB', creditsTotal: '3600.00000000', creditsUsed: '450.00000000', legacyCreditsTotal: '40.00000000' }]);
      expect(await db`SELECT cost::text, retail_cost::text, legacy_retail_cost::text FROM usage_records`)
        .toEqual([{ cost: '2.50000000', retailCost: '450.00000000', legacyRetailCost: '5.00000000' }]);
      expect(await db`SELECT reserved_cost::text, retail_reserved_cost::text FROM request_leases`)
        .toEqual([{ reservedCost: '0.75000000', retailReservedCost: '135.00000000' }]);
      expect((await db`SELECT accounting FROM video_jobs`)[0]!.accounting).toEqual({
        key: { amount: '1800.00000000', creditsTotal: '3600.00000000', creditsUsed: '450.00000000' }, credential: { spendUsed: '2.5' },
      });
      expect((await db`SELECT payload->>'detail' AS detail FROM notifications`)[0]!.detail).toBe('3150.00000000');
      expect(await db`SELECT rate::text, from_currency, to_currency FROM billing_currency_conversions`)
        .toEqual([{ rate: '90.00000000', fromCurrency: 'USD', toCurrency: 'RUB' }]);
    } finally { await db.end(); await sql.unsafe(`DROP DATABASE ${name}`); }
  });
});
