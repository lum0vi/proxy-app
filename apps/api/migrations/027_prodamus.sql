-- Keep the provider and locked quote of every existing order.
ALTER TABLE orders DROP CONSTRAINT orders_payment_provider_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_provider_check
  CHECK (payment_provider IN ('stripe', 'nowpayments', 'yookassa', 'robokassa', 'prodamus', 'mock', 'ton', 'admin_grant'));
ALTER TABLE orders DROP CONSTRAINT orders_rub_quote_check;
-- The USD billing migration renames the rate column. Keep the existing ledger's unit.
DO $$
DECLARE
  rate_column text;
BEGIN
  SELECT attname INTO STRICT rate_column FROM pg_attribute
    WHERE attrelid = 'orders'::regclass AND NOT attisdropped AND attname IN ('usdt_rub_rate', 'usd_rub_rate');
  EXECUTE format($check$
    ALTER TABLE orders ADD CONSTRAINT orders_rub_quote_check CHECK (
      payment_provider NOT IN ('yookassa', 'robokassa', 'prodamus') OR (currency = 'RUB' AND %1$I IS NOT NULL
        AND exchange_rate_at IS NOT NULL AND amount = round(credit_amount * %1$I, 2))
    )
  $check$, rate_column);
END $$;
