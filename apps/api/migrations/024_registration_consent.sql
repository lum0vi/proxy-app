-- Existing accounts/codes have no inferred or backdated acceptance.
ALTER TABLE registration_codes
  ADD COLUMN consent_version text,
  ADD COLUMN consent_document_sha256 text,
  ADD COLUMN consent_accepted_at timestamptz,
  ADD COLUMN consent_ip inet;

CREATE TABLE user_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_path text NOT NULL CHECK (document_path = '/consent'),
  document_version text NOT NULL,
  document_sha256 text NOT NULL CHECK (document_sha256 ~ '^[0-9a-f]{64}$'),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip inet,
  UNIQUE (user_id, document_path, document_version)
);
