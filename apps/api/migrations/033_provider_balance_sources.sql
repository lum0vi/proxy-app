-- One remote billing account may fund multiple protocol pools.
CREATE TABLE provider_balance_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL UNIQUE REFERENCES provider_balances(provider) ON DELETE CASCADE,
  origin text NOT NULL,
  adapter text NOT NULL CHECK (adapter IN ('openrouter','deepseek','sub2api','newapi','json')),
  endpoint text NOT NULL,
  field_path text NOT NULL,
  units_per_usd numeric(24,8) NOT NULL CHECK (units_per_usd > 0),
  auth_type text NOT NULL CHECK (auth_type IN ('bearer','x-api-key')),
  remote_user_id text,
  encrypted_token text NOT NULL,
  token_fingerprint text NOT NULL,
  last_polled_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (origin, token_fingerprint)
);
ALTER TABLE upstream_pools ADD COLUMN balance_provider text REFERENCES provider_balance_sources(provider) ON DELETE SET NULL;
CREATE INDEX upstream_pools_balance_provider_idx ON upstream_pools(balance_provider) WHERE balance_provider IS NOT NULL;
