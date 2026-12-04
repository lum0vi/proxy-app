-- Keep the availability read in one snapshot. Admission and checkout still
-- use the existing views and lock/recheck capacity in their transactions.
CREATE FUNCTION key_model_catalog(requested_keys uuid[])
RETURNS TABLE (api_key_id uuid, model text, protocol text, media_options jsonb)
LANGUAGE sql STABLE
AS $$
  WITH customer_keys AS MATERIALIZED (
    SELECT ak.id, ak.upstream_credential_id, o.pool_id, o.payment_provider
    FROM api_keys ak JOIN orders o ON o.id = ak.order_id
    WHERE ak.id = ANY(requested_keys) AND ak.status = 'ACTIVE' AND ak.credits_used < ak.credits_total
      AND (ak.expires_at IS NULL OR ak.expires_at > now())
  ), prices AS MATERIALIZED (
    SELECT r.* FROM priced_pool_models r
    WHERE r.root_pool_id IN (SELECT k.pool_id FROM customer_keys k)
  ), eligible AS MATERIALIZED (
    SELECT uc.id, uc.pool_id, uc.available_models, uc.test_only,
      upstream_key_slot_limit(up.credential_capacity) AS slot_limit
    FROM upstream_credentials uc JOIN upstream_pools up ON up.id = uc.pool_id
    WHERE uc.pool_id IN (SELECT p.pool_id FROM prices p)
      AND up.active AND uc.status = 'ACTIVE' AND uc.catalog_valid_until > now() AND uc.key_fingerprint IS NOT NULL
      AND (NOT uc.test_only OR current_setting('proxykey.allow_test_upstreams', true) = 'on')
      AND (uc.spend_limit IS NULL OR uc.spend_used < uc.spend_limit)
      AND EXISTS (
        SELECT 1 FROM prices p WHERE p.pool_id = uc.pool_id AND p.model = ANY(uc.available_models)
      )
  ), claim_totals AS (
    SELECT claim.upstream_credential_id, count(*)::int AS claimed
    FROM upstream_slot_claims claim JOIN eligible e ON e.id = claim.upstream_credential_id
    WHERE e.slot_limit IS NOT NULL
    GROUP BY claim.upstream_credential_id
  ), slots AS MATERIALIZED (
    SELECT e.*,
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
  SELECT DISTINCT k.id, r.model, r.protocol, r.media_options
  FROM customer_keys k JOIN routes r ON r.root_pool_id = k.pool_id
  WHERE EXISTS (
    SELECT 1 FROM slots s
    LEFT JOIN api_key_channel_assignments a ON a.api_key_id = k.id AND a.pool_id = s.pool_id
    WHERE s.pool_id = r.pool_id AND r.model = ANY(s.available_models)
      AND (NOT s.test_only OR k.payment_provider = 'mock')
      AND (s.id = k.upstream_credential_id OR s.id = a.upstream_credential_id OR s.free_slots IS NULL OR s.free_slots > 0)
  );
$$;
