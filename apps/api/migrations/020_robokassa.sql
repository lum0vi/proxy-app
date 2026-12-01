-- Historical payment records keep their provider and amounts unchanged.
ALTER TABLE orders DROP CONSTRAINT orders_payment_provider_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_provider_check
  CHECK (payment_provider IN ('stripe', 'nowpayments', 'yookassa', 'robokassa', 'mock', 'ton'));
ALTER TABLE orders DROP CONSTRAINT orders_rub_quote_check;
ALTER TABLE orders ADD CONSTRAINT orders_rub_quote_check CHECK (
  payment_provider NOT IN ('yookassa', 'robokassa') OR (currency = 'RUB' AND usdt_rub_rate IS NOT NULL
    AND exchange_rate_at IS NOT NULL AND amount = round(credit_amount * usdt_rub_rate, 2))
);
-- Allocate InvId durably before returning any payment link. Never derive it
-- from a timestamp, truncate a UUID, or reset it between process restarts.
CREATE SEQUENCE robokassa_invoice_id_seq AS bigint MINVALUE 1 NO CYCLE;
CREATE UNIQUE INDEX orders_robokassa_invoice_unique ON orders (external_id)
  WHERE payment_provider = 'robokassa';
