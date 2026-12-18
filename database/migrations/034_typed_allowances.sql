-- NULL keeps legacy single-allowance records and historical payroll unchanged.
-- Enforce the same item shape, type uniqueness, integer money bounds and total as the API.
CREATE FUNCTION valid_allowances(items jsonb, max_items integer, expected_total bigint DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  item jsonb;
  item_type text;
  amount numeric;
  total numeric := 0;
  kinds text[] := ARRAY[]::text[];
BEGIN
  IF items IS NULL THEN RETURN true; END IF;
  IF jsonb_typeof(items) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(items) > max_items THEN RETURN false; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR jsonb_typeof(item->'type') IS DISTINCT FROM 'string'
      OR jsonb_typeof(item->'amountMinor') IS DISTINCT FROM 'number'
      OR jsonb_typeof(item->'taxable') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
    item_type := btrim(item->>'type');
    IF char_length(item_type) NOT BETWEEN 1 AND 100 OR lower(item_type) = ANY(kinds) THEN RETURN false; END IF;
    kinds := array_append(kinds, lower(item_type));
    amount := (item->>'amountMinor')::numeric;
    IF amount < 0 OR amount > 9999999999999 OR amount <> trunc(amount) THEN RETURN false; END IF;
    total := total + amount;
  END LOOP;
  RETURN total <= 9999999999999 AND (expected_total IS NULL OR total = expected_total);
END;
$$;

ALTER TABLE departments ADD COLUMN allowances jsonb
  CHECK (valid_allowances(allowances, 30));
ALTER TABLE positions ADD COLUMN allowances jsonb
  CHECK (valid_allowances(allowances, 30, allowance_minor));
ALTER TABLE position_job_grades ADD COLUMN allowances jsonb
  CHECK (valid_allowances(allowances, 30, allowance_minor));
ALTER TABLE salary_profiles ADD COLUMN allowances jsonb
  CHECK (valid_allowances(allowances, 90, allowance_minor));
ALTER TABLE payroll_entries ADD COLUMN allowances jsonb
  CHECK (valid_allowances(allowances, 90, allowance_minor));
