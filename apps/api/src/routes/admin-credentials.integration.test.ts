import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { sessionCookieName } from '../auth/session.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { encryptSecret, sha256, upstreamKeyFingerprint } from '../lib/crypto.js';
import { refreshUpstreamCatalog } from '../services/upstream-catalog.js';

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('admin provider credentials', () => {
  const poolId = randomUUID();
  const credentialId = randomUUID();
  const adminId = randomUUID();
  const buyerId = randomUUID();
  const productId = randomUUID();
  const orderId = randomUUID();
  const keyId = randomUUID();
  const leaseId = randomUUID();
  const providerKey = `sk-test-provider-${randomUUID()}`;
  const headers = { cookie: `${sessionCookieName}=${randomUUID()}` };
  const url = `/api/admin/credentials/${credentialId}`;
  const createUrl = `/api/admin/pools/${poolId}/credentials`;
  const provider = Fastify();
  let catalogReads = 0;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    provider.get('/v1/models', async () => {
      catalogReads++;
      return { data: [{ id: 'alpha' }, { id: 'alpha-plus' }, { id: 'beta' }] };
    });
    const base = await provider.listen({ host: '127.0.0.1', port: 0 });
    await sql`INSERT INTO users (id, email, password_hash, role) VALUES
      (${adminId}, ${`${adminId}@example.test`}, 'unused', 'ADMIN'),
      (${buyerId}, ${`${buyerId}@example.test`}, 'unused', 'USER')`;
    const token = headers.cookie.slice(sessionCookieName.length + 1);
    await sql`INSERT INTO sessions (user_id, token_hash, expires_at)
      VALUES (${adminId}, ${sha256(`${config.SESSION_SECRET}:${token}`)}, now() + interval '1 hour')`;
    await sql`INSERT INTO upstream_pools (id, name, slug, base_url)
      VALUES (${poolId}, 'Admin test provider', ${`admin-test-${poolId}`}, ${base})`;
    await sql`INSERT INTO model_rates (pool_id, model, per_request, active) VALUES
      (${poolId}, 'alpha', 0.01, true), (${poolId}, 'alpha-plus', 0.01, true), (${poolId}, 'beta', 0.01, true),
      (${poolId}, 'missing', 0.01, true), (${poolId}, 'unpriced', 0, true), (${poolId}, 'retired', 1, false)`;
    await sql`INSERT INTO upstream_credentials (id, pool_id, label, encrypted_key, key_hint, key_fingerprint, spend_limit)
      VALUES (${credentialId}, ${poolId}, 'Original key', ${encryptSecret(providerKey)}, 'masked', ${upstreamKeyFingerprint(providerKey)}, 10)`;
    await sql`INSERT INTO products (id, pool_id, name, slug, wholesale_credits, currency)
      VALUES (${productId}, ${poolId}, 'Admin test product', ${`admin-test-${productId}`}, 1, 'USD')`;
    await sql`INSERT INTO orders (id, user_id, product_id, upstream_credential_id, pool_id, payment_provider, status,
      currency, amount, credit_amount, price_markup, wholesale_credits, reserved_until, grant_label, grant_concurrency_limit)
      VALUES (${orderId}, ${buyerId}, ${productId}, ${credentialId}, ${poolId}, 'mock', 'FULFILLED', 'USD', 2, 2, 2, 1, now(), 'Test key', 2)`;
    await sql`INSERT INTO api_keys (id, user_id, product_id, order_id, upstream_credential_id, key_hash, encrypted_key, key_hint, label, credits_total)
      VALUES (${keyId}, ${buyerId}, ${productId}, ${orderId}, ${credentialId}, ${sha256(keyId)}, 'unused', 'masked', 'Customer key', 2)`;
    await sql`INSERT INTO request_leases (id, api_key_id, upstream_credential_id, expires_at)
      VALUES (${leaseId}, ${keyId}, ${credentialId}, now() + interval '1 hour')`;
    app = await buildApp();
  });

  afterAll(async () => {
    await app?.close();
    await provider.close();
    await sql`DELETE FROM api_keys WHERE id = ${keyId}`;
    await sql`DELETE FROM orders WHERE id = ${orderId}`;
    await sql`DELETE FROM products WHERE id = ${productId}`;
    await sql`DELETE FROM upstream_pools WHERE id = ${poolId}`;
    await sql`DELETE FROM audit_logs WHERE actor_user_id = ${adminId}`;
    await sql`DELETE FROM users WHERE id IN (${adminId}, ${buyerId})`;
  });

  it('rejects invalid or unpriced selections before contacting a provider and enforces admin access', async () => {
    const reads = catalogReads;
    const payload = { label: 'Restricted', apiKey: randomUUID() };
    for (const allowedModels of [[], [''], ['*'], ['alpha', ' alpha '], ['unpriced'], ['retired'], ['alpha', 'other']]) {
      const bad = await app.inject({ method: 'POST', url: createUrl, headers, payload: { ...payload, allowedModels } });
      expect(bad.statusCode).toBe(400);
      expect(bad.payload).not.toContain(payload.apiKey);
    }
    expect((await app.inject({ method: 'PATCH', url, headers, payload: { allowedModels: [] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url, payload: { allowedModels: null } })).statusCode).toBe(401);
    expect(catalogReads).toBe(reads);
  });

  it('enforces exact model IDs through refresh, editing, temporary outages and clearing the selection', async ({ onTestFinished }) => {
    const apiKey = randomUUID();
    const payload = { label: 'Limited', apiKey, allowedModels: ['alpha', 'beta', 'missing'] };
    const create = await app.inject({ method: 'POST', url: createUrl, headers, payload });
    expect(create.statusCode).toBe(201);
    const { id } = create.json();
    onTestFinished(async () => { await sql`DELETE FROM upstream_credentials WHERE id = ${id}`; });
    const patch = (change: object) => app.inject({ method: 'PATCH', url: '/api/admin/credentials/' + id, headers, payload: change });
    const inspect = async () => {
      const response = await app.inject({ url: '/api/admin/credentials', headers });
      expect(response.payload).not.toContain(apiKey);
      return response.json().credentials.find((item: { id: string }) => item.id === id);
    };
    const models = async () => {
      const response = await app.inject({ url: '/v1/models', headers: { authorization: 'Bearer ' + keyId } });
      expect(response.statusCode).toBe(200);
      return response.json().data.map((model: { id: string }) => model.id);
    };
    expect(await inspect()).toMatchObject({ allowedModels: payload.allowedModels, availableModels: ['alpha', 'beta'],
      providerModels: ['alpha', 'alpha-plus', 'beta'] });
    expect(await models()).toEqual(['alpha', 'beta']);
    const listing = (await app.inject({ url: '/api/products' })).json().products.find((item: { id: string }) => item.id === productId);
    expect(listing.models.find((m: { model: string }) => m.model === 'alpha-plus').available).toBe(false);
    expect(listing.models.find((m: { model: string }) => m.model === 'alpha').available).toBe(true);
    expect((await app.inject({ method: 'POST', url: createUrl, headers, payload })).statusCode).toBe(409);
    const reads = catalogReads;
    expect((await patch({ allowedModels: ['alpha-plus'] })).statusCode).toBe(200);
    expect((await patch({ priority: 2 })).statusCode).toBe(200);
    expect((await patch({ allowedModels: ['alpha', 'not-priced-here'] })).statusCode).toBe(400);
    expect(await models()).toEqual(['alpha-plus']);
    expect(catalogReads).toBe(reads);

    // A worker that started before the edit must apply the latest selection.
    await refreshUpstreamCatalog(id, async () => {
      await patch({ allowedModels: ['beta'] });
      return Response.json({ data: [{ id: 'alpha-plus' }, { id: 'beta' }, { id: 'new-model' }] });
    });
    expect(await models()).toEqual(['beta']);
    await refreshUpstreamCatalog(id, async () => Response.json({}, { status: 503 }));
    expect(await inspect()).toMatchObject({ status: 'DEGRADED', availableModels: [], allowedModels: ['beta'] });
    await refreshUpstreamCatalog(id);
    expect(await models()).toEqual(['beta']);
    await patch({ allowedModels: ['missing'] });
    expect(await sql`SELECT id FROM sellable_upstream_slots WHERE id = ${id}`).toHaveLength(0);
    expect(await inspect()).toMatchObject({ availableModels: [], allowedModels: ['missing'] });
    await patch({ apiKey: randomUUID() });
    expect(await inspect()).toMatchObject({ availableModels: [], allowedModels: ['missing'] });
    await patch({ allowedModels: null });
    expect(await models()).toEqual(['alpha', 'alpha-plus', 'beta']);
    expect(await inspect()).toMatchObject({ allowedModels: null });
    expect(JSON.stringify(await sql`SELECT metadata FROM audit_logs WHERE entity_id = ${id}`)).not.toContain(apiKey);
  });

  it('updates metadata, blocks removing an in-use key, and preserves customer history on deletion', async () => {
    const original = await sql`SELECT encrypted_key FROM upstream_credentials WHERE id = ${credentialId}`;
    const update = await app.inject({ method: 'PATCH', url, headers, payload: {
      label: 'Updated key', maxConcurrency: 4, priority: 120, spendLimit: null,
    } });
    expect(update.statusCode).toBe(200);

    const list = () => app.inject({ method: 'GET', url: '/api/admin/credentials', headers });
    const updated = (await list()).json().credentials.find((key: { id: string }) => key.id === credentialId);
    expect(updated).toMatchObject({ label: 'Updated key', maxConcurrency: 4, priority: 120, spendLimit: null, keyHint: 'masked' });
    expect(updated).not.toHaveProperty('encryptedKey');
    expect(updated.inFlight).toBe(1);
    const rotation = await app.inject({ method: 'PATCH', url, headers, payload: { apiKey: 'replacement-while-busy' } });
    expect(rotation.statusCode).toBe(409);
    expect(rotation.json().error.code).toBe('CREDENTIAL_IN_USE');
    const current = await sql`SELECT encrypted_key FROM upstream_credentials WHERE id = ${credentialId}`;
    expect(current).toEqual(original);

    const remove = () => app.inject({ method: 'DELETE', url, headers });
    expect((await remove()).statusCode).toBe(409);
    await sql`DELETE FROM request_leases WHERE id = ${leaseId}`;
    expect((await remove()).statusCode).toBe(204);
    expect((await remove()).statusCode).toBe(204);
    expect((await list()).json().credentials).not.toContainEqual(expect.objectContaining({ id: credentialId }));
    expect((await app.inject({ method: 'PATCH', url, headers, payload: { status: 'ACTIVE' } })).statusCode).toBe(404);

    const [retired] = await sql`SELECT uc.encrypted_key, uc.key_fingerprint, uc.status, ak.id AS customer_key_id
      FROM upstream_credentials uc JOIN api_keys ak ON ak.upstream_credential_id = uc.id WHERE uc.id = ${credentialId}`;
    expect(retired).toMatchObject({ encryptedKey: '', keyFingerprint: null, status: 'DISABLED', customerKeyId: keyId });
    const [audit] = await sql`SELECT count(*)::int AS count FROM audit_logs WHERE entity_id = ${credentialId} AND action = 'DELETE'`;
    expect(audit?.count).toBe(1);
  });
});
