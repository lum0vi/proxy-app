-- NULL keeps the existing full-catalog behavior. An explicit selection never
-- grants access to a model which the provider has not actually advertised.
ALTER TABLE upstream_credentials
  ADD COLUMN allowed_models text[],
  ADD COLUMN provider_models text[],
  ADD CONSTRAINT upstream_model_selection_valid CHECK (
    allowed_models IS NULL OR (
      cardinality(allowed_models) BETWEEN 1 AND 1000
      AND array_position(allowed_models, NULL) IS NULL
      AND available_models <@ allowed_models
    )
  );

-- Materialize on catalog/selection changes only. All readers (checkout,
-- model listing, admission, retries) keep using the same available_models.
-- Only restricted keys need a separate copy of the full provider response.
CREATE FUNCTION apply_upstream_model_selection() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.allowed_models IS NULL THEN
    NEW.available_models := COALESCE(NEW.provider_models, NEW.available_models);
    NEW.provider_models := NULL;
  ELSE
    NEW.provider_models := COALESCE(NEW.provider_models, NEW.available_models);
    NEW.available_models := ARRAY(
      SELECT model FROM unnest(NEW.provider_models) AS catalog(model)
      WHERE model = ANY(NEW.allowed_models)
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER upstream_model_selection
BEFORE INSERT OR UPDATE OF allowed_models, provider_models ON upstream_credentials
FOR EACH ROW EXECUTE FUNCTION apply_upstream_model_selection();
