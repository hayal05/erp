-- Department codes are separate from primary keys and never change on rename.
-- Allocate existing departments in creation/ID order, starting at 000 even
-- when IDs have gaps. New numbers come from a database sequence so concurrent
-- creates cannot allocate the same code. Leading zeroes are stored as text.
CREATE SEQUENCE department_code_seq AS bigint MINVALUE 0 START WITH 0 NO CYCLE;

CREATE FUNCTION format_department_code(number bigint) RETURNS text
LANGUAGE sql IMMUTABLE STRICT
AS $$ SELECT lpad(number::text, GREATEST(3, length(number::text)), '0') $$;

ALTER TABLE departments ADD COLUMN code text;
WITH numbered AS (
  SELECT id, row_number() OVER (ORDER BY id) - 1 AS number FROM departments
)
UPDATE departments d SET code = format_department_code(n.number)
FROM numbered n WHERE d.id = n.id;

-- false means the next allocation returns exactly the first unused number.
SELECT setval('department_code_seq', (SELECT count(*) FROM departments), false);
ALTER SEQUENCE department_code_seq OWNED BY departments.code;
ALTER TABLE departments
  ALTER COLUMN code SET DEFAULT format_department_code(nextval('department_code_seq')),
  ALTER COLUMN code SET NOT NULL,
  ADD CONSTRAINT departments_code_key UNIQUE (code),
  ADD CONSTRAINT departments_code_format CHECK (code ~ '^([0-9]{3}|[1-9][0-9]{3,})$');

CREATE FUNCTION preserve_department_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'Department codes cannot be changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER department_code_immutable
  BEFORE UPDATE OF code ON departments FOR EACH ROW EXECUTE FUNCTION preserve_department_code();
