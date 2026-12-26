ALTER TABLE registration_codes
  ADD COLUMN agreement_version text,
  ADD COLUMN agreement_document_sha256 text,
  ADD COLUMN agreement_accepted_at timestamptz;

-- Independent evidence for separate documents; no acceptance is inferred for
-- existing users or for the public offer governing paid services.
ALTER TABLE user_consents DROP CONSTRAINT user_consents_document_path_check;
ALTER TABLE user_consents ADD CONSTRAINT user_consents_document_path_check
  CHECK (document_path IN ('/consent', '/terms'));
