import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '../db/index.js';
import { metricsRegistry, metricsRoutes } from './metrics.js';

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('monitoring aggregates', () => {
  const pool = randomUUID(), credential = randomUUID(), user = randomUUID(), product = randomUUID();
  const slug = `metrics-${pool}`;
  const keyIds = [randomUUID(), randomUUID()], orderIds = [randomUUID(), randomUUID()];
  let app: FastifyInstance;

  beforeAll(async () => {
    await sql`INSERT INTO users (id, email, password_hash) VALUES (${user}, ${`${user}@example.test`}, 'unused')`;
    await sql`INSERT INTO upstream_pools (id, name, slug, base_url)
      VALUES (${pool}, 'Monitoring fixture', ${slug}, 'https://provider.invalid')`;
    await sql`INSERT INTO upstream_credentials (id, pool_id, label, encrypted_key, key_hint)
      VALUES (${credential}, ${pool}, 'Monitoring fixture', 'private-provider-secret', 'private-provider-hint')`;
    await sql`INSERT INTO products (id, pool_id, name, slug, wholesale_credits, currency)
      VALUES (${product}, ${pool}, 'Monitoring fixture', ${`metrics-${product}`}, 10, 'USDT')`;
    for (let i = 0; i < keyIds.length; i++) {
      await sql`INSERT INTO orders (id, user_id, product_id, upstream_credential_id, pool_id, payment_provider, status,
        currency, amount, credit_amount, price_markup, wholesale_credits, reserved_until, grant_label, grant_concurrency_limit)
        VALUES (${orderIds[i]!}, ${user}, ${product}, ${credential}, ${pool}, 'mock', 'FULFILLED',
          'USDT', 20, 20, 2, 10, now(), 'Monitoring fixture', 2)`;
      await sql`INSERT INTO api_keys (id, user_id, product_id, order_id, upstream_credential_id,
        key_hash, encrypted_key, key_hint, label, credits_total, status)
        VALUES (${keyIds[i]!}, ${user}, ${product}, ${orderIds[i]!}, ${credential}, ${randomUUID()},
          'private-customer-secret', 'private-customer-hint', 'Monitoring fixture', 20, ${i === 0 ? 'ACTIVE' : 'REVOKED'})`;
    }
    await sql`INSERT INTO request_leases (api_key_id, upstream_credential_id, expires_at, in_flight, retail_reserved_cost) VALUES
      (${keyIds[0]!}, ${credential}, now() + interval '1 hour', true, 1.25),
      (${keyIds[0]!}, ${credential}, now() + interval '1 hour', true, 0.75),
      (${keyIds[1]!}, ${credential}, now() + interval '1 hour', false, 0.5),
      (${keyIds[0]!}, ${credential}, now() - interval '1 hour', true, 20)`;
    app = Fastify();
    await metricsRoutes(app);
    app.get('/v1/monitoring-fixture/:id', { preHandler: async (_request, reply) => reply.code(429).send({}) }, async () => ({}));
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await sql`DELETE FROM api_keys WHERE id IN ${sql(keyIds)}`;
    await sql`DELETE FROM orders WHERE id IN ${sql(orderIds)}`;
    await sql`DELETE FROM products WHERE id = ${product}`;
    await sql`DELETE FROM upstream_pools WHERE id = ${pool}`;
    await sql`DELETE FROM users WHERE id = ${user}`;
  });

  async function scrape() {
    const response = await app.inject('/metrics');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    for (const secret of [...keyIds, user, 'private-provider-secret', 'private-provider-hint', 'private-customer-secret', 'private-customer-hint']) {
      expect(response.body).not.toContain(secret);
    }
    return response.body;
  }

  it('counts distinct busy keys, separates execution from holds, and excludes expired reservations', async () => {
    const body = await scrape();
    expect(body).toContain(`proxiapp_customer_keys{provider="${slug}",status="ACTIVE"} 1`);
    expect(body).toContain(`proxiapp_customer_keys{provider="${slug}",status="REVOKED"} 1`);
    expect(body).toContain(`proxiapp_busy_customer_keys{provider="${slug}"} 1`);
    expect(body).toContain(`proxiapp_key_request_leases{provider="${slug}",state="active"} 2`);
    expect(body).toContain(`proxiapp_key_request_leases{provider="${slug}",state="held"} 1`);
    expect(body).toContain(`proxiapp_key_request_leases{provider="${slug}",state="expired"} 1`);
    expect(body).toContain(`proxiapp_customer_reserved_credits_usdt{provider="${slug}"} 2.5`);
  });

  it('clears stale series and returns zero after requests complete', async () => {
    await sql`DELETE FROM request_leases WHERE upstream_credential_id = ${credential}`;
    await sql`UPDATE api_keys SET status = 'REVOKED' WHERE id = ${keyIds[0]!}`;
    const body = await scrape();
    expect(body).not.toContain(`proxiapp_customer_keys{provider="${slug}",status="ACTIVE"}`);
    expect(body).toContain(`proxiapp_customer_keys{provider="${slug}",status="REVOKED"} 2`);
    expect(body).toContain(`proxiapp_busy_customer_keys{provider="${slug}"} 0`);
    expect(body).toContain(`proxiapp_key_request_leases{provider="${slug}",state="active"} 0`);
    expect(body).toContain(`proxiapp_customer_reserved_credits_usdt{provider="${slug}"} 0`);
  });

  it('counts early 429 responses using a route template instead of private URL parameters', async () => {
    for (const id of keyIds) expect((await app.inject(`/v1/monitoring-fixture/${id}`)).statusCode).toBe(429);
    await scrape();
    const metric = await metricsRegistry.getSingleMetric('proxiapp_model_http_requests_total')!.get();
    expect(metric.values).toContainEqual(expect.objectContaining({ value: 2,
      labels: { method: 'GET', route: '/v1/monitoring-fixture/:id', status: '429' } }));
  });
});
