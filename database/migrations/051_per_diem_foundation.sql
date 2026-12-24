-- Phase 1: independent per diem rate catalog and travel request foundation.
-- No seeded rates, employee/payroll updates, payments or accounting entries.
CREATE TABLE per_diem_rates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  travel_type text NOT NULL CHECK (travel_type IN ('domestic','international')),
  destination text NOT NULL CHECK (char_length(btrim(destination)) BETWEEN 1 AND 160),
  daily_rate_minor bigint NOT NULL CHECK (daily_rate_minor BETWEEN 1 AND 9999999999999),
  currency_code text NOT NULL DEFAULT 'ETB' CHECK (currency_code='ETB'),
  description text NOT NULL DEFAULT '' CHECK (char_length(description)<=1000),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX per_diem_rates_destination_key
  ON per_diem_rates(travel_type,lower(btrim(destination)));

-- Snapshot the configured rate, version and destination independently of the
-- mutable catalog. An authorized override is recorded separately with a reason.
CREATE TABLE per_diem_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  rate_id bigint NOT NULL REFERENCES per_diem_rates(id) ON DELETE RESTRICT,
  rate_version integer NOT NULL CHECK (rate_version>0),
  travel_type text NOT NULL CHECK (travel_type IN ('domestic','international')),
  destination text NOT NULL CHECK (char_length(btrim(destination)) BETWEEN 1 AND 160),
  purpose text NOT NULL CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 1000),
  departure_date date NOT NULL CHECK (departure_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  return_date date NOT NULL CHECK (return_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  eligible_days integer NOT NULL CHECK (eligible_days>0),
  configured_rate_minor bigint NOT NULL CHECK (configured_rate_minor BETWEEN 1 AND 9999999999999),
  daily_rate_minor bigint NOT NULL CHECK (daily_rate_minor BETWEEN 1 AND 9999999999999),
  currency_code text NOT NULL DEFAULT 'ETB' CHECK (currency_code='ETB'),
  override_reason text CHECK (char_length(btrim(override_reason)) BETWEEN 1 AND 1000),
  total_minor bigint GENERATED ALWAYS AS ((daily_rate_minor::numeric * eligible_days)::bigint) STORED
    CHECK (total_minor BETWEEN 1 AND 9999999999999),
  remarks text NOT NULL DEFAULT '' CHECK (char_length(remarks)<=1000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  submitted_at timestamptz,
  approved_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  CHECK (return_date>=departure_date AND eligible_days<=return_date-departure_date+1),
  CHECK ((daily_rate_minor<>configured_rate_minor)=(override_reason IS NOT NULL)),
  CHECK ((submitted_by_user_id IS NULL)=(submitted_at IS NULL)),
  CHECK ((approved_by_user_id IS NULL)=(approved_at IS NULL)),
  CHECK (status NOT IN ('pending','approved','rejected') OR submitted_by_user_id IS NOT NULL),
  CHECK ((status='approved')=(approved_by_user_id IS NOT NULL)),
  CHECK (approved_by_user_id IS NULL OR
    (submitted_by_user_id IS NOT NULL AND approved_by_user_id<>submitted_by_user_id
      AND approved_by_user_id<>created_by_user_id AND approved_at>=submitted_at))
);
CREATE INDEX per_diem_requests_employee_idx ON per_diem_requests(employee_id,id DESC);
CREATE INDEX per_diem_requests_status_idx ON per_diem_requests(status,id DESC);
CREATE INDEX per_diem_requests_rate_idx ON per_diem_requests(rate_id);

CREATE FUNCTION protect_per_diem_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rate per_diem_rates%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.approved_by_user_id IS NOT NULL AND
      ROW(NEW.employee_id,NEW.rate_id,NEW.rate_version,NEW.travel_type,NEW.destination,
        NEW.purpose,NEW.departure_date,NEW.return_date,NEW.eligible_days,NEW.configured_rate_minor,
        NEW.daily_rate_minor,NEW.currency_code,NEW.override_reason,NEW.created_by_user_id,
        NEW.submitted_by_user_id,NEW.submitted_at,NEW.approved_by_user_id,NEW.approved_at)
      IS DISTINCT FROM
      ROW(OLD.employee_id,OLD.rate_id,OLD.rate_version,OLD.travel_type,OLD.destination,
        OLD.purpose,OLD.departure_date,OLD.return_date,OLD.eligible_days,OLD.configured_rate_minor,
        OLD.daily_rate_minor,OLD.currency_code,OLD.override_reason,OLD.created_by_user_id,
        OLD.submitted_by_user_id,OLD.submitted_at,OLD.approved_by_user_id,OLD.approved_at) THEN
      RAISE EXCEPTION 'Approved per diem terms cannot be modified' USING ERRCODE='23514';
    END IF;
    -- Existing snapshots stay valid when the catalog changes or is disabled.
    IF ROW(NEW.rate_id,NEW.rate_version,NEW.travel_type,NEW.destination,NEW.configured_rate_minor,NEW.currency_code)
      IS NOT DISTINCT FROM ROW(OLD.rate_id,OLD.rate_version,OLD.travel_type,OLD.destination,OLD.configured_rate_minor,OLD.currency_code) THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT * INTO rate FROM per_diem_rates WHERE id=NEW.rate_id FOR SHARE;
  IF NOT FOUND OR NOT rate.active OR
    ROW(NEW.rate_version,NEW.travel_type,NEW.destination,NEW.configured_rate_minor,NEW.currency_code)
    IS DISTINCT FROM ROW(rate.version,rate.travel_type,rate.destination,rate.daily_rate_minor,rate.currency_code) THEN
    RAISE EXCEPTION 'Selected per diem rate is inactive or changed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER per_diem_snapshot_guard BEFORE INSERT OR UPDATE ON per_diem_requests
  FOR EACH ROW EXECUTE FUNCTION protect_per_diem_snapshot();
