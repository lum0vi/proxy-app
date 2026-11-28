CREATE TABLE registration_codes (
  email text PRIMARY KEY,
  digest text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX registration_codes_sent_at ON registration_codes (sent_at);
