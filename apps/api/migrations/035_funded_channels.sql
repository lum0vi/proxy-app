-- Keep checkout and the key catalog from advertising a linked account
-- with no remaining funds. Short-lived holds stay in admission only.
CREATE OR REPLACE VIEW verified_upstream_credentials AS
SELECT uc.id, uc.pool_id, uc.key_fingerprint, uc.available_models, uc.catalog_valid_until, uc.test_only,
  uc.spend_limit, uc.spend_used, uc.priority, uc.last_used_at, uc.max_concurrency, uc.routing_retry_at,
  up.base_url, up.slug AS provider_slug, up.routing_priority, upstream_key_slot_limit(up.credential_capacity) AS slot_limit
FROM upstream_credentials uc JOIN upstream_pools up ON up.id = uc.pool_id
WHERE up.active AND uc.status = 'ACTIVE' AND uc.catalog_valid_until > now() AND uc.key_fingerprint IS NOT NULL
  AND uc.deleted_at IS NULL
  AND (NOT uc.test_only OR current_setting('proxykey.allow_test_upstreams', true) = 'on')
  AND (uc.spend_limit IS NULL OR uc.spend_used < uc.spend_limit)
  AND (up.balance_provider IS NULL OR EXISTS (
    SELECT 1 FROM provider_balances b WHERE b.provider = up.balance_provider
      AND b.balance_usd > b.debited_since_check
  ));
