-- Historical orders and administrator grants do not imply acceptance.
ALTER TABLE orders
  ADD COLUMN offer_version text,
  ADD COLUMN offer_document_sha256 text,
  ADD COLUMN offer_accepted_at timestamptz,
  ADD COLUMN offer_accepted_ip inet,
  ADD CONSTRAINT orders_offer_acceptance_complete CHECK (
    (offer_version IS NULL AND offer_document_sha256 IS NULL AND offer_accepted_at IS NULL AND offer_accepted_ip IS NULL)
    OR
    (offer_version IS NOT NULL AND length(offer_version) > 0
      AND offer_document_sha256 IS NOT NULL AND offer_document_sha256 ~ '^[0-9a-f]{64}$'
      AND offer_accepted_at IS NOT NULL AND offer_accepted_ip IS NOT NULL)
  );
