-- Classified employee movements are distinct from the existing position-history trigger.
-- Store assignment snapshots rather than foreign keys to mutable position/grade templates.
CREATE TABLE employee_progress (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('promotion','demotion','lateral_transfer')),
  from_assignment jsonb NOT NULL CHECK (jsonb_typeof(from_assignment) = 'object'),
  to_assignment jsonb NOT NULL CHECK (jsonb_typeof(to_assignment) = 'object'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  salary_applied boolean NOT NULL,
  recorded_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX employee_progress_employee_idx ON employee_progress(employee_id, recorded_at DESC, id DESC);
CREATE INDEX employee_progress_recorded_idx ON employee_progress(recorded_at DESC, id DESC);
