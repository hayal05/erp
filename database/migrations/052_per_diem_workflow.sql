-- Phase 3: versioned review and confirmed advance recording.
-- Existing draft and approved snapshots are retained; no payroll or cash transfers.
ALTER TABLE per_diem_requests
  ADD COLUMN rejected_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN rejected_at timestamptz,
  ADD COLUMN rejection_reason text CHECK (char_length(btrim(rejection_reason)) BETWEEN 1 AND 1000),
  ADD CONSTRAINT per_diem_rejection_metadata CHECK (
    (rejected_by_user_id IS NULL)=(rejected_at IS NULL) AND
    (rejected_by_user_id IS NULL)=(rejection_reason IS NULL) AND
    ((status='rejected')=(rejected_by_user_id IS NOT NULL)) AND
    (rejected_by_user_id IS NULL OR (rejected_by_user_id<>created_by_user_id AND
      rejected_by_user_id<>submitted_by_user_id AND rejected_at>=submitted_at))
  );

CREATE TABLE per_diem_advances (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id bigint NOT NULL UNIQUE REFERENCES per_diem_requests(id) ON DELETE RESTRICT,
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 9999999999999),
  currency_code text NOT NULL DEFAULT 'ETB' CHECK (currency_code='ETB'),
  paid_on date NOT NULL CHECK (paid_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  payment_method text NOT NULL CHECK (payment_method IN ('bank_transfer','cash','other')),
  payment_reference text NOT NULL CHECK (char_length(btrim(payment_reference)) BETWEEN 1 AND 200),
  note text NOT NULL DEFAULT '' CHECK (char_length(note)<=1000),
  recorded_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION guard_per_diem_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE beneficiary bigint;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'draft' OR NEW.version<>1 OR NEW.submitted_by_user_id IS NOT NULL
      OR NEW.approved_by_user_id IS NOT NULL OR NEW.rejected_by_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'Per diem requests must start as a draft' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF ROW(NEW.employee_id,NEW.created_by_user_id,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.employee_id,OLD.created_by_user_id,OLD.created_at) THEN
    RAISE EXCEPTION 'Request identity cannot be changed' USING ERRCODE='23514';
  END IF;
  IF OLD.status<>'draft' OR NEW.status<>'draft' THEN
    IF ROW(NEW.rate_id,NEW.rate_version,NEW.travel_type,NEW.destination,NEW.purpose,NEW.departure_date,
      NEW.return_date,NEW.eligible_days,NEW.configured_rate_minor,NEW.daily_rate_minor,
      NEW.currency_code,NEW.override_reason,NEW.remarks)
      IS DISTINCT FROM ROW(OLD.rate_id,OLD.rate_version,OLD.travel_type,OLD.destination,OLD.purpose,OLD.departure_date,
      OLD.return_date,OLD.eligible_days,OLD.configured_rate_minor,OLD.daily_rate_minor,
      OLD.currency_code,OLD.override_reason,OLD.remarks) THEN
      RAISE EXCEPTION 'Submitted or closed request terms cannot be changed' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.version<>OLD.version+1 OR NOT (
      (OLD.status='draft' AND NEW.status IN ('pending','cancelled')) OR
      (OLD.status='pending' AND NEW.status IN ('approved','rejected','cancelled'))
    ) THEN RAISE EXCEPTION 'Invalid per diem status transition' USING ERRCODE='23514'; END IF;
    IF NEW.status IN ('approved','rejected') THEN
      SELECT user_id INTO beneficiary FROM employees WHERE id=NEW.employee_id;
      IF COALESCE(NEW.approved_by_user_id,NEW.rejected_by_user_id) IN
        (NEW.created_by_user_id,NEW.submitted_by_user_id,beneficiary) THEN
        RAISE EXCEPTION 'Per diem review must be independent of creator, submitter and employee' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;
  IF NOT (OLD.status='draft' AND NEW.status='pending') AND
    ROW(NEW.submitted_by_user_id,NEW.submitted_at) IS DISTINCT FROM ROW(OLD.submitted_by_user_id,OLD.submitted_at) THEN
    RAISE EXCEPTION 'Submission metadata cannot be changed' USING ERRCODE='23514';
  END IF;
  IF NOT (OLD.status='pending' AND NEW.status='approved') AND
    ROW(NEW.approved_by_user_id,NEW.approved_at) IS DISTINCT FROM ROW(OLD.approved_by_user_id,OLD.approved_at) THEN
    RAISE EXCEPTION 'Approval metadata cannot be changed' USING ERRCODE='23514';
  END IF;
  IF NOT (OLD.status='pending' AND NEW.status='rejected') AND
    ROW(NEW.rejected_by_user_id,NEW.rejected_at,NEW.rejection_reason)
      IS DISTINCT FROM ROW(OLD.rejected_by_user_id,OLD.rejected_at,OLD.rejection_reason) THEN
    RAISE EXCEPTION 'Rejection metadata cannot be changed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER per_diem_review_guard BEFORE INSERT OR UPDATE ON per_diem_requests
  FOR EACH ROW EXECUTE FUNCTION guard_per_diem_review();

CREATE FUNCTION guard_per_diem_advance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE trip per_diem_requests%ROWTYPE; beneficiary bigint;
BEGIN
  SELECT * INTO trip FROM per_diem_requests WHERE id=NEW.request_id FOR UPDATE;
  IF NOT FOUND OR trip.status<>'approved' OR NEW.amount_minor>trip.total_minor
    OR NEW.currency_code<>trip.currency_code OR NEW.recorded_at<trip.approved_at THEN
    RAISE EXCEPTION 'Advance must be within an approved per diem request' USING ERRCODE='23514';
  END IF;
  SELECT user_id INTO beneficiary FROM employees WHERE id=trip.employee_id FOR SHARE;
  IF NEW.recorded_by_user_id IN (trip.approved_by_user_id,beneficiary) THEN
    RAISE EXCEPTION 'Payment recorder must be independent of approving user and employee' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER per_diem_advance_guard BEFORE INSERT ON per_diem_advances
  FOR EACH ROW EXECUTE FUNCTION guard_per_diem_advance();

CREATE FUNCTION increment_per_diem_advance_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE per_diem_requests SET version=version+1,updated_at=now() WHERE id=NEW.request_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER per_diem_advance_version AFTER INSERT ON per_diem_advances
  FOR EACH ROW EXECUTE FUNCTION increment_per_diem_advance_version();

CREATE FUNCTION protect_per_diem_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Per diem history cannot be overwritten or deleted' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER per_diem_advances_immutable BEFORE UPDATE OR DELETE ON per_diem_advances
  FOR EACH ROW EXECUTE FUNCTION protect_per_diem_history();
CREATE TRIGGER per_diem_request_no_delete BEFORE DELETE ON per_diem_requests
  FOR EACH ROW EXECUTE FUNCTION protect_per_diem_history();
