import { sql } from '../db/index.js';
import { config } from '../config.js';

export function customerKeys(userId: string, includeCatalog: boolean, keyId?: string) {
  return sql<Record<string, unknown>[]>`
    WITH owned_keys AS MATERIALIZED (
      SELECT id FROM api_keys WHERE user_id = ${userId} ${keyId ? sql`AND id = ${keyId}` : sql``}
    )
    ${includeCatalog ? sql`
    , catalog AS (
      SELECT api_key_id, array_agg(DISTINCT model ORDER BY model) AS models,
        jsonb_agg(jsonb_build_object('model', model, 'protocol', protocol, 'mediaOptions', media_options)
          ORDER BY model, protocol) AS model_options
      FROM key_model_catalog(ARRAY(SELECT id FROM owned_keys))
      WHERE ${config.VIDEO_GENERATION_ENABLED} OR protocol <> 'VIDEOS'
      GROUP BY api_key_id
    )` : sql``}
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
      ) AS top_up_product_ids
      ${includeCatalog ? sql`, ak.model_fallbacks, COALESCE(catalog.models, '{}'::text[]) AS models,
        COALESCE(catalog.model_options, '[]'::jsonb) AS model_options` : sql``}
    FROM owned_keys k JOIN api_keys ak ON ak.id = k.id JOIN orders o ON o.id = ak.order_id
    ${includeCatalog ? sql`LEFT JOIN catalog ON catalog.api_key_id = ak.id` : sql``}
    ORDER BY ak.created_at DESC
  `;
}
