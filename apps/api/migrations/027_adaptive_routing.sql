-- One bounded aggregate per verified credential, model and API operation.
-- No request payloads, user identifiers or upstream secrets are stored here.
CREATE TABLE upstream_route_stats (
  upstream_credential_id uuid NOT NULL REFERENCES upstream_credentials(id) ON DELETE CASCADE,
  model text NOT NULL,
  endpoint text NOT NULL,
  first_byte_ms double precision NOT NULL CHECK (first_byte_ms > 0),
  bytes_per_second double precision NOT NULL CHECK (bytes_per_second > 0),
  samples bigint NOT NULL DEFAULT 1,
  measured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (upstream_credential_id, model, endpoint)
);

ALTER TABLE upstream_credentials ADD COLUMN routing_retry_at timestamptz;
-- Several credentials can draw from a single monitored account. Track the
-- confirmed spend since its last external reading separately from live holds.
ALTER TABLE request_leases ADD COLUMN provider_account text;
CREATE INDEX request_leases_provider_account_idx ON request_leases(provider_account, expires_at)
  WHERE provider_account IS NOT NULL;
ALTER TABLE provider_balances ADD COLUMN debited_since_check numeric(20,8) NOT NULL DEFAULT 0
  CHECK (debited_since_check >= 0);
-- The remote quota may lag our own settlements between inventory refreshes.
ALTER TABLE provider_key_inventory ADD COLUMN local_spend_at_sync numeric(20,8);
CREATE INDEX provider_key_inventory_account_key_idx
  ON provider_key_inventory (provider, account_id, key_fingerprint);

-- A route can change while an older generation still owns a slot. Preserve
-- that slot until execution finishes. A billing-only hold reserves money,
-- never a second generation slot. Dedupe with assignments and pending top-ups.
CREATE OR REPLACE VIEW upstream_slot_claims AS
SELECT upstream_credential_id, api_key_id, order_id, bool_or(assigned) AS assigned
FROM (
  SELECT ak.upstream_credential_id, ak.id AS api_key_id, NULL::uuid AS order_id, true AS assigned
  FROM api_keys ak
  WHERE ak.status IN ('ACTIVE', 'PAUSED') AND (ak.expires_at IS NULL OR ak.expires_at > now())
  UNION ALL
  SELECT a.upstream_credential_id, ak.id, NULL::uuid, true
  FROM api_key_channel_assignments a JOIN api_keys ak ON ak.id = a.api_key_id
  WHERE ak.status IN ('ACTIVE', 'PAUSED') AND (ak.expires_at IS NULL OR ak.expires_at > now())
  UNION ALL
  SELECT o.upstream_credential_id, o.top_up_key_id, CASE WHEN o.top_up_key_id IS NULL THEN o.id END, false
  FROM orders o
  WHERE o.upstream_credential_id IS NOT NULL
    AND (o.status = 'PAID' OR (o.status = 'PENDING' AND o.reserved_until > now()))
  UNION ALL
  SELECT l.upstream_credential_id, l.api_key_id, NULL::uuid, true
  FROM request_leases l WHERE l.in_flight AND l.expires_at > now()
) claims
GROUP BY upstream_credential_id, api_key_id, order_id;

-- Share the eligibility predicate with checkout, without self-joining the
-- full credentials table or counting slots for unrelated catalog entries.
CREATE VIEW verified_upstream_credentials AS
SELECT uc.id, uc.pool_id, uc.key_fingerprint, uc.available_models, uc.catalog_valid_until, uc.test_only,
  uc.spend_limit, uc.spend_used, uc.priority, uc.last_used_at, uc.max_concurrency, uc.routing_retry_at,
  up.base_url, up.slug AS provider_slug, up.routing_priority, upstream_key_slot_limit(up.credential_capacity) AS slot_limit
FROM upstream_credentials uc JOIN upstream_pools up ON up.id = uc.pool_id
WHERE up.active AND uc.status = 'ACTIVE' AND uc.catalog_valid_until > now() AND uc.key_fingerprint IS NOT NULL
  AND uc.deleted_at IS NULL
  AND (NOT uc.test_only OR current_setting('proxykey.allow_test_upstreams', true) = 'on')
  AND (uc.spend_limit IS NULL OR uc.spend_used < uc.spend_limit);

CREATE OR REPLACE VIEW sellable_upstream_slots AS
SELECT uc.id, uc.pool_id, uc.slot_limit AS credential_capacity, slots.assigned, slots.reserved, uc.test_only,
  CASE WHEN uc.slot_limit IS NOT NULL THEN GREATEST(0, uc.slot_limit - slots.assigned - slots.reserved) END AS free_slots
FROM verified_upstream_credentials uc
CROSS JOIN LATERAL (
  SELECT (count(*) FILTER (WHERE claim.assigned))::int AS assigned,
    (count(*) FILTER (WHERE NOT claim.assigned))::int AS reserved
  FROM upstream_slot_claims claim WHERE claim.upstream_credential_id = uc.id
) slots
WHERE EXISTS (SELECT 1 FROM model_rates mr WHERE mr.pool_id = uc.pool_id AND mr.active AND mr.model = ANY(uc.available_models)
  AND GREATEST(mr.input_per_million, mr.output_per_million, mr.cached_input_per_million, mr.per_request, mr.per_second) > 0);

-- Retain 023's batched catalog. A key with its own in-flight seat may still
-- see the model and submit a parallel request within both concurrency limits.
-- A pending purchase alone does not grant model access.
CREATE OR REPLACE FUNCTION key_model_catalog(requested_keys uuid[])
RETURNS TABLE (api_key_id uuid, model text, protocol text, media_options jsonb)
LANGUAGE sql STABLE
AS $$
  WITH customer_keys AS MATERIALIZED (
    SELECT ak.id, o.pool_id, o.payment_provider
    FROM api_keys ak JOIN orders o ON o.id = ak.order_id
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
  SELECT DISTINCT k.id, r.model, r.protocol, r.media_options
  FROM customer_keys k JOIN routes r ON r.root_pool_id = k.pool_id
  WHERE EXISTS (
    SELECT 1 FROM slots s
    WHERE s.pool_id = r.pool_id AND r.model = ANY(s.available_models)
      AND (NOT s.test_only OR k.payment_provider = 'mock')
      AND (k.id = ANY(s.owners) OR s.free_slots IS NULL OR s.free_slots > 0)
  );
$$;

-- Keep the legacy SQL view consistent for readers outside the HTTP API.
CREATE OR REPLACE VIEW usable_key_models AS
SELECT DISTINCT ak.id AS api_key_id, r.model, r.protocol
FROM api_keys ak JOIN orders o ON o.id = ak.order_id
JOIN routable_pool_models r ON r.root_pool_id = o.pool_id
JOIN sellable_upstream_slots s ON s.pool_id = r.pool_id
JOIN upstream_credentials uc ON uc.id = s.id AND r.model = ANY(uc.available_models)
WHERE ak.status = 'ACTIVE' AND ak.credits_used < ak.credits_total
  AND (ak.expires_at IS NULL OR ak.expires_at > now())
  AND (NOT s.test_only OR o.payment_provider = 'mock')
  AND (s.free_slots IS NULL OR s.free_slots > 0 OR EXISTS (
    SELECT 1 FROM upstream_slot_claims c
    WHERE c.upstream_credential_id = s.id AND c.api_key_id = ak.id AND c.assigned
  ));
