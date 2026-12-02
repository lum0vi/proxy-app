-- A settled, interrupted HTTP request can retain a spending reservation without
-- occupying an execution slot. Existing leases remain conservative until expiry.
ALTER TABLE request_leases ADD COLUMN in_flight boolean NOT NULL DEFAULT true;
