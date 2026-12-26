-- Worker-only credentials. NULL until a compatible worker reports its status.
ALTER TABLE worker_settings_status
  ADD COLUMN topapi_user_id_set boolean,
  ADD COLUMN topapi_access_token_set boolean;
