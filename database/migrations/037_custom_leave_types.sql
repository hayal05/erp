-- The original seeded types remain as-is. HR manages defaults by effective calendar year
-- so a later edit does not change previous-year balances or per-employee overrides.
ALTER TABLE leave_types ADD COLUMN active boolean NOT NULL DEFAULT true;
CREATE UNIQUE INDEX leave_types_name_ci_key ON leave_types (lower(btrim(name)));
CREATE TABLE leave_type_defaults (
  leave_type_id bigint NOT NULL REFERENCES leave_types(id) ON DELETE CASCADE,
  effective_year integer NOT NULL CHECK (effective_year BETWEEN 2000 AND 2100),
  default_days integer NOT NULL CHECK (default_days >= 0),
  PRIMARY KEY (leave_type_id, effective_year)
);
-- Keep every legacy year exactly as it was calculated before this migration.
INSERT INTO leave_type_defaults(leave_type_id,effective_year,default_days)
  SELECT id,2000,default_days FROM leave_types;
-- Names are captured on new requests. Legacy requests resolve to their original
-- name on the first rename (without rewriting all request rows during migration).
ALTER TABLE leave_requests ADD COLUMN leave_type_name text CHECK (btrim(leave_type_name) <> '');
