-- On 026 the balances are already USD. On the reverted RUB build we can
-- restore the original decimals only if the ledger has not changed since.
LOCK TABLE orders, api_keys, products, usage_records, request_leases, video_jobs, notifications IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE conversion numeric;
BEGIN
  IF to_regclass('billing_currency_conversions') IS NOT NULL THEN
    SELECT rate INTO conversion FROM billing_currency_conversions
      WHERE id = 'usd-rub-2026-12' AND from_currency = 'USD' AND to_currency = 'RUB';
    IF EXISTS (SELECT FROM orders WHERE conversion IS NULL OR legacy_credit_amount IS NULL
          OR credit_amount IS DISTINCT FROM round(legacy_credit_amount * conversion, 8))
      OR EXISTS (SELECT FROM api_keys WHERE legacy_credits_total IS NULL OR legacy_credits_used IS NULL
          OR credits_total IS DISTINCT FROM round(legacy_credits_total * conversion, 8)
          OR credits_used IS DISTINCT FROM round(legacy_credits_used * conversion, 8))
      OR EXISTS (SELECT FROM usage_records WHERE legacy_retail_cost IS NULL
          OR retail_cost IS DISTINCT FROM round(legacy_retail_cost * conversion, 8))
      OR EXISTS (SELECT FROM request_leases) OR EXISTS (SELECT FROM video_jobs)
      OR EXISTS (SELECT FROM notifications WHERE kind IN ('KEY_CREATED','KEY_BALANCE') AND status IN ('PENDING','FAILED'))
    THEN
      RAISE EXCEPTION 'USD restoration requires manual reconciliation of RUB activity or pending jobs';
    END IF;
    ALTER TABLE orders DROP CONSTRAINT orders_rub_quote_check, DROP CONSTRAINT orders_admin_grant_check;
    ALTER TABLE api_keys DROP CONSTRAINT api_keys_currency_check;
    UPDATE orders SET credit_amount = legacy_credit_amount;
    UPDATE api_keys SET credits_total = legacy_credits_total, credits_used = legacy_credits_used, currency = 'USD';
    UPDATE usage_records SET retail_cost = legacy_retail_cost;
    UPDATE products SET currency = 'USD' WHERE currency = 'RUB';
    ALTER TABLE products ALTER COLUMN currency SET DEFAULT 'USD';
    ALTER TABLE api_keys ALTER COLUMN currency SET DEFAULT 'USD',
      ADD CONSTRAINT api_keys_currency_check CHECK (currency = 'USD');
    ALTER TABLE orders DROP COLUMN credit_currency, DROP COLUMN usdt_rub_rate,
      ADD CONSTRAINT orders_usdt_credit_check CHECK (payment_provider = 'admin_grant' OR currency <> 'USDT' OR amount = credit_amount),
      ADD CONSTRAINT orders_admin_grant_check CHECK (
        payment_provider <> 'admin_grant' OR (
          currency = 'USD' AND external_id IS NOT NULL AND grant_duration_days IS NOT NULL
          AND top_up_key_id IS NULL AND checkout_url IS NULL AND paid_at IS NULL AND status = 'FULFILLED'
        )
      );
  END IF;
END $$;

ALTER TABLE orders DROP CONSTRAINT orders_payment_provider_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_provider_check
  CHECK (payment_provider IN ('stripe', 'nowpayments', 'yookassa', 'robokassa', 'prodamus', 'mock', 'ton', 'admin_grant'));
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_rub_quote_check;
ALTER TABLE orders ADD CONSTRAINT orders_rub_quote_check CHECK (
  payment_provider NOT IN ('yookassa', 'robokassa', 'prodamus') OR (currency = 'RUB' AND usd_rub_rate IS NOT NULL
    AND exchange_rate_at IS NOT NULL AND amount = round(credit_amount * usd_rub_rate, 2))
);
CREATE UNIQUE INDEX IF NOT EXISTS orders_prodamus_invoice_unique ON orders (external_id) WHERE payment_provider = 'prodamus';
