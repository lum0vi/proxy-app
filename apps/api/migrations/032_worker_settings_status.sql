-- The API never receives .env.ce. The worker reports only which fields are set.
CREATE TABLE worker_settings_status (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  ce_email_set boolean NOT NULL,
  ce_password_set boolean NOT NULL,
  ce_refresh_token_set boolean NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);
