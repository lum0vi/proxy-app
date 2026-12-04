import { checkoutProduct, emailFor, keyCount, keyFor, models, password, sessionFor } from './fixtures.mjs';

if (process.env.DATABASE_URL !== 'postgres://ksapi_load:load-db-only@postgres:5432/ksapi_load'
  || process.env.NODE_ENV !== 'development' || process.env.UPSTREAM_BASE_URL !== 'http://mock:8081') {
  throw new Error('Seed requires the isolated load-test Compose configuration');
}
const { closeDatabase, sql } = await import('/app/apps/api/dist/db/index.js');
const { encryptSecret, hashPassword, sha256, upstreamKeyFingerprint } = await import('/app/apps/api/dist/lib/crypto.js');
const shards = Number(process.env.KSAPI_LOAD_CREDENTIAL_SHARDS);
if (!Number.isInteger(shards) || shards < 1 || shards > 32) throw new Error('Set credential shards from 1 to 32');

try {
  await sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(18080)`;
    const [{ credentials: existing }] = await tx`
      SELECT count(*)::int AS credentials FROM upstream_credentials uc JOIN upstream_pools p ON p.id = uc.pool_id
      WHERE p.slug = 'load-openai'
    `;
    if (existing) {
      if (existing !== shards) throw new Error('Use a fresh load volume to change sharding');
      return;
    }

    async function channel(protocol, parent = null, slug = `load-${protocol.toLowerCase().replaceAll('_', '-')}`) {
      const model = models[protocol];
      const [{ id }] = await tx`
        INSERT INTO upstream_pools (name, slug, base_url, protocol, parent_pool_id, credential_capacity)
        VALUES (${slug}, ${slug}, 'http://mock:8081', ${protocol}, ${parent}, ${keyCount}) RETURNING id
      `;
      await tx`
        INSERT INTO model_rates (pool_id, model, input_per_million, output_per_million, per_request, per_second, media_options)
        VALUES (${id}, ${model}, 1, 2, ${protocol === 'IMAGES' ? 0.01 : 0}, ${protocol === 'VIDEOS' ? 0.01 : 0},
          ${tx.json(protocol === 'IMAGES' ? { operations: ['edit'] } : protocol === 'VIDEOS' ? { seconds: [4, 8] } : {})})
      `;
      const credentials = await tx`INSERT INTO upstream_credentials ${tx(Array.from({ length: parent || slug === 'load-openai' ? shards : 2 }, (_, index) => {
        const key = `load-upstream-${slug}-${index}`;
        return { pool_id: id, label: key, encrypted_key: encryptSecret(key), key_hint: 'load', status: 'ACTIVE',
          max_concurrency: 4096, key_fingerprint: upstreamKeyFingerprint(key),
          available_models: [model], catalog_valid_until: new Date(Date.now() + 86_400_000), test_only: false };
      }))} RETURNING id`;
      return { id, credentials };
    }

    const root = await channel('OPENAI');
    const linked = [];
    for (const protocol of Object.keys(models).filter(protocol => protocol !== 'OPENAI')) {
      linked.push(await channel(protocol, root.id));
    }
    const commerce = await channel('OPENAI', null, 'load-checkout');
    await tx`
      INSERT INTO products (id, pool_id, name, slug, wholesale_credits, currency, concurrency_limit)
      VALUES (${checkoutProduct}, ${commerce.id}, 'Synthetic checkout', 'load-checkout', 10, 'USDT', 16)
    `;
    const [{ id: product }] = await tx`
      INSERT INTO products (pool_id, name, slug, wholesale_credits, currency, concurrency_limit)
      VALUES (${root.id}, 'Synthetic balance', 'load-balance', 10000000, 'USDT', 16) RETURNING id
    `;

    const passwordHash = await hashPassword(password);
    for (let offset = 0; offset < keyCount; offset += 64) {
      const rows = Array.from({ length: 64 }, (_, position) => {
        const index = offset + position;
        return { index, email: emailFor(index), password_hash: passwordHash, name: `Load buyer ${index}` };
      });
      const buyers = await tx`INSERT INTO users ${tx(rows, 'email', 'password_hash', 'name')} RETURNING id, email::text`;
      const byEmail = new Map(buyers.map(buyer => [buyer.email, buyer.id]));
      const orders = await tx`INSERT INTO orders ${tx(rows.map(({ index, email }) => ({
        user_id: byEmail.get(email), product_id: product, upstream_credential_id: root.credentials[index % shards].id,
        payment_provider: 'mock', status: 'FULFILLED', currency: 'USDT', amount: 10000000, credit_amount: 10000000,
        price_markup: 1, wholesale_credits: 10000000, reserved_until: new Date(), pool_id: root.id,
        grant_label: 'Load key', grant_concurrency_limit: 16, paid_at: new Date(), fulfilled_at: new Date(),
      })))} RETURNING id, user_id`;
      const byBuyer = new Map(orders.map(order => [order.userId, order.id]));
      await tx`INSERT INTO sessions ${tx(rows.map(({ index, email }) => ({
        user_id: byEmail.get(email), token_hash: sha256(`${process.env.SESSION_SECRET}:${sessionFor(index)}`),
        expires_at: new Date(Date.now() + 30 * 86_400_000),
      })))}`;
      const keys = await tx`INSERT INTO api_keys ${tx(rows.map(({ index, email }) => {
        const key = keyFor(index);
        const user = byEmail.get(email);
        return { user_id: user, product_id: product, order_id: byBuyer.get(user),
          upstream_credential_id: root.credentials[index % shards].id, key_hash: sha256(key),
          encrypted_key: encryptSecret(key), key_hint: 'load', label: 'Load key', credits_total: 10000000, concurrency_limit: 16 };
      }))} RETURNING id, user_id`;
      const keyByBuyer = new Map(keys.map(key => [key.userId, key.id]));
      await tx`INSERT INTO api_key_channel_assignments ${tx(rows.flatMap(({ index, email }) => linked.map(pool => ({
        api_key_id: keyByBuyer.get(byEmail.get(email)), pool_id: pool.id, upstream_credential_id: pool.credentials[index % shards].id,
      }))))}`;
    }
    console.log(`Seeded ${keyCount} funded synthetic accounts, ${shards} mock credentials per model channel`);
  });
} finally {
  await closeDatabase();
}
