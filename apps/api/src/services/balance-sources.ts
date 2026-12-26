import type { z } from 'zod';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { decryptSecret, encryptSecret, upstreamKeyFingerprint } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { upstreamOrigin } from '../lib/upstream-url.js';
import { balanceApi, BalanceReadError, fetchBalance, type BalanceApi, type balanceSourceSchema } from './balance-api.js';
import { recordProviderBalance } from './provider-balances.js';

type Source = BalanceApi & { id: string; provider: string; encryptedToken: string; debits: string; pollId: string };

export async function connectBalance(input: z.infer<typeof balanceSourceSchema>, read = fetchBalance) {
  const api = balanceApi(input);
  const pools = await sql<{ id: string; baseUrl: string; slug: string; balanceProvider: string | null }[]>`
    SELECT id, base_url, slug, balance_provider FROM upstream_pools WHERE id IN ${sql(input.poolIds)}`;
  if (pools.length !== input.poolIds.length || pools.some(pool => upstreamOrigin(pool.baseUrl) !== api.origin || pool.balanceProvider)) {
    throw new AppError(409, 'BALANCE_POOL_CONFLICT', 'Choose unlinked pools on the same host');
  }
  // Test before enabling. Never turn a broken connection into a zero balance.
  let amount: string;
  try { amount = await read(api, input.token); }
  catch (error) {
    throw new AppError(502, error instanceof BalanceReadError ? error.message : 'BALANCE_UNREACHABLE', 'Balance check failed');
  }
  const provider = 'api:' + pools.find(pool => pool.id === input.poolIds[0])!.slug;
  try {
    return await sql.begin(async tx => {
      const current = await tx`SELECT id, base_url FROM upstream_pools
        WHERE id IN ${tx(input.poolIds)} AND balance_provider IS NULL ORDER BY id FOR UPDATE`;
      if (current.length !== pools.length || current.some(p => upstreamOrigin(p.baseUrl) !== api.origin)) {
        throw new AppError(409, 'BALANCE_POOL_CONFLICT', 'Pool configuration changed');
      }
      await recordProviderBalance(provider, amount, tx);
      const [source] = await tx<{id: string}[]>`INSERT INTO provider_balance_sources
        (provider, origin, adapter, endpoint, field_path, units_per_usd, auth_type, remote_user_id, encrypted_token, token_fingerprint)
        VALUES (${provider}, ${api.origin}, ${api.adapter}, ${api.endpoint}, ${api.fieldPath}, ${api.unitsPerUsd},
          ${api.authType}, ${api.remoteUserId}, ${encryptSecret(input.token)}, ${upstreamKeyFingerprint(input.token)}) RETURNING id`;
      await tx`UPDATE upstream_pools SET balance_provider = ${provider} WHERE id IN ${tx(input.poolIds)}`;
      return { id: source!.id, balanceUsd: amount };
    });
  } catch (error) {
    if ((error as {code?: string}).code === '23505') {
      throw new AppError(409, 'BALANCE_ALREADY_LINKED', 'This account is already monitored');
    }
    throw error;
  }
}

export async function disconnectBalance(id: string) {
  await sql.begin(async tx => {
    const [row] = await tx`SELECT b.provider FROM provider_balance_sources s JOIN provider_balances b USING (provider)
      WHERE s.id = ${id} FOR UPDATE OF b, s`;
    if (!row) throw new AppError(404, 'BALANCE_SOURCE_NOT_FOUND', 'Account not found');
    // Disconnecting SETs balance_provider to NULL on every pool, removing the shared spending cap.
    if (row.provider === 'topapi' && (await tx`SELECT 1 FROM upstream_pools WHERE balance_provider = ${row.provider} LIMIT 1`).length) {
      throw new AppError(409, 'BALANCE_IN_USE', 'TopAPI pools require their shared balance');
    }
    if ((await tx`SELECT 1 FROM request_leases WHERE provider_account = ${row.provider} AND expires_at > now() LIMIT 1`).length) {
      throw new AppError(409, 'BALANCE_IN_USE', 'Wait for pending requests before disconnecting');
    }
    await tx`DELETE FROM provider_balances WHERE provider = ${row.provider}`;
  });
}

// Claim before HTTP. Slow vendor endpoints must never hold billing locks or
// block selection. Only a fixed code can reach logs, metrics and the dashboard.
export async function pollBalances(id?: string, read = fetchBalance) {
  const interval = id ? 15_000 : config.PROVIDER_BALANCE_CHECK_INTERVAL_MS;
  const rows = await sql<Source[]>`
    WITH claimed AS (
      UPDATE provider_balance_sources SET last_polled_at = now()
      WHERE id IN (SELECT id FROM provider_balance_sources
        WHERE last_polled_at <= now() - ${interval} * interval '1 millisecond'
        ${id ? sql`AND id = ${id}` : sql``}
        ORDER BY last_polled_at LIMIT 12 FOR UPDATE SKIP LOCKED)
      RETURNING *
    )
    SELECT s.*, s.last_polled_at::text AS poll_id, b.debited_since_check::text AS debits FROM claimed s JOIN provider_balances b USING (provider)`;
  if (id && !rows.length) throw new AppError(429, 'BALANCE_COOLDOWN', 'Check again in 15 seconds');
  for (let i = 0; i < rows.length; i += 4) {
    await Promise.all(rows.slice(i, i + 4).map(async source => {
      let amount: string | undefined;
      let errorCode = 'BALANCE_UNREACHABLE';
      try { amount = await read(source, decryptSecret(source.encryptedToken)); }
      catch (error) { if (error instanceof BalanceReadError) errorCode = error.message; }
      await sql.begin(async tx => {
        if (!(await tx`SELECT 1 FROM provider_balance_sources WHERE id = ${source.id} AND last_polled_at::text = ${source.pollId} FOR SHARE`).length) return;
        if (amount === undefined) {
          await tx`UPDATE provider_balances SET last_attempt_at = now(), last_error = ${errorCode} WHERE provider = ${source.provider}`;
        } else await recordProviderBalance(source.provider, amount, tx, source.debits);
      });
    }));
  }
}
