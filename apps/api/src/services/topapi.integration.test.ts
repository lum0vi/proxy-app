import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { acquireLease, finalizeUsage, emptyUsage } from '../proxy/accounting.js';
import { balanceUsd } from './balance-api.js';
import { disconnectBalance } from './balance-sources.js';
import { decryptSecret, sha256 } from '../lib/crypto.js';
import { syncTopApi } from './topapi.js';
import { providerBalanceStatus } from './provider-balances.js';
import { topApiPlan, topApiOrigin } from './topapi-catalog.js';
import { calculateUsageCost } from './pricing.js';

const ratio = { 'Codex福利【不降智】': 0.01, 'CC kiro': 0.01, 'CC Max': 0.16, 'Gemini福利': 0.1, '夯爆了【图】': 0.1 };
const aliases: Record<string, string> = { 'Codex福利【不降智】': 'Codex福利' };
const groups = Object.fromEntries(Object.entries(ratio).map(([label, ratio]) => [aliases[label] ?? label, { ratio }]));
const gpt = { model_name: 'gpt-test', model_ratio: 2, completion_ratio: 8, quota_type: 0, model_price: 0,
  supported_endpoint_types: ['openai-response'], enable_groups: ['Codex福利【不降智】'], billing_mode: 'tiered_expr',
  billing_expr: 'len <= 272000 ? tier("standard", p * 2 + c * 10 + cr * 0.1 + cc * 2.5 + cc1h * 2.5) : tier("long", p * 4 + c * 15 + cr * 0.2 + cc * 5 + cc1h * 5)' };
const base = { model_ratio: 2.5, completion_ratio: 5, cache_ratio: 0.1, quota_type: 0, model_price: 0 };
const data = [
  gpt,
  { ...base, model_name:'claude-test', supported_endpoint_types:['anthropic','openai'], enable_groups:['CC Max','CC kiro'] },
  { ...base, model_name:'gemini-test', supported_endpoint_types:['openai'], enable_groups:['Gemini福利'] },
  { ...base, model_name:'nano-banana-2.1', quota_type:1, model_price:0.15, supported_endpoint_types:['openai'], enable_groups:['夯爆了【图】'] },
];
const prices = { success: true, data, group_ratio:ratio, group_aliases:aliases };
const models = data.map(m => m.model_name);

describe('TopAPI account pricing', () => {
  it('resolves group aliases, protocols, cache, image and distinct long-context prices', () => {
    const plan = topApiPlan(prices, models, groups);
    expect(plan).toHaveLength(4);
    expect(plan.find(p => p.group === 'CC kiro')?.rates[0]).toMatchObject({
      input:'0.05000000', cached:'0.00500000', output:'0.25000000' });
    expect(plan.find(p => p.group === 'Gemini福利')?.protocol).toBe('OPENAI_CHAT');
    expect(plan.find(p => p.protocol === 'IMAGES')?.rates[0]?.perRequest).toBe('0.01500000');
    const rate = plan.find(p => p.group === 'Codex福利')!.rates[0]!;
    expect(rate).toMatchObject({ threshold:272000, inputMultiplier:'2', outputMultiplier:'1.5', responsesOnly:true });
    expect(calculateUsageCost({inputTokens:300000, outputTokens:10000, cachedInputTokens:0, imageCount:0, perRequest:0,
      inputPerMillion:rate.input, cachedInputPerMillion:rate.cached, outputPerMillion:rate.output, longContextThreshold:rate.threshold,
      longContextMultiplier:rate.inputMultiplier, longOutputMultiplier:rate.outputMultiplier }).toString()).toBe('0.0135');
  });
  it('checks the account identity and stops routing a disabled account with leftover funds', () => {
    const source = { adapter: 'newapi' as const, origin: topApiOrigin, remoteUserId: '23', endpoint: '/api/user/self',
      authType: 'bearer' as const, unitsPerUsd: '500000', fieldPath: 'data.quota' };
    const snapshot = { id: 23, status: 1, quota: 1500000 };
    expect(balanceUsd(source, { data: snapshot })).toBe('3.00000000');
    expect(balanceUsd(source, { data: { ...snapshot, status: 2 } })).toBe('0.00000000');
    expect(() => balanceUsd(source, { data: { ...snapshot, id: 24 } })).toThrow('BALANCE_INVALID_RESPONSE');
  });
  it('rejects unknown formulas, inconsistent ratios, missing rates and undeclared models', () => {
    expect(() => topApiPlan({ ...prices, data: [{...gpt, billing_expr:'p * 0 + fetch()'}] }, ['gpt-test'], groups)).toThrow();
    expect(() => topApiPlan(prices, models, {...groups, 'Codex福利': {ratio:0.95}})).toThrow();
    expect(() => topApiPlan(prices, [...models, 'other'], groups)).toThrow('TOPAPI_INCOMPLETE_PRICING');
    expect(topApiPlan(prices, ['gpt-test'], groups)).toHaveLength(1);
  });
});

// Run the real router and ledger in a rolled-back transaction. All remote
// calls above the admission layer use the in-memory provider below.
async function checkMetering() {
  const done = new Error('test rollback');
  await expect(sql.begin(async tx => {
    const [channel] = await tx`SELECT uc.id, p.parent_pool_id AS root FROM upstream_pools p
      JOIN upstream_credentials uc ON p.id=uc.pool_id WHERE p.slug = 'topapi-codex'`;
    const id = randomUUID();
    await tx`INSERT INTO products(id, pool_id, name, slug, wholesale_credits, concurrency_limit)
      VALUES (${id}, ${channel!.root}, 'Trial', ${id}, 10, 4)`;
    await tx`INSERT INTO users (id, email, password_hash) VALUES (${id}, ${id + '@example.test'}, 'unused')`;
    await tx`INSERT INTO orders (id, user_id, product_id, pool_id, upstream_credential_id, payment_provider,
      status, currency, amount, credit_amount, price_markup, wholesale_credits, reserved_until, grant_label, grant_concurrency_limit)
      VALUES (${id}, ${id}, ${id}, ${channel!.root}, ${channel!.id}, 'stripe', 'FULFILLED', 'USD', 20, 20, 2, 10, now(), 'Test', 4)`;
    await tx`INSERT INTO api_keys (id, user_id, product_id, order_id, upstream_credential_id, key_hash,
      encrypted_key, key_hint, label, credits_total, concurrency_limit)
      VALUES (${id}, ${id}, ${id}, ${id}, ${channel!.id}, ${sha256(id)}, 'unused', 'masked', 'Test', 20, 4)`;
    const catalog = await tx`SELECT model FROM key_model_catalog(ARRAY[${id}::uuid])`;
    expect(catalog.map(row => row.model)).toEqual(expect.arrayContaining(models));
    const input = {
      model: 'gpt-test', buffer: Buffer.alloc(900_000), upstreamPath: '/v1/responses', outputBudget: 10_000,
      images: 0, cacheWrite: false, countOnly: false, contentType: 'application/json',
    };
    await expect(acquireLease(sha256(id), '/v1/chat/completions', input, tx)).rejects.toMatchObject({ statusCode: 404 });
    const lease = await acquireLease(sha256(id), '/v1/responses', input, tx);
    const [hold] = await tx`SELECT provider_account, reserved_cost::text, retail_reserved_cost::text
      FROM request_leases WHERE id = ${lease.id}`;
    expect(hold).toMatchObject({ providerAccount: 'topapi', reservedCost: '0.01350000', retailReservedCost: '0.02700000' });
    const image = { ...input, model: 'nano-banana-2.1', upstreamPath: '/v1/images/generations', media: {}, images: 2, outputBudget: 0 };
    await expect(acquireLease(sha256(id), image.upstreamPath, image, tx)).rejects.toMatchObject({ code: 'UNPRICED_MEDIA_OPTION' });
    // The second channel also sees the first channel's reservation.
    await tx`UPDATE provider_balances SET balance_usd = 0.02 WHERE provider = 'topapi'`;
    await expect(acquireLease(sha256(id), image.upstreamPath, { ...image, images: 1 }, tx)).rejects.toMatchObject({ statusCode: 503 });
    await finalizeUsage(lease, input.model, { usage: { ...emptyUsage, inputTokens: 300000, outputTokens: 10000 }, status: 'SUCCEEDED' }, tx);
    const [account] = await tx`SELECT debited_since_check::text FROM provider_balances WHERE provider='topapi'`;
    expect(account?.debitedSinceCheck).toBe('0.01350000');
    const [key] = await tx`SELECT credits_used::text FROM api_keys WHERE id=${id}`;
    expect(key?.creditsUsed).toBe('0.02700000');
    throw done;
  })).rejects.toBe(done);
}

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;
integration('TopAPI installation', () => {
  it('previews without issuing keys, resumes safely, verifies all catalogs and shares one funded balance', async () => {
    const env = { TOPAPI_USER_ID: '99', TOPAPI_ACCESS_TOKEN: randomUUID() };
    const tokens: { id: number; name:string; model_limits: string; key:string }[] = [];
    let balance = 0;
    let broken = true;
    const remote: typeof fetch = async (target, options) => {
      const url = new URL(String(target));
      expect(url.origin).toBe(topApiOrigin);
      expect(options?.redirect).toBe('error');
      const headers = new Headers(options?.headers);
      const ok = (data: unknown) => Response.json({success:true, data});
      if (url.pathname === '/v1/models') {
        const token = tokens.find(t => 'Bearer sk-' + t.key === headers.get('authorization'));
        expect(token).toBeDefined();
        expect(headers.has('new-api-user')).toBe(false);
        return ok(broken ? [] : token!.model_limits.split(',').map(id => ({id})));
      }
      expect(headers.get('authorization')).toBe('Bearer ' + env.TOPAPI_ACCESS_TOKEN);
      expect(headers.get('new-api-user')).toBe('99');
      switch (url.pathname) {
        case '/api/user/self': return ok({id:99, status:1, quota:balance});
        case '/api/status': return ok({quota_per_unit:500000, quota_display_type:'USD'});
        case '/api/pricing': return Response.json(prices);
        case '/api/user/models': return ok(models);
        case '/api/user/self/groups': return ok(groups);
        case '/api/token/':
          if (options?.method === 'POST') {
            const row = JSON.parse(String(options.body));
            expect(row).toMatchObject({model_limits_enabled:true,cross_group_retry:false,unlimited_quota:true,expired_time:-1});
            tokens.push({...row,id:tokens.length+1,user_id:99,key:randomUUID(),status:1});
            return ok(null);
          }
          return ok({total:tokens.length,items:tokens});
        default: {
          const key = /^\/api\/token\/(\d+)\/key$/.exec(url.pathname);
          if (!key) throw Error('Unexpected request');
          return ok({key:tokens[Number(key[1])-1]!.key});
        }
      }
    };
    const slugs = topApiPlan(prices,models,groups).map(c=>c.slug);
    const installed = () => sql`SELECT * FROM upstream_pools WHERE slug IN ${sql(slugs)}`;
    expect(await installed()).toHaveLength(0);
    expect(await sql`SELECT 1 FROM provider_balances WHERE provider = 'topapi'`).toHaveLength(0);
    const rootId = randomUUID();
    try {
      await sql`INSERT INTO upstream_pools (id, name, slug, base_url, credential_capacity)
        VALUES (${rootId}, 'Root', ${config.DEFAULT_UPSTREAM_SLUG}, 'https://test.example', 2) ON CONFLICT DO NOTHING`;
      await syncTopApi('preview', env, remote);
      await expect(syncTopApi('import', env, remote)).rejects.toThrow('TOPAPI_KEYS_MISSING');
      expect(tokens).toHaveLength(0);
      await expect(syncTopApi('provision', env, remote)).rejects.toThrow('TOPAPI_INCOMPLETE_CATALOG');
      expect(await installed()).toHaveLength(0);
      broken = false;
      const first = tokens[0]!;
      const limits = first.model_limits;
      first.model_limits += ',unauthorized';
      await expect(syncTopApi('provision', env, remote)).rejects.toThrow('TOPAPI_KEY_CONFLICT');
      expect(await installed()).toHaveLength(0);
      first.model_limits = limits;
      const result = await syncTopApi('provision', env, remote);
      expect(result).toMatchObject({created:0, verified:4, models:4, balanceUsd:'0.00000000'});
      expect(await installed()).toHaveLength(4);
      const live = () => sql`SELECT v.id FROM verified_upstream_credentials v WHERE provider_slug IN ${sql(slugs)}`;
      expect(await live()).toHaveLength(0);
      balance = 750000;
      await syncTopApi('import', env, remote);
      expect(await live()).toHaveLength(4);
      const details = (await providerBalanceStatus()).find(r => r.provider === 'topapi');
      expect(details).toMatchObject({availableUsd:'1.50000000', poolSlugs:slugs.slice().sort(), enabled:true});
      await checkMetering();
      await expect(disconnectBalance(details!.sourceId!)).rejects.toMatchObject({code: 'BALANCE_IN_USE'});
      const [row] = await sql`SELECT encrypted_token FROM provider_balance_sources WHERE provider='topapi'`;
      expect(decryptSecret(row!.encryptedToken)).toBe(env.TOPAPI_ACCESS_TOKEN);
      expect(JSON.stringify({details,result})).not.toContain(env.TOPAPI_ACCESS_TOKEN);
      expect(tokens).toHaveLength(4);
      const [sample] = await sql`SELECT long_output_multiplier::text, responses_only FROM routable_pool_models r
        JOIN upstream_pools p ON r.pool_id=p.id WHERE p.slug = 'topapi-codex' AND r.model='gpt-test'`;
      expect(sample).toMatchObject({longOutputMultiplier:'1.5000',responsesOnly:true});
    } finally {
      await sql`DELETE FROM upstream_pools WHERE slug IN ${sql(slugs)} OR id=${rootId}`;
      await sql`DELETE FROM provider_balances WHERE provider='topapi'`;
    }
  });
});
