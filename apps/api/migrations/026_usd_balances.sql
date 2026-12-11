-- Preserve numeric allowances, usage, reservations and original payment receipts.
ALTER TABLE api_keys DROP CONSTRAINT api_keys_currency_check;
UPDATE api_keys SET currency = 'USD' WHERE currency = 'USDT';
ALTER TABLE api_keys ALTER COLUMN currency SET DEFAULT 'USD',
  ADD CONSTRAINT api_keys_currency_check CHECK (currency = 'USD');

UPDATE products SET currency = 'USD' WHERE currency = 'USDT';
ALTER TABLE products ALTER COLUMN currency SET DEFAULT 'USD';

ALTER TABLE orders RENAME COLUMN usdt_rub_rate TO usd_rub_rate;
ALTER TABLE orders DROP CONSTRAINT orders_admin_grant_check;
UPDATE orders SET currency = 'USD' WHERE payment_provider = 'admin_grant';
ALTER TABLE orders ADD CONSTRAINT orders_admin_grant_check CHECK (
  payment_provider <> 'admin_grant' OR (
    currency = 'USD' AND external_id IS NOT NULL AND grant_duration_days IS NOT NULL
    AND top_up_key_id IS NULL AND checkout_url IS NULL AND paid_at IS NULL AND status = 'FULFILLED'
  )
);
