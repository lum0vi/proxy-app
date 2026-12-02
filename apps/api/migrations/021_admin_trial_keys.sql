-- A complimentary grant has a positive usage allowance but no payment.
ALTER TABLE orders DROP CONSTRAINT orders_payment_provider_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_provider_check
  CHECK (payment_provider IN ('stripe', 'nowpayments', 'yookassa', 'robokassa', 'mock', 'ton', 'admin_grant'));
ALTER TABLE orders DROP CONSTRAINT orders_amount_check;
ALTER TABLE orders ADD CONSTRAINT orders_amount_check CHECK (
  (payment_provider = 'admin_grant' AND amount = 0) OR (payment_provider <> 'admin_grant' AND amount > 0)
);
ALTER TABLE orders DROP CONSTRAINT orders_usdt_credit_check;
ALTER TABLE orders ADD CONSTRAINT orders_usdt_credit_check
  CHECK (payment_provider = 'admin_grant' OR currency <> 'USDT' OR amount = credit_amount);
ALTER TABLE orders ADD CONSTRAINT orders_admin_grant_check CHECK (
  payment_provider <> 'admin_grant' OR (
    currency = 'USDT' AND external_id IS NOT NULL AND grant_duration_days IS NOT NULL
    AND top_up_key_id IS NULL AND checkout_url IS NULL AND paid_at IS NULL AND status = 'FULFILLED'
  )
);
