import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { sessionCookieName } from '../auth/session.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import * as external from './balance-api.js';
import { balanceSourceSchema, BalanceReadError } from './balance-api.js';
import { connectBalance, disconnectBalance, pollBalances } from './balance-sources.js';
import { sha256 } from '../lib/crypto.js';
import { ceBalanceProvider, providerBalanceStatus, recordProviderBalance, recordProviderBalanceFailure } from './provider-balances.js';

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('provider balance visibility and metrics', () => {
  it('verifies a shared account, separates secrets, serializes polling and retains local debits on stale data', async () => {
    const poolIds = [randomUUID(), randomUUID()];
    const origin = 'https://other.example.test';
    const token = randomUUID();
    const provider = 'api:' + poolIds[0];
    const input = balanceSourceSchema.parse({ poolIds, origin, token, adapter: 'sub2api' });
    const check = async () => (await providerBalanceStatus()).find(b => b.provider === provider);
    const due = () => sql`UPDATE provider_balance_sources SET last_polled_at = now() - interval '1 day' WHERE provider = ${provider}`;
    try {
      for (const id of poolIds) await sql`INSERT INTO upstream_pools (id, name, slug, base_url, credential_capacity)
        VALUES (${id}, 'Other', ${id}, ${origin + '/v1'}, 4)`;
      await expect(connectBalance({ ...input, origin: 'https://wrong.test' }, async () => '0')).rejects.toMatchObject({code: 'BALANCE_POOL_CONFLICT'});
      await expect(connectBalance(input, async () => { throw new Error(token); })).rejects.toMatchObject({code: 'BALANCE_UNREACHABLE'});
      expect(await check()).toBeUndefined();
      const { id } = await connectBalance(input, async () => '55');
      expect(await check()).toMatchObject({sourceId: id, adapter:'sub2api', poolSlugs: [...poolIds].sort(), availableUsd: '55.00000000'});
      expect(JSON.stringify(await check())).not.toContain(token);
      const [row] = await sql`SELECT encrypted_token FROM provider_balance_sources WHERE id = ${id}`;
      expect(row?.encryptedToken).not.toContain(token);
      await expect(connectBalance(input, async () => '12')).rejects.toMatchObject({code: 'BALANCE_POOL_CONFLICT'});
      await due();
      const read = async (_: unknown, secret: string) => {
        if (secret !== token) throw new Error('bad decryption');
        await sql`UPDATE provider_balances SET debited_since_check = debited_since_check + 1 WHERE provider = ${provider}`;
        return '5';
      };
      const results = await Promise.allSettled([pollBalances(id, read), pollBalances(id, read)]);
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(await check()).toMatchObject({ lowBalance: true, balanceUsd: '5.00000000', availableUsd: '4.00000000', notificationStatus: 'PENDING' });
      await due();
      await pollBalances(id, async () => { throw new BalanceReadError('BALANCE_HTTP_403'); });
      expect(await check()).toMatchObject({ stale: true, lastError: 'BALANCE_HTTP_403', availableUsd: '4.00000000' });
      await disconnectBalance(id);
      expect(await check()).toBeUndefined();
      expect(await sql`SELECT 1 FROM upstream_pools WHERE id IN ${sql(poolIds)} AND balance_provider IS NULL`).toHaveLength(2);
    } finally {
      await sql`DELETE FROM provider_balances WHERE provider = ${provider}`;
      await sql`DELETE FROM upstream_pools WHERE id IN ${sql(poolIds)}`;
    }
  });

  it('connects and disconnects through the admin API without echoing the secret or sending on a host mismatch', async () => {
    const app = await buildApp();
    const id = randomUUID();
    const cookie = randomUUID();
    const token = randomUUID();
    const headers = { origin: config.PUBLIC_APP_URL, cookie: sessionCookieName + '=' + cookie };
    const url = '/api/admin/provider-balances';
    const origin = 'https://other.example.test';
    const payload = { adapter: 'json', origin, token, endpoint: '/balance', fieldPath: 'credit.remaining', poolIds: [id] };
    const read = vi.spyOn(external, 'fetchBalance').mockResolvedValue('32.00000000');
    try {
      await sql`INSERT INTO users (id, email, password_hash, role) VALUES (${id}, ${id + '@example.test'}, 'unused', 'ADMIN')`;
      await sql`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES
        (${id}, ${sha256(config.SESSION_SECRET + ':' + cookie)}, now() + interval '1 hour')`;
      await sql`INSERT INTO upstream_pools (id, name, slug, base_url, credential_capacity)
        VALUES (${id}, 'API account', ${id}, ${origin}, 1)`;
      const invalid = await app.inject({ url, method: 'POST', headers, payload: { ...payload, origin: 'https://different.example.test' } });
      expect(invalid.statusCode).toBe(409);
      expect(read).not.toHaveBeenCalled();
      const connected = await app.inject({ url, method: 'POST', headers, payload });
      expect(connected.statusCode).toBe(201);
      expect(read).toHaveBeenCalledWith(expect.objectContaining({origin, endpoint: '/balance'}), token);
      const sourceId = connected.json().id;
      const list = await app.inject({ url, headers });
      expect(list.headers['cache-control']).toContain('no-store');
      expect(list.json().balances).toContainEqual(expect.objectContaining({sourceId, poolSlugs: [id], adapter: 'json'}));
      const change = await app.inject({ method: 'PATCH', url: '/api/admin/pools/' + id, headers, payload: { baseUrl: 'https://different.example.test' } });
      expect(change.statusCode).toBe(409);
      await sql`UPDATE provider_balance_sources SET last_polled_at = now() - interval '1 day' WHERE id = ${sourceId}`;
      const refresh = await app.inject({ method: 'POST', url: url + '/' + sourceId + '/refresh', headers });
      expect(refresh.statusCode).toBe(200);
      expect(read).toHaveBeenCalledTimes(2);
      const removed = await app.inject({ method: 'DELETE', url: url + '/' + sourceId, headers });
      expect(removed.statusCode).toBe(200);
      const audit = await sql`SELECT * FROM audit_logs WHERE actor_user_id = ${id}`;
      expect(audit).toHaveLength(2);
      expect([list.body, invalid.body, connected.body, refresh.body, removed.body, JSON.stringify(audit)].join('')).not.toContain(token);
    } finally {
      read.mockRestore();
      await app.close();
      await sql`DELETE FROM provider_balances WHERE provider = ${'api:' + id}`;
      await sql`DELETE FROM upstream_pools WHERE id = ${id}`;
      await sql`DELETE FROM audit_logs WHERE actor_user_id = ${id}`;
      await sql`DELETE FROM users WHERE id = ${id}`;
    }
  });

  it('restricts account balances to administrators and marks failed or stale readings separately', async () => {
    const app = await buildApp();
    const userIds: string[] = [];
    try {
      expect((await app.inject({ url: '/api/admin/provider-balances' })).statusCode).toBe(401);
      await recordProviderBalance(ceBalanceProvider, '12.3456');
      for (const role of ['USER', 'ADMIN']) {
        const [user] = await sql<{ id: string }[]>`INSERT INTO users (email, name, password_hash, role)
          VALUES (${`balance-${randomUUID()}@example.test`}, 'Balance QA', 'unused', ${role}) RETURNING id`;
        userIds.push(user!.id);
        const token = randomUUID();
        await sql`INSERT INTO sessions (user_id, token_hash, expires_at)
          VALUES (${user!.id}, ${sha256(`${config.SESSION_SECRET}:${token}`)}, now() + interval '1 hour')`;
        const response = await app.inject({ url: '/api/admin/provider-balances', headers: { cookie: `${sessionCookieName}=${token}` } });
        expect(response.statusCode).toBe(role === 'ADMIN' ? 200 : 403);
        if (role === 'USER') {
          for (const [method, suffix] of [['POST', ''], ['POST', '/' + randomUUID() + '/refresh'], ['DELETE', '/' + randomUUID()]] as const) {
            const forbidden = await app.inject({ method, url: '/api/admin/provider-balances' + suffix,
              headers: { cookie: sessionCookieName + '=' + token, origin: config.PUBLIC_APP_URL } });
            expect(forbidden.statusCode).toBe(403);
          }
        }
        if (role === 'ADMIN') {
          expect(response.json()).toMatchObject({ monitoring: { ceEnabled: true, smtpConfigured: false },
            balances: [{ provider: ceBalanceProvider, balanceUsd: '12.34560000', lowBalance: true, stale: false, notificationStatus: 'PENDING' }] });
        } else expect(response.payload).not.toContain('12.3456');
      }
      const metrics = async () => (await app.inject({ url: '/metrics' })).payload;
      expect(await metrics()).toContain('proxiapp_provider_account_balance_usd{provider="codex-everywhere"} 12.3456');
      expect(await metrics()).toContain('proxiapp_provider_account_balance_check_healthy{provider="codex-everywhere"} 1');
      await recordProviderBalanceFailure(ceBalanceProvider, 'CE_HTTP_ERROR_503');
      expect((await providerBalanceStatus())[0]).toMatchObject({ stale: true, balanceUsd: '12.34560000', lastError: 'CE_HTTP_ERROR_503' });
      expect(await metrics()).toContain('proxiapp_provider_account_balance_check_healthy{provider="codex-everywhere"} 0');
      expect(await metrics()).toContain('proxiapp_provider_account_balance_usd{provider="codex-everywhere"} 12.3456');
      await recordProviderBalance(ceBalanceProvider, 30);
      await sql`UPDATE provider_balances SET checked_at = now() - interval '1 day' WHERE provider = ${ceBalanceProvider}`;
      expect(await metrics()).toContain('proxiapp_provider_account_balance_check_healthy{provider="codex-everywhere"} 0');
    } finally {
      await app.close();
      await sql`DELETE FROM provider_balances WHERE provider = ${ceBalanceProvider}`;
      if (userIds.length) await sql`DELETE FROM users WHERE id IN ${sql(userIds)}`;
    }
  });
});
