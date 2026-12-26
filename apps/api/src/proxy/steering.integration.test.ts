import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { ServerResponse } from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { config } from '../config.js';
import { createModelDatabase, sql } from '../db/index.js';
import { CHECKOUT_OFFER_VERSION } from '../legal/offer.js';
import { decryptSecret, encryptSecret, upstreamKeyFingerprint, sha256 } from '../lib/crypto.js';
import { createOrder, markOrderPaid, tryFulfillPaidOrder } from '../services/orders.js';
import { proxyAdmissionSlots, queuedProxyRequests, sseBufferedBytes } from '../observability/metrics.js';
import { acquireLease, finalizeUsage } from './accounting.js';
import { ModelDatabasePool } from './database.js';

const offerAcceptance = { offerAccepted: true, offerVersion: CHECKOUT_OFFER_VERSION, offerIp: '203.0.113.7' } as const;

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('Codex steering and request admission', () => {
  let app: FastifyInstance, upstream: FastifyInstance, origin = '';
  let poolId = '', credentialId = '', productId = '', userId = '', keyId = '', secret = '';
  const seen: string[] = [], streams = new Map<string, ServerResponse>();
  const originalLimits = { PROXY_CONCURRENCY_WAIT_MS: config.PROXY_CONCURRENCY_WAIT_MS,
    PROXY_MAX_ACTIVE_REQUESTS: config.PROXY_MAX_ACTIVE_REQUESTS, PROXY_MAX_QUEUED_REQUESTS: config.PROXY_MAX_QUEUED_REQUESTS };
  const queued = async () => (await queuedProxyRequests.get()).values[0]?.value ?? 0;
  const body = (input: string, stream = false) => ({ model: 'steering-model', input, stream, max_output_tokens: 100 });
  const headers = () => ({ authorization: `Bearer ${secret}`, 'content-type': 'application/json' });
  const request = (input: string, stream = false, signal?: AbortSignal) => fetch(`${origin}/v1/responses`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body(input, stream)), signal: signal ?? null,
  });
  async function until(check: () => Promise<boolean>, message: string) {
    for (let i = 0; i < 150; i++) { if (await check()) return; await delay(10); }
    throw new Error(message);
  }
  async function settled(id: string) {
    await until(async () => {
      const [row] = await sql`SELECT status FROM usage_records WHERE request_id = ${id}`;
      return !!row && row.status !== 'STARTED';
    }, 'Usage did not settle');
  }
  function finish(input: string) {
    streams.get(input)?.end(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed',
      response: { id: 'resp_test', status: 'completed', output: [], usage: { input_tokens: 10, output_tokens: 2 } } })}\n\n`);
  }
  beforeAll(async () => {
    upstream = Fastify();
    upstream.post('/v1/responses', async (request, reply) => {
      const input = (request.body as { input: string }).input; seen.push(input);
      if (input === 'reject-429') return reply.code(429).header('retry-after', '3').send({ error: { message: 'Provider capacity' } });
      if (input === 'unexpected-mime') return reply.type('text/html').send('upstream output');
      if ((request.body as { stream?: boolean }).stream) {
        reply.hijack(); streams.set(input, reply.raw);
        reply.raw.once('close', () => streams.delete(input));
        reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
        reply.raw.write('event: response.created\ndata: {"type":"response.created","response":{"id":"resp_test","status":"in_progress","output":[]}}\n\n');
        return;
      }
      return { id: 'resp_test', status: 'completed', output: [], usage: { input_tokens: 10, output_tokens: 2 } };
    });
    const address = await upstream.listen({ host: '127.0.0.1', port: 0 });
    const slug = `steering-${randomUUID()}`;
    const [pool] = await sql`INSERT INTO upstream_pools (name, slug, base_url, credential_capacity)
      VALUES ('Steering fixture', ${slug}, ${address}, 2) RETURNING id`;
    poolId = String(pool!.id);
    const [credential] = await sql`INSERT INTO upstream_credentials
      (pool_id, label, encrypted_key, key_hint, key_fingerprint, max_concurrency, status, available_models, catalog_valid_until)
      VALUES (${poolId}, 'Steering fixture', ${encryptSecret(slug)}, 'synthetic-only', ${upstreamKeyFingerprint(slug)}, 1, 'ACTIVE',
        ARRAY['steering-model'], now() + interval '1 day') RETURNING id`;
    credentialId = String(credential!.id);
    await sql`INSERT INTO model_rates (pool_id, model, input_per_million, output_per_million)
      VALUES (${poolId}, 'steering-model', 1, 2)`;
    const [product] = await sql`INSERT INTO products (pool_id, name, slug, wholesale_credits, currency, duration_days, concurrency_limit)
      VALUES (${poolId}, 'Steering fixture', ${slug}, 10, 'USD', NULL, 1) RETURNING id`;
    productId = String(product!.id);
    const email = `${slug}@example.test`;
    const [user] = await sql`INSERT INTO users (email, password_hash) VALUES (${email}, 'unused') RETURNING id`;
    userId = String(user!.id);
    const order = await createOrder({ ...offerAcceptance, userId, userEmail: email, productId, paymentProvider: 'mock' });
    await sql.begin(tx => markOrderPaid(String(order.id), tx)); await tryFulfillPaidOrder(String(order.id));
    const [key] = await sql<{ id: string; encryptedKey: string }[]>`SELECT id, encrypted_key FROM api_keys WHERE user_id = ${userId}`;
    keyId = key!.id; secret = decryptSecret(key!.encryptedKey);
    Object.assign(config, { PROXY_CONCURRENCY_WAIT_MS: 1500, PROXY_MAX_ACTIVE_REQUESTS: 1, PROXY_MAX_QUEUED_REQUESTS: 4 });
    app = await buildApp(); origin = await app.listen({ host: '127.0.0.1', port: 0 });
  });
  afterAll(async () => {
    Object.assign(config, originalLimits);
    for (const stream of streams.values()) stream.destroy();
    app?.server.closeAllConnections(); upstream?.server.closeAllConnections();
    await app?.close(); await upstream?.close();
    if (keyId) {
      await sql`DELETE FROM usage_records WHERE api_key_id = ${keyId}`;
      await sql`DELETE FROM request_leases WHERE api_key_id = ${keyId}`;
      await sql`DELETE FROM api_keys WHERE id = ${keyId}`;
    }
    if (userId) { await sql`DELETE FROM orders WHERE user_id = ${userId}`; await sql`DELETE FROM users WHERE id = ${userId}`; }
    if (productId) await sql`DELETE FROM products WHERE id = ${productId}`;
    if (poolId) { await sql`DELETE FROM upstream_credentials WHERE pool_id = ${poolId}`; await sql`DELETE FROM upstream_pools WHERE id = ${poolId}`; }
  });

  it('accepts a follow-up after cancellation while preserving the unconfirmed spending reservation', async () => {
    const cancel = new AbortController();
    const stream = await request('interrupted', true, cancel.signal);
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    try { expect((await reader.read()).value?.length).toBeGreaterThan(0); }
    finally { cancel.abort(); await reader.cancel().catch(() => undefined); }
    await settled(stream.headers.get('x-proxy-request-id')!);
    const [record] = await sql`SELECT status, error_code FROM usage_records WHERE request_id = ${stream.headers.get('x-proxy-request-id')}`;
    expect(record).toMatchObject({ status: 'CANCELLED', errorCode: 'CLIENT_DISCONNECTED_USAGE_UNCONFIRMED' });
    const [held] = await sql<{ reserved: string; inFlight: boolean }[]>`SELECT retail_reserved_cost::text AS reserved, in_flight FROM request_leases
      WHERE api_key_id = ${keyId} AND expires_at > now()`;
    expect(Number(held?.reserved)).toBeGreaterThan(0);
    expect(held?.inFlight).toBe(false);
    const followup = await request('follow-up');
    await followup.text(); expect(followup.status).toBe(200);
    await settled(followup.headers.get('x-proxy-request-id')!);
    expect(seen).toContain('follow-up');
    // The remaining hold still prevents the same money being spent twice.
    await sql`UPDATE api_keys SET credits_total = credits_used + ${held!.reserved}::numeric + 0.000001 WHERE id = ${keyId}`;
    try {
      const insufficient = await request('insufficient-after-cancel');
      expect(insufficient.status).toBe(402);
      expect((await insufficient.json() as { error: { code: string } }).error.code).toBe('INSUFFICIENT_CREDITS');
      expect(seen).not.toContain('insufficient-after-cancel');
    } finally { await sql`UPDATE api_keys SET credits_total = 20 WHERE id = ${keyId}`; }
  });

  it.each([1, 2])('waits for a global slot before acquiring a lease (key concurrency %s, provider concurrency 1)', async limit => {
    await sql`UPDATE api_keys SET concurrency_limit = ${limit} WHERE id = ${keyId}`;
    const name = `overlap-${limit}`, next = `${name}-followup`;
    const first = await request(name, true);
    const pending = request(next);
    try {
      await until(async () => await queued() === 1, 'Follow-up was not queued');
      expect(seen).not.toContain(next);
      const [leases] = await sql`SELECT count(*)::int AS count FROM request_leases WHERE api_key_id = ${keyId} AND in_flight`;
      expect(leases?.count).toBe(1);
    } finally { finish(name); await first.text(); }
    const result = await pending; await result.text(); expect(result.status).toBe(200);
    await settled(result.headers.get('x-proxy-request-id')!);
    expect(seen.filter(input => input === next)).toHaveLength(1);
    expect(await queued()).toBe(0);
    await sql`UPDATE api_keys SET concurrency_limit = 1 WHERE id = ${keyId}`;
  });

  it('bounds the queue and removes disconnected waiters without sending or charging them', async () => {
    const first = await request('queue-held', true);
    const controllers = Array.from({ length: 4 }, () => new AbortController());
    const pending = controllers.map((controller, index) => request(`queued-${index}`, false, controller.signal).catch(() => null));
    try {
      await until(async () => await queued() === 4, 'Queue did not fill');
      const overflow = await request('queue-overflow');
      expect((await overflow.json() as { error: { code: string } }).error.code).toBe('AI_QUEUE_FULL');
      expect(overflow.status).toBe(429); expect(overflow.headers.get('retry-after')).toBe('1');
      controllers[0]!.abort(); expect(await pending[0]).toBeNull();
      await until(async () => await queued() === 3, 'Cancelled waiter was not removed');
      expect(seen).not.toContain('queued-0'); expect(seen).not.toContain('queue-overflow');
      const [leases] = await sql`SELECT count(*)::int AS count FROM request_leases WHERE api_key_id = ${keyId} AND in_flight`;
      expect(leases?.count).toBe(1);
    } finally { finish('queue-held'); await first.text(); }
    for (const response of await Promise.all(pending.slice(1))) {
      expect(response).not.toBeNull(); await response!.text(); expect(response!.status).toBe(200);
      await settled(response!.headers.get('x-proxy-request-id')!);
    }
    expect(await queued()).toBe(0);
  });

  it('returns a retryable 429 after the global wait deadline', async () => {
    const first = await request('timeout-held', true);
    try {
      const response = await request('queue-timeout');
      expect((await response.json() as { error: { code: string } }).error.code).toBe('AI_QUEUE_TIMEOUT');
      expect(response.status).toBe(429); expect(response.headers.get('retry-after')).toBe('1');
      expect(seen).not.toContain('queue-timeout'); expect(await queued()).toBe(0);
    } finally { finish('timeout-held'); await first.text(); }
    await settled(first.headers.get('x-proxy-request-id')!);
  });

  it('checks account access when a queued request is promoted', async () => {
    const first = await request('suspension-held', true);
    const pending = request('suspended-followup');
    try {
      await until(async () => await queued() === 1, 'Follow-up was not queued');
      await sql`UPDATE users SET status = 'SUSPENDED' WHERE id = ${userId}`;
      finish('suspension-held'); await first.text();
      const response = await pending;
      expect((await response.json() as { error: { code: string } }).error.code).toBe('USER_INACTIVE');
      expect(response.status).toBe(403); expect(seen).not.toContain('suspended-followup');
      expect(await queued()).toBe(0);
    } finally {
      await sql`UPDATE users SET status = 'ACTIVE' WHERE id = ${userId}`;
      finish('suspension-held');
      if (!first.bodyUsed) await first.text();
    }
    await settled(first.headers.get('x-proxy-request-id')!);
  });

  it('honors Retry-After without replay when there is no alternate route', async ({ onTestFinished }) => {
    onTestFinished(async () => { await sql`UPDATE upstream_credentials SET routing_retry_at = NULL WHERE id = ${credentialId}`; });
    const response = await request('reject-429');
    expect((await response.json() as { error: { code: string } }).error.code).toBe('MODEL_BUSY');
    expect(response.status).toBe(429); expect(response.headers.get('retry-after')).toBe('3');
    expect(seen.filter(input => input === 'reject-429')).toHaveLength(1);
    const [record] = await sql`SELECT status, retail_cost::text FROM usage_records WHERE request_id = ${response.headers.get('x-proxy-request-id')}`;
    expect(record).toMatchObject({ status: 'FAILED', retailCost: '0.00000000' });
    expect(await queued()).toBe(0);
    const duringCooldown = await request('cooldown');
    expect(duringCooldown.status).toBe(429);
    expect(seen).not.toContain('cooldown');
  });

  it('does not forward an unacceptable upstream media type to the client', async () => {
    const response = await request('unexpected-mime');
    expect(response.status).toBe(502);
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    expect((await response.json() as { error: { code: string } }).error.code).toBe('UPSTREAM_INVALID_RESPONSE');
  });

  it('releases the HTTP slot after a database lock timeout without running or charging the model', async () => {
    const original = config.PROXY_DATABASE_TIMEOUT_MS;
    Object.assign(config, { PROXY_DATABASE_TIMEOUT_MS: 1000 });
    try {
      await sql.begin(async tx => {
        await tx`SELECT id FROM api_keys WHERE id = ${keyId} FOR UPDATE`;
        const [before] = await tx`SELECT credits_used FROM api_keys WHERE id = ${keyId}`;
        const response = await request('db-timeout', false, AbortSignal.timeout(4000));
        expect(response.status).toBe(503);
        expect((await response.json() as { error: { code: string } }).error.code).toBe('MODEL_DATABASE_TIMEOUT');
        expect(seen).not.toContain('db-timeout');
        const [after] = await tx`SELECT credits_used FROM api_keys WHERE id = ${keyId}`;
        expect(after).toEqual(before);
        const [leases] = await tx`SELECT count(*)::int AS count FROM request_leases WHERE api_key_id = ${keyId} AND in_flight`;
        expect(leases?.count).toBe(0);
        expect((await proxyAdmissionSlots.get()).values[0]?.value).toBe(0);
      });
    } finally { Object.assign(config, { PROXY_DATABASE_TIMEOUT_MS: original }); }
    const recovered = await request('db-recovered');
    expect(recovered.status).toBe(200);
    await recovered.text();
  });

  it('cancels a database pool waiter before any SQL starts', async () => {
    const pool = new ModelDatabasePool(1, createModelDatabase);
    try {
      const first = pool.run(1000, async db => db`SELECT pg_sleep(0.25)`);
      let ran = false;
      const second = pool.run(50, async db => {
        ran = true;
        return db`SELECT 1`;
      });
      await expect(second).rejects.toMatchObject({ code: 'MODEL_DATABASE_TIMEOUT' });
      await first;
      expect(ran).toBe(false);
      await expect(pool.run(1000, async db => db`SELECT 1 AS ok`)).resolves.toMatchObject([{ ok: 1 }]);
    } finally { await pool.close(); }
  });

  it('retries the same settlement after a lock timeout and charges a completed stream once', async () => {
    const [before] = await sql`SELECT credits_used::text FROM api_keys WHERE id = ${keyId}`;
    const stream = await request('db-settlement', true);
    expect(stream.status).toBe(200);
    const id = stream.headers.get('x-proxy-request-id')!;
    const drained = stream.text().catch(() => undefined);
    const original = config.PROXY_DATABASE_TIMEOUT_MS;
    Object.assign(config, { PROXY_DATABASE_TIMEOUT_MS: 1000 });
    try {
      await sql.begin(async tx => {
        await tx`SELECT id FROM api_keys WHERE id = ${keyId} FOR UPDATE`;
        finish('db-settlement');
        await delay(1300);
      });
      await drained;
      await settled(id);
      const [record] = await sql`
        SELECT u.status, u.retail_cost > 0 AS charged,
          ak.credits_used = ${before!.creditsUsed}::numeric + u.retail_cost AS charged_once
        FROM usage_records u JOIN api_keys ak ON ak.id = u.api_key_id WHERE u.request_id = ${id}
      `;
      expect(record).toMatchObject({ status: 'SUCCEEDED', charged: true, chargedOnce: true });
      expect(seen.filter(input => input === 'db-settlement')).toHaveLength(1);
    } finally {
      Object.assign(config, { PROXY_DATABASE_TIMEOUT_MS: original });
      finish('db-settlement');
    }
  });

  it('settles an interrupted request only once, preserving its financial hold on repeated finalization', async () => {
    const lease = await acquireLease(sha256(secret), '/v1/responses', {
      model: 'steering-model', buffer: Buffer.from(JSON.stringify(body('accounting-replay'))), upstreamPath: '/v1/responses',
      outputBudget: 100, images: 0, cacheWrite: false, countOnly: false, contentType: 'application/json',
    });
    const result = { usage: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, imageCount: 0, estimated: false },
      status: 'CANCELLED' as const, errorCode: 'CLIENT_DISCONNECTED_USAGE_UNCONFIRMED' };
    await finalizeUsage(lease, 'steering-model', result);
    const held = await sql`SELECT * FROM request_leases WHERE id = ${lease.id}`;
    const balance = await sql`SELECT credits_used FROM api_keys WHERE id = ${keyId}`;
    await finalizeUsage(lease, 'steering-model', result);
    expect(await sql`SELECT * FROM request_leases WHERE id = ${lease.id}`).toEqual(held);
    expect(await sql`SELECT credits_used FROM api_keys WHERE id = ${keyId}`).toEqual(balance);
    expect(held[0]?.inFlight).toBe(false);
  });

  it('releases buffered SSE on disconnect without charging a frame whose usage never arrived', async () => {
    const cancel = new AbortController();
    const stream = await request('buffered-cancel', true, cancel.signal);
    const id = stream.headers.get('x-proxy-request-id')!;
    const buffered = async () => (await sseBufferedBytes.get()).values[0]?.value ?? 0;
    try {
      streams.get('buffered-cancel')!.write(`data: ${'a'.repeat(128 * 1024)}`);
      await until(async () => await buffered() >= 128 * 1024, 'Incomplete SSE frame was not buffered');
    } finally { cancel.abort(); await stream.body?.cancel().catch(() => undefined); }
    await until(async () => await buffered() === 0, 'SSE buffer was not released');
    await settled(id);
    const [record] = await sql`SELECT status, retail_cost::text, error_code FROM usage_records WHERE request_id = ${id}`;
    expect(record).toMatchObject({ status: 'CANCELLED', retailCost: '0.00000000', errorCode: 'CLIENT_DISCONNECTED_USAGE_UNCONFIRMED' });
  });
});
