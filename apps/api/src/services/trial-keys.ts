import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { Decimal } from 'decimal.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { decryptSecret, encryptSecret, generateApiKey, keyHint, sha256 } from '../lib/crypto.js';
import { AppError, assertFound } from '../lib/errors.js';
import { selectCredentialWithCapacity } from './capacity.js';
import { retailPrice } from './pricing.js';

export const trialKeySchema = z.object({
  requestId: z.string().uuid(),
  productId: z.string().uuid(),
  label: z.string().trim().min(2).max(100).default('Trial key'),
  credits: z.string().regex(/^\d{1,4}(?:\.\d{1,2})?$/)
    .pipe(z.string().refine(value => new Decimal(value).gte('0.01') && new Decimal(value).lte(1000))).default('1'),
  durationDays: z.number().int().min(1).max(365).default(7),
  concurrencyLimit: z.number().int().min(1).max(1000).default(1),
}).strict();
type TrialInput = z.infer<typeof trialKeySchema>;
type Actor = { actorId: string; userId: string; ip: string };

async function lockUsers(tx: TransactionSql, actorId: string, userId: string, requireActive: boolean) {
  // Share locks keep access valid until commit and synchronize with suspension/demotion.
  const users = await tx<{ id: string; role: string; status: string }[]>`
    SELECT id, role, status FROM users WHERE id IN (${actorId}, ${userId}) ORDER BY id FOR SHARE`;
  const actor = users.find(user => user.id === actorId);
  if (actor?.role !== 'ADMIN' || actor.status !== 'ACTIVE') throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access required');
  const target = assertFound(users.find(user => user.id === userId), 'USER_NOT_FOUND', 'User not found');
  if (requireActive && target.status !== 'ACTIVE') throw new AppError(409, 'USER_INACTIVE', 'Activate the user before issuing a trial key');
}

async function grantedKey(tx: TransactionSql, orderId: string) {
  const [key] = await tx<{ id: string; label: string; keyHint: string; status: string; creditsTotal: string;
    expiresAt: Date; concurrencyLimit: number; encryptedKey: string }[]>`
    SELECT id, label, key_hint, status, credits_total::text, expires_at, concurrency_limit, encrypted_key
    FROM api_keys WHERE order_id = ${orderId}`;
  const { encryptedKey, ...publicKey } = assertFound(key, 'KEY_NOT_FOUND', 'Trial key not found');
  return { key: { ...publicKey, trialKey: true }, apiKey: decryptSecret(encryptedKey), orderId };
}

export async function createTrialKey(actor: Actor, input: TrialInput) {
  return sql.begin(async tx => {
    await lockUsers(tx, actor.actorId, actor.userId, true);
    await tx`SELECT pg_advisory_xact_lock(hashtext('proxykey:trial-grant'), hashtext(${input.requestId}))`;
    const credits = new Decimal(input.credits).toFixed(8);
    const [existing] = await tx<{ id: string; userId: string; productId: string; creditAmount: string;
      grantLabel: string; grantDurationDays: number; grantConcurrencyLimit: number; metadata: Record<string, unknown> }[]>`
      SELECT id, user_id, product_id, credit_amount::text, grant_label, grant_duration_days, grant_concurrency_limit, metadata
      FROM orders WHERE payment_provider = 'admin_grant' AND external_id = ${input.requestId}`;
    if (existing) {
      if (existing.userId !== actor.userId || existing.metadata.issuedBy !== actor.actorId
        || existing.productId !== input.productId || existing.creditAmount !== credits || existing.grantLabel !== input.label
        || existing.grantDurationDays !== input.durationDays || existing.grantConcurrencyLimit !== input.concurrencyLimit) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This request ID was already used with different grant parameters');
      }
      return { ...(await grantedKey(tx, existing.id)), created: false };
    }
    const [product] = await tx<{ id: string; poolId: string; active: boolean; poolActive: boolean; wholesaleCredits: string }[]>`
      SELECT p.id, p.pool_id, p.active, up.active AS pool_active, p.wholesale_credits::text
      FROM products p JOIN upstream_pools up ON up.id = p.pool_id WHERE p.id = ${input.productId} FOR SHARE OF p, up`;
    const selected = assertFound(product, 'PRODUCT_NOT_FOUND', 'Product not found');
    if (!selected.active || !selected.poolActive) throw new AppError(409, 'PRODUCT_DISABLED', 'Choose an active product and provider pool');
    // Keep the product's retail usage rates while recording a zero-price grant.
    const markup = config.PRICE_MARKUP;
    const multiplier = retailPrice(selected.wholesaleCredits, markup).div(selected.wholesaleCredits);
    const wholesale = new Decimal(credits).div(multiplier).toDecimalPlaces(8, Decimal.ROUND_DOWN);
    if (!wholesale.isFinite() || wholesale.lte(0)) throw new AppError(409, 'PRODUCT_PRICE_INVALID', 'The product cannot support this trial allowance');
    const credential = await selectCredentialWithCapacity(tx, selected.poolId, { linkedPools: true, minimumBudget: wholesale.toFixed(8) });
    const [order] = await tx<{ id: string }[]>`
      INSERT INTO orders (user_id, product_id, pool_id, upstream_credential_id, payment_provider, status, currency,
        amount, credit_amount, price_markup, wholesale_credits, external_id, metadata, reserved_until,
        grant_label, grant_duration_days, grant_concurrency_limit, fulfilled_at)
      VALUES (${actor.userId}, ${selected.id}, ${selected.poolId}, ${credential.id}, 'admin_grant', 'FULFILLED', 'USD',
        0, ${credits}, ${markup}, ${wholesale.toFixed(8)}, ${input.requestId},
        ${tx.json({ freeTrial: true, issuedBy: actor.actorId })}, now(), ${input.label}, ${input.durationDays}, ${input.concurrencyLimit}, now())
      RETURNING id`;
    const secret = generateApiKey();
    const [key] = await tx<{ id: string }[]>`
      INSERT INTO api_keys (user_id, product_id, order_id, upstream_credential_id, key_hash, encrypted_key, key_hint,
        label, credits_total, concurrency_limit, expires_at)
      VALUES (${actor.userId}, ${selected.id}, ${order!.id}, ${credential.id}, ${sha256(secret)}, ${encryptSecret(secret)},
        ${keyHint(secret)}, ${input.label}, ${credits}, ${input.concurrencyLimit}, now() + ${input.durationDays} * interval '1 day') RETURNING id`;
    await tx`INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata, ip_address)
      VALUES (${actor.actorId}, 'CREATE_TRIAL_KEY', 'API_KEY', ${key!.id},
        ${tx.json({ userId: actor.userId, productId: input.productId, credits, durationDays: input.durationDays,
          concurrencyLimit: input.concurrencyLimit, requestId: input.requestId, orderId: order!.id })}, ${actor.ip})`;
    return { ...(await grantedKey(tx, order!.id)), created: true };
  });
}

export async function revokeTrialKey(actor: Actor, keyId: string) {
  return sql.begin(async tx => {
    await lockUsers(tx, actor.actorId, actor.userId, false);
    const [key] = await tx<{ status: string }[]>`
      SELECT ak.status FROM api_keys ak JOIN orders o ON o.id = ak.order_id
      WHERE ak.id = ${keyId} AND ak.user_id = ${actor.userId} AND o.payment_provider = 'admin_grant' FOR UPDATE OF ak`;
    const current = assertFound(key, 'KEY_NOT_FOUND', 'Trial key not found for this user');
    if (current.status === 'REVOKED') return;
    await tx`UPDATE api_keys SET status = 'REVOKED', updated_at = now() WHERE id = ${keyId}`;
    await tx`INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata, ip_address)
      VALUES (${actor.actorId}, 'REVOKE_TRIAL_KEY', 'API_KEY', ${keyId}, ${tx.json({ userId: actor.userId })}, ${actor.ip})`;
  });
}
