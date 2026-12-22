-- Per-account BI filter presets only. No aggregate results or employee records
-- are persisted. Opening/exporting a preset always uses the current grants.
CREATE TABLE analytics_saved_views (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name=btrim(name) AND char_length(name) BETWEEN 1 AND 80),
  analysis_id text NOT NULL CHECK (char_length(analysis_id) BETWEEN 1 AND 80),
  filters jsonb NOT NULL CHECK (jsonb_typeof(filters)='object'),
  currency_key text CHECK (currency_key IS NULL OR char_length(currency_key) BETWEEN 1 AND 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX analytics_saved_views_user_name ON analytics_saved_views(user_id,lower(name));
CREATE TRIGGER analytics_saved_views_updated_at BEFORE UPDATE ON analytics_saved_views
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
