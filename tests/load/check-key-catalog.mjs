import assert from 'node:assert/strict';
import { emailFor, models } from './fixtures.mjs';

if (process.env.DATABASE_URL !== 'postgres://ksapi_load:load-db-only@postgres:5432/ksapi_load') {
  throw new Error('Use this check with the isolated ksapi-load database');
}
const { closeDatabase, sql } = await import('/app/apps/api/dist/db/index.js');
const { customerKeys } = await import('/app/apps/api/dist/services/customer-keys.js');
const includePlans = process.argv.includes('--plans');

// Original GET /api/keys projection and planner input for differential checks.
const legacy = `
  SELECT ak.id, ak.label, ak.key_hint, ak.status, ak.credits_total::text, ak.credits_used::text, ak.currency,
    COALESCE((SELECT sum(l.retail_reserved_cost) FROM request_leases l WHERE l.api_key_id = ak.id AND l.expires_at > now()), 0)::text AS reserved_credits,
    ak.concurrency_limit, ak.expires_at, ak.last_used_at, ak.created_at,
    (o.payment_provider = 'mock' OR COALESCE(o.metadata->>'testPayment' = 'true', false)) AS test_key,
    o.payment_provider = 'admin_grant' AS trial_key,
    ARRAY(
      SELECT p.id FROM products p JOIN upstream_pools up ON up.id = p.pool_id
      WHERE p.pool_id = o.pool_id AND p.active AND up.active AND p.duration_days IS NULL
        AND ak.status IN ('ACTIVE', 'EXHAUSTED') AND ak.expires_at IS NULL
        AND o.payment_provider <> 'admin_grant'
    ) AS top_up_product_ids,
    ARRAY(SELECT DISTINCT m.model FROM usable_key_models m WHERE m.api_key_id = ak.id ORDER BY m.model) AS models,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('model', m.model, 'protocol', m.protocol, 'mediaOptions', r.media_options) ORDER BY m.model, m.protocol)
      FROM usable_key_models m JOIN public_pool_models r ON r.root_pool_id = o.pool_id AND r.model = m.model AND r.protocol = m.protocol
      WHERE m.api_key_id = ak.id), '[]'::jsonb) AS model_options
  FROM api_keys ak JOIN orders o ON o.id = ak.order_id
  WHERE ak.user_id = $1::uuid
  ORDER BY ak.created_at DESC`;

const rollback = Symbol('rollback benchmark fixtures');
const summaryFields = ({ models: _models, modelOptions: _options, ...key }) => key;
const normalized = keys => keys.map(({ topUpProductIds, ...key }) =>
  ({ ...key, topUpProductIds: [...topUpProductIds].sort() })).sort((a, b) => a.id.localeCompare(b.id));

try {
  const [buyer, peer] = await sql`
    SELECT u.id AS user_id, k.id AS key_id, k.order_id, k.upstream_credential_id
    FROM users u JOIN api_keys k ON k.user_id = u.id
    WHERE u.email IN (${emailFor(1024)}, ${emailFor(1025)}) ORDER BY u.email
  `;
  assert(buyer && peer && buyer.userId !== peer.userId, 'Expected one seeded key for each test buyer');

  const { string: full } = await customerKeys(buyer.userId, true).describe();
  const { string: summary } = await customerKeys(buyer.userId, false).describe();
  const { string: detail } = await customerKeys(buyer.userId, true, buyer.keyId).describe();

  await sql.begin(async db => {
    await db`SET LOCAL statement_timeout = '20s'`;
    await db`SET LOCAL track_io_timing = on`;
    await db`UPDATE upstream_credentials SET catalog_valid_until = now() + interval '10 minutes'
      WHERE label LIKE 'load-upstream-%' AND catalog_valid_until <= now()`;

    async function compare(tx, owner) {
      const before = await tx.unsafe(legacy, [owner.userId]);
      const after = await tx.unsafe(full, [owner.userId]);
      const short = await tx.unsafe(summary, [owner.userId]);
      assert.deepEqual(normalized(after), normalized(before));
      assert.deepEqual(normalized(short), normalized(before.map(summaryFields)));
      const [scoped] = await tx.unsafe(detail, [owner.userId, owner.keyId]);
      assert.deepEqual(scoped, before.find(key => key.id === owner.keyId));
      return after.find(key => key.id === owner.keyId);
    }

    async function sample(name, checks) {
      try {
        await db.savepoint(async tx => {
          await checks(tx);
          throw rollback;
        });
      } catch (error) {
        if (error !== rollback) throw error;
      }
      console.log(JSON.stringify({ equivalent: name }));
    }

    await sample('two independent owners and foreign key', async tx => {
      const key = await compare(tx, buyer);
      assert.deepEqual(key.models, Object.values(models).sort());
      await compare(tx, peer);
      assert.equal((await tx.unsafe(detail, [peer.userId, buyer.keyId])).length, 0);
    });

    await sample('multiple keys in a single response', async tx => {
      await tx`UPDATE api_keys SET user_id = ${buyer.userId} WHERE id = ${peer.keyId}`;
      await tx`UPDATE orders SET user_id = ${buyer.userId} WHERE id = ${peer.orderId}`;
      await compare(tx, buyer);
      assert.equal((await tx.unsafe(full, [buyer.userId])).length, 2);
    });

    await sample('finite slots, existing assignment, no assignment and free capacity', async tx => {
      await tx`SET LOCAL proxykey.upstream_key_slot_limit = '2'`;
      assert((await compare(tx, buyer)).models.includes(models.ANTHROPIC));
      await tx`DELETE FROM api_key_channel_assignments WHERE api_key_id = ${buyer.keyId}
        AND pool_id = (SELECT id FROM upstream_pools WHERE slug = 'load-anthropic')`;
      assert(!(await compare(tx, buyer)).models.includes(models.ANTHROPIC));
      await tx`SET LOCAL proxykey.upstream_key_slot_limit = '1000'`;
      assert((await compare(tx, buyer)).models.includes(models.ANTHROPIC));
    });

    await sample('credential freshness, provider budget and inactive pool', async tx => {
      await tx`UPDATE upstream_credentials SET catalog_valid_until = now() - interval '1 minute'
        WHERE pool_id = (SELECT id FROM upstream_pools WHERE slug = 'load-gemini')`;
      await tx`UPDATE upstream_credentials SET spend_limit = spend_used
        WHERE pool_id = (SELECT id FROM upstream_pools WHERE slug = 'load-anthropic')`;
      await tx`UPDATE upstream_pools SET active = false WHERE slug = 'load-images'`;
      const { models: available } = await compare(tx, buyer);
      assert(!available.includes(models.GEMINI) && !available.includes(models.ANTHROPIC) && !available.includes(models.IMAGES));
    });

    await sample('paused, revoked, expired and depleted key', async tx => {
      for (const status of ['PAUSED', 'REVOKED', 'EXHAUSTED']) {
        await tx`UPDATE api_keys SET status = ${status} WHERE id = ${buyer.keyId}`;
        assert.deepEqual((await compare(tx, buyer)).models, []);
      }
      await tx`UPDATE api_keys SET status = 'ACTIVE', expires_at = now() - interval '1 minute' WHERE id = ${buyer.keyId}`;
      assert.deepEqual((await compare(tx, buyer)).modelOptions, []);
      await tx`UPDATE api_keys SET expires_at = NULL, credits_used = credits_total WHERE id = ${buyer.keyId}`;
      assert.deepEqual((await compare(tx, buyer)).models, []);
    });

    await sample('test-only channel and payment gates', async tx => {
      await tx`UPDATE upstream_credentials SET test_only = true
        WHERE pool_id = (SELECT id FROM upstream_pools WHERE slug = 'load-images')`;
      await tx`SET LOCAL proxykey.allow_test_upstreams = 'on'`;
      assert((await compare(tx, buyer)).models.includes(models.IMAGES));
      await tx`UPDATE orders SET payment_provider = 'nowpayments' WHERE id = ${peer.orderId}`;
      assert(!(await compare(tx, peer)).models.includes(models.IMAGES));
      await tx`SET LOCAL proxykey.allow_test_upstreams = 'off'`;
      assert(!(await compare(tx, buyer)).models.includes(models.IMAGES));
    });

    await sample('live and unconfirmed financial holds, expired reserve excluded', async tx => {
      await tx`INSERT INTO request_leases (api_key_id, upstream_credential_id, expires_at, retail_reserved_cost, in_flight)
        VALUES (${buyer.keyId}, ${buyer.upstreamCredentialId}, now() + interval '1 minute', 1.25, true),
          (${buyer.keyId}, ${buyer.upstreamCredentialId}, now() + interval '1 minute', 2.50, false),
          (${buyer.keyId}, ${buyer.upstreamCredentialId}, now() - interval '1 minute', 8, false)`;
      assert.equal(Number((await compare(tx, buyer)).reservedCredits), 3.75);
    });

    await sample('pending order consumes slot; fallback cannot exceed public price', async tx => {
      await tx`SET LOCAL proxykey.upstream_key_slot_limit = '1'`;
      const [{ id: pool }] = await tx`INSERT INTO upstream_pools (name, slug, base_url, protocol, parent_pool_id, routing_priority)
        SELECT 'Bench fallback', 'bench-fallback', base_url, protocol, id, 100 FROM upstream_pools WHERE slug = 'load-openai' RETURNING id`;
      await tx`INSERT INTO model_rates (pool_id, model, input_per_million, output_per_million)
        VALUES (${pool}, ${models.OPENAI}, 0.5, 1)`;
      const [{ id: credential }] = await tx`INSERT INTO upstream_credentials
        (pool_id, label, encrypted_key, key_hint, key_fingerprint, status, available_models, catalog_valid_until)
        VALUES (${pool}, 'Bench fallback', 'test-only', 'bench', 'bench-fallback', 'ACTIVE',
          ARRAY[${models.OPENAI}::text], now() + interval '10 minutes') RETURNING id`;
      assert((await compare(tx, buyer)).models.includes(models.OPENAI));
      await tx`INSERT INTO orders (user_id, product_id, upstream_credential_id, payment_provider, currency, amount,
        credit_amount, price_markup, wholesale_credits, reserved_until, pool_id, grant_label, grant_concurrency_limit)
        SELECT user_id, product_id, ${credential}, payment_provider, currency, amount,
          credit_amount, price_markup, wholesale_credits, now() + interval '10 minutes', pool_id, grant_label, grant_concurrency_limit
        FROM orders WHERE id = ${peer.orderId}`;
      assert(!(await compare(tx, buyer)).models.includes(models.OPENAI));
      await tx`SET LOCAL proxykey.upstream_key_slot_limit = '2'`;
      await tx`UPDATE api_keys SET upstream_credential_id = ${credential} WHERE id = ${peer.keyId}`;
      await tx`UPDATE orders SET top_up_key_id = ${peer.keyId}
        WHERE upstream_credential_id = ${credential} AND status = 'PENDING'`;
      // The assignment and its pending top-up occupy one slot together.
      assert((await compare(tx, buyer)).models.includes(models.OPENAI));
      await tx`SET LOCAL proxykey.upstream_key_slot_limit = '1'`;
      await tx`UPDATE model_rates SET input_per_million = 2, output_per_million = 3 WHERE pool_id = ${pool}`;
      assert((await compare(tx, buyer)).models.includes(models.OPENAI));
    });

    for (const limit of ['0', '2']) {
      await db`SELECT set_config('proxykey.upstream_key_slot_limit', ${limit}, true)`;
      for (const [variant, query] of [['legacy', legacy], ['summary', summary], ['full', full], ['one_key', detail]]) {
        for (let iteration = 0; iteration < 4; iteration++) {
          const [row] = await db.unsafe(`EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON) ${query}`,
            variant === 'one_key' ? [buyer.userId, buyer.keyId] : [buyer.userId]);
          const [plan] = Object.values(row)[0];
          if (iteration === 0) continue;
          console.log(JSON.stringify({ variant, limit, iteration,
            planningMs: plan['Planning Time'], executionMs: plan['Execution Time'],
            hit: plan.Plan['Shared Hit Blocks'], read: plan.Plan['Shared Read Blocks'],
            tempWritten: plan.Plan['Temp Written Blocks'], ...(includePlans && { plan }) }));
        }
      }
    }
    throw rollback;
  }).catch(error => { if (error !== rollback) throw error; });
} finally {
  await closeDatabase();
}
