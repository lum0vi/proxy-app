-- Only non-secret, runtime-editable settings. Empty text is meaningful for
-- the automatic exchange rate and the per-pool slot limit.
CREATE TABLE app_settings (
  name text PRIMARY KEY CHECK (name ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  value text NOT NULL CHECK (length(value) <= 2048),
  kind text NOT NULL CHECK (kind IN ('number', 'boolean', 'text')),
  custom boolean NOT NULL DEFAULT false,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 240),
  source text NOT NULL CHECK (source IN ('env', 'default', 'admin')),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (name <> 'UPSTREAM_KEY_SLOT_LIMIT' OR
    (NOT custom AND kind = 'number' AND (value = '' OR (value ~ '^[0-9]{1,4}$' AND value::int BETWEEN 0 AND 1000))))
);

-- Lock a single row to serialize startup, cross-field edits and custom-key creation.
CREATE TABLE app_settings_version (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 0
);
INSERT INTO app_settings_version DEFAULT VALUES;

-- Read the committed override from any connection, including existing proxy lanes.
-- Older releases can still use their startup option before the first sync.
CREATE OR REPLACE FUNCTION upstream_key_slot_limit(pool_capacity integer) RETURNS integer
LANGUAGE sql STABLE
RETURN NULLIF(COALESCE(NULLIF(COALESCE(
  (SELECT value FROM app_settings WHERE name = 'UPSTREAM_KEY_SLOT_LIMIT'),
  current_setting('proxykey.upstream_key_slot_limit', true)
), '')::integer, pool_capacity), 0);
