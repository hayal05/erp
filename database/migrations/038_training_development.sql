-- Training calls are company announcements with an HR-managed nomination window.
-- Training records preserve the course information for each individual participant,
-- including courses taken outside a published call. No changes to salary or payroll.
CREATE TABLE training_calls (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL CHECK (btrim(title)<>''),
  provider text NOT NULL CHECK (btrim(provider)<>''),
  description text NOT NULL DEFAULT '',
  start_on date NOT NULL,
  end_on date NOT NULL CHECK (end_on>=start_on),
  nomination_deadline date NOT NULL CHECK (nomination_deadline<=start_on),
  status text NOT NULL CHECK (status IN ('draft','open','closed')),
  published_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by_user_id bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status<>'open' OR published_at IS NOT NULL)
);
CREATE TRIGGER training_calls_updated_at BEFORE UPDATE ON training_calls
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TABLE training_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  call_id bigint REFERENCES training_calls(id) ON DELETE RESTRICT,
  employee_id bigint NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (btrim(title)<>''),
  provider text NOT NULL CHECK (btrim(provider)<>''),
  start_on date NOT NULL,
  end_on date NOT NULL CHECK (end_on>=start_on),
  status text NOT NULL CHECK (status IN ('nominated','in_progress','completed','not_completed','cancelled')),
  remarks text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  recorded_by_user_id bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(call_id,employee_id)
);
CREATE INDEX training_records_employee_idx ON training_records(employee_id,start_on DESC,id DESC);
CREATE TRIGGER training_records_updated_at BEFORE UPDATE ON training_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
