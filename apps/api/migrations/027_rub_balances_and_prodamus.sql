-- Offline currency cutover. Payment amounts/currencies and provider USD costs are
-- immutable. Old retail values are retained for reconciliation, not relabelled.
LOCK TABLE orders, api_keys, usage_records, request_leases, video_jobs, notifications IN ACCESS EXCLUSIVE MODE;

CREATE TABLE billing_currency_conversions (
  id text PRIMARY KEY,
  from_currency text NOT NULL,
  to_currency text NOT NULL,
  rate numeric(20,8) NOT NULL CHECK (rate > 0),
  applied_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE orders DROP CONSTRAINT orders_usdt_credit_check;
ALTER TABLE orders DROP CONSTRAINT orders_rub_quote_check;
ALTER TABLE orders DROP CONSTRAINT orders_admin_grant_check;
ALTER TABLE api_keys DROP CONSTRAINT api_keys_currency_check;
ALTER TABLE orders ADD COLUMN usdt_rub_rate numeric(20,8),
  ADD COLUMN legacy_credit_amount numeric(20,8),
  ADD COLUMN credit_currency text NOT NULL DEFAULT 'RUB' CHECK (credit_currency = 'RUB');
ALTER TABLE api_keys ADD COLUMN legacy_credits_total numeric(20,8), ADD COLUMN legacy_credits_used numeric(20,8);
ALTER TABLE usage_records ADD COLUMN legacy_retail_cost numeric(20,8);

DO $$
DECLARE conversion numeric;
BEGIN
  IF EXISTS (SELECT 1 FROM orders) THEN
    conversion := NULLIF(current_setting('ksapi.balance_migration_rate', true), '')::numeric;
    IF conversion IS NULL OR conversion <= 0 THEN
      RAISE EXCEPTION 'Set BALANCE_MIGRATION_USD_RUB_RATE to the approved one-time USD/RUB conversion rate before migrating existing balances';
    END IF;
    IF current_setting('ksapi.balance_migration_offline', true) IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'Stop API and worker before currency migration; run migrate with BALANCE_MIGRATION_OFFLINE=true';
    END IF;
    INSERT INTO billing_currency_conversions (id, from_currency, to_currency, rate)
      VALUES ('usd-rub-2026-12', 'USD', 'RUB', conversion);
    UPDATE orders SET legacy_credit_amount = credit_amount, credit_amount = round(credit_amount * conversion, 8);
    UPDATE api_keys SET legacy_credits_total = credits_total, legacy_credits_used = credits_used,
      credits_total = round(credits_total * conversion, 8), credits_used = round(credits_used * conversion, 8), currency = 'RUB';
    UPDATE usage_records SET legacy_retail_cost = retail_cost, retail_cost = round(retail_cost * conversion, 8);
    UPDATE request_leases SET retail_reserved_cost = round(retail_reserved_cost * conversion, 8);
    UPDATE notifications SET payload = jsonb_set(payload, '{detail}',
      to_jsonb(round((payload->>'detail')::numeric * conversion, 8)::text))
      WHERE kind IN ('KEY_CREATED', 'KEY_BALANCE') AND status IN ('PENDING', 'FAILED')
        AND payload->>'detail' ~ '^-?[0-9]+(\.[0-9]+)?$';
    -- Video jobs contain a persisted billing snapshot used after process restarts.
    UPDATE video_jobs SET accounting = jsonb_set(jsonb_set(jsonb_set(accounting,
      '{key,amount}', to_jsonb(round((accounting #>> '{key,amount}')::numeric * conversion, 8)::text)),
      '{key,creditsTotal}', to_jsonb(round((accounting #>> '{key,creditsTotal}')::numeric * conversion, 8)::text)),
      '{key,creditsUsed}', to_jsonb(round((accounting #>> '{key,creditsUsed}')::numeric * conversion, 8)::text))
      WHERE accounting #>> '{key,amount}' IS NOT NULL;
  END IF;
END $$;

ALTER TABLE api_keys ALTER COLUMN currency SET DEFAULT 'RUB';
ALTER TABLE api_keys ADD CONSTRAINT api_keys_currency_check CHECK (currency = 'RUB');
UPDATE products SET currency = 'RUB';
ALTER TABLE products ALTER COLUMN currency SET DEFAULT 'RUB';
ALTER TABLE orders DROP CONSTRAINT orders_payment_provider_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_provider_check
  CHECK (payment_provider IN ('stripe', 'nowpayments', 'yookassa', 'robokassa', 'prodamus', 'mock', 'ton', 'admin_grant'));
ALTER TABLE orders ADD CONSTRAINT orders_rub_quote_check CHECK (
  legacy_credit_amount IS NOT NULL OR payment_provider = 'admin_grant' OR currency <> 'RUB' OR amount = credit_amount
);
ALTER TABLE orders ADD CONSTRAINT orders_admin_grant_check CHECK (
  payment_provider <> 'admin_grant' OR (
    (currency = 'RUB' OR legacy_credit_amount IS NOT NULL) AND external_id IS NOT NULL AND grant_duration_days IS NOT NULL
    AND top_up_key_id IS NULL AND checkout_url IS NULL AND paid_at IS NULL AND status = 'FULFILLED'
  )
);
CREATE UNIQUE INDEX orders_prodamus_invoice_unique ON orders (external_id) WHERE payment_provider = 'prodamus';
