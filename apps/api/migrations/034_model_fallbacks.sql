ALTER TABLE api_keys ADD COLUMN model_fallbacks jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(model_fallbacks) = 'array' AND jsonb_array_length(model_fallbacks) <= 16);
-- Keep both names for the customer when a fallback served the request.
ALTER TABLE usage_records ADD COLUMN requested_model text;
ALTER TABLE usage_records ADD COLUMN route_attempts smallint NOT NULL DEFAULT 1;
