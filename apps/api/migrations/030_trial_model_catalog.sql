-- A trial includes every active product's model channels. Keep its original
-- channels available when the issuing product is no longer sold.
CREATE FUNCTION model_pool_scope(order_pool_id uuid, is_trial boolean)
RETURNS SETOF uuid
LANGUAGE sql STABLE
AS $$
  SELECT order_pool_id
  UNION
  SELECT p.pool_id FROM products p WHERE is_trial AND p.active;
$$;

CREATE OR REPLACE FUNCTION key_model_catalog(requested_keys uuid[])
RETURNS TABLE (api_key_id uuid, model text, protocol text, media_options jsonb)
LANGUAGE sql STABLE
AS $$
  WITH customer_keys AS MATERIALIZED (
    SELECT ak.id, scope.pool_id, o.payment_provider, o.pool_id AS order_pool_id
    FROM api_keys ak JOIN orders o ON o.id = ak.order_id
    CROSS JOIN LATERAL model_pool_scope(o.pool_id, o.payment_provider = 'admin_grant') AS scope(pool_id)
    WHERE ak.id = ANY(requested_keys) AND ak.status = 'ACTIVE' AND ak.credits_used < ak.credits_total
      AND (ak.expires_at IS NULL OR ak.expires_at > now())
  ), prices AS MATERIALIZED (
    SELECT r.* FROM priced_pool_models r
    WHERE r.root_pool_id IN (SELECT k.pool_id FROM customer_keys k)
  ), eligible AS MATERIALIZED (
    SELECT uc.id, uc.pool_id, uc.available_models, uc.test_only, uc.slot_limit
    FROM verified_upstream_credentials uc
    WHERE EXISTS (SELECT 1 FROM prices p WHERE p.pool_id = uc.pool_id AND p.model = ANY(uc.available_models))
  ), claim_totals AS (
    SELECT claim.upstream_credential_id, count(*)::int AS claimed,
      array_agg(claim.api_key_id) FILTER (WHERE claim.assigned AND claim.api_key_id = ANY(requested_keys)) AS owners
    FROM upstream_slot_claims claim JOIN eligible e ON e.id = claim.upstream_credential_id
    WHERE e.slot_limit IS NOT NULL
    GROUP BY claim.upstream_credential_id
  ), slots AS MATERIALIZED (
    SELECT e.*, t.owners,
      CASE WHEN e.slot_limit IS NOT NULL THEN GREATEST(0, e.slot_limit - COALESCE(t.claimed, 0)) END AS free_slots
    FROM eligible e LEFT JOIN claim_totals t ON t.upstream_credential_id = e.id
  ), quotes AS MATERIALIZED (
    SELECT DISTINCT ON (p.root_pool_id, p.model) p.*
    FROM prices p
    ORDER BY p.root_pool_id, p.model,
      EXISTS (SELECT 1 FROM slots s WHERE s.pool_id = p.pool_id AND p.model = ANY(s.available_models)) DESC,
      p.routing_priority DESC, p.pool_id
  ), routes AS (
    SELECT r.root_pool_id, r.pool_id, r.model, r.protocol, q.media_options
    FROM prices r JOIN quotes q USING (root_pool_id, model)
    WHERE r.pool_id = q.pool_id OR (
      r.protocol = q.protocol AND r.long_context_threshold IS NOT DISTINCT FROM q.long_context_threshold
      AND r.long_context_multiplier <= q.long_context_multiplier AND r.peak_multiplier <= q.peak_multiplier
      AND r.input_per_million <= q.input_per_million AND r.output_per_million <= q.output_per_million
      AND r.cached_input_per_million <= q.cached_input_per_million AND r.per_request <= q.per_request
      AND r.per_second <= q.per_second AND r.media_options = q.media_options
    )
  )
  SELECT DISTINCT ON (k.id, r.model, r.protocol) k.id, r.model, r.protocol, r.media_options
  FROM customer_keys k JOIN routes r ON r.root_pool_id = k.pool_id
  WHERE EXISTS (
    SELECT 1 FROM slots s
    WHERE s.pool_id = r.pool_id AND r.model = ANY(s.available_models)
      AND (NOT s.test_only OR k.payment_provider = 'mock')
      AND (k.id = ANY(s.owners) OR s.free_slots IS NULL OR s.free_slots > 0)
  )
  ORDER BY k.id, r.model, r.protocol, (r.root_pool_id = k.order_pool_id) DESC, r.root_pool_id;
$$;

CREATE OR REPLACE VIEW usable_key_models AS
SELECT DISTINCT ak.id AS api_key_id, r.model, r.protocol
FROM api_keys ak JOIN orders o ON o.id = ak.order_id
CROSS JOIN LATERAL model_pool_scope(o.pool_id, o.payment_provider = 'admin_grant') AS scope(pool_id)
JOIN routable_pool_models r ON r.root_pool_id = scope.pool_id
JOIN sellable_upstream_slots s ON s.pool_id = r.pool_id
JOIN upstream_credentials uc ON uc.id = s.id AND r.model = ANY(uc.available_models)
WHERE ak.status = 'ACTIVE' AND ak.credits_used < ak.credits_total
  AND (ak.expires_at IS NULL OR ak.expires_at > now())
  AND (NOT s.test_only OR o.payment_provider = 'mock')
  AND (s.free_slots IS NULL OR s.free_slots > 0 OR EXISTS (
    SELECT 1 FROM upstream_slot_claims c
    WHERE c.upstream_credential_id = s.id AND c.api_key_id = ak.id AND c.assigned
  ));
