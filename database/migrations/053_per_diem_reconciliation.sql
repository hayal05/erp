-- Phase 4: separate actual travel reconciliation and confirmed final settlement.
-- The approved request and any advance remain immutable and no payroll rows change.
CREATE TABLE per_diem_reconciliations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id bigint NOT NULL UNIQUE REFERENCES per_diem_requests(id) ON DELETE RESTRICT,
  actual_departure_date date CHECK (actual_departure_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  actual_return_date date CHECK (actual_return_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  actual_eligible_days integer NOT NULL CHECK (actual_eligible_days>=0),
  daily_rate_minor bigint NOT NULL CHECK (daily_rate_minor BETWEEN 1 AND 9999999999999),
  advance_minor bigint NOT NULL CHECK (advance_minor BETWEEN 0 AND 9999999999999),
  currency_code text NOT NULL DEFAULT 'ETB' CHECK (currency_code='ETB'),
  actual_total_minor bigint GENERATED ALWAYS AS ((actual_eligible_days::numeric*daily_rate_minor)::bigint) STORED
    CHECK (actual_total_minor BETWEEN 0 AND 9999999999999),
  balance_minor bigint GENERATED ALWAYS AS ((actual_eligible_days::numeric*daily_rate_minor-advance_minor)::bigint) STORED,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  evidence_reference text NOT NULL CHECK (char_length(btrim(evidence_reference)) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','settled')),
  prepared_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  last_prepared_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  prepared_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  confirmed_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  confirmed_at timestamptz,
  settlement_date date CHECK (settlement_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  payment_method text CHECK (payment_method IN ('bank_transfer','cash','other')),
  payment_reference text CHECK (char_length(btrim(payment_reference)) BETWEEN 1 AND 200),
  confirmation_note text CHECK (char_length(confirmation_note)<=1000),
  CHECK ((actual_departure_date IS NULL)=(actual_return_date IS NULL)),
  CHECK ((actual_departure_date IS NULL AND actual_eligible_days=0) OR
    (actual_departure_date IS NOT NULL AND actual_return_date>=actual_departure_date AND
      actual_eligible_days<=actual_return_date-actual_departure_date+1)),
  CHECK ((status='settled')=(confirmed_by_user_id IS NOT NULL)),
  CHECK ((confirmed_by_user_id IS NULL)=(confirmed_at IS NULL)),
  CHECK (confirmed_by_user_id IS NULL OR (confirmed_by_user_id<>prepared_by_user_id AND
    confirmed_by_user_id<>last_prepared_by_user_id AND confirmed_at>=updated_at)),
  CHECK ((settlement_date IS NULL)=(payment_method IS NULL) AND (settlement_date IS NULL)=(payment_reference IS NULL)),
  CHECK ((status='settled' AND actual_eligible_days::numeric*daily_rate_minor<>advance_minor)=(settlement_date IS NOT NULL)),
  CHECK (status='settled' OR confirmation_note IS NULL),
  CHECK (settlement_date IS NULL OR actual_return_date IS NULL OR settlement_date>=actual_return_date)
);
CREATE INDEX per_diem_reconciliation_status_idx ON per_diem_reconciliations(status,request_id);

CREATE FUNCTION guard_per_diem_reconciliation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE trip per_diem_requests%ROWTYPE; beneficiary bigint; paid bigint;
BEGIN
  -- Serialize reconciliation and advance recording using the parent request.
  SELECT * INTO trip FROM per_diem_requests WHERE id=NEW.request_id FOR UPDATE;
  IF NOT FOUND OR trip.status<>'approved' THEN
    RAISE EXCEPTION 'Only approved per diem requests can be reconciled' USING ERRCODE='23514';
  END IF;
  SELECT user_id INTO beneficiary FROM employees WHERE id=trip.employee_id FOR SHARE;
  SELECT COALESCE((SELECT amount_minor FROM per_diem_advances WHERE request_id=NEW.request_id),0) INTO paid;
  IF NEW.daily_rate_minor<>trip.daily_rate_minor OR NEW.advance_minor<>paid OR NEW.currency_code<>trip.currency_code
    OR beneficiary IN (NEW.prepared_by_user_id,NEW.last_prepared_by_user_id) THEN
    RAISE EXCEPTION 'Reconciliation must use the saved rate, actual advance and independent recorder' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'pending' OR NEW.prepared_by_user_id<>NEW.last_prepared_by_user_id THEN
      RAISE EXCEPTION 'Reconciliation must begin pending confirmation' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status<>'pending' OR
    ROW(NEW.request_id,NEW.daily_rate_minor,NEW.advance_minor,NEW.currency_code,NEW.prepared_by_user_id,NEW.prepared_at)
      IS DISTINCT FROM ROW(OLD.request_id,OLD.daily_rate_minor,OLD.advance_minor,OLD.currency_code,OLD.prepared_by_user_id,OLD.prepared_at) THEN
    RAISE EXCEPTION 'Confirmed reconciliation and saved financial terms are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status='settled' THEN
    IF ROW(NEW.actual_departure_date,NEW.actual_return_date,NEW.actual_eligible_days,NEW.reason,NEW.evidence_reference,
      NEW.last_prepared_by_user_id,NEW.updated_at)
      IS DISTINCT FROM ROW(OLD.actual_departure_date,OLD.actual_return_date,OLD.actual_eligible_days,OLD.reason,OLD.evidence_reference,
      OLD.last_prepared_by_user_id,OLD.updated_at) OR
      NEW.confirmed_by_user_id=beneficiary OR EXISTS (
        SELECT 1 FROM audit_logs al WHERE al.entity_type='per_diem_request' AND al.entity_id=trip.id::text
        AND al.action='per_diem_request.reconcile' AND al.actor_user_id=NEW.confirmed_by_user_id
      ) THEN
      RAISE EXCEPTION 'Confirm saved reconciliation independently without editing terms' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER per_diem_reconciliation_guard BEFORE INSERT OR UPDATE ON per_diem_reconciliations
  FOR EACH ROW EXECUTE FUNCTION guard_per_diem_reconciliation();
CREATE TRIGGER per_diem_reconciliation_no_delete BEFORE DELETE ON per_diem_reconciliations
  FOR EACH ROW EXECUTE FUNCTION protect_per_diem_history();
CREATE TRIGGER per_diem_reconciliation_version AFTER INSERT OR UPDATE ON per_diem_reconciliations
  FOR EACH ROW EXECUTE FUNCTION increment_per_diem_advance_version();

-- Once actual terms are registered, the advance snapshot is frozen even before
-- final confirmation. The balance can then be transferred/received exactly once.
CREATE OR REPLACE FUNCTION guard_per_diem_advance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE trip per_diem_requests%ROWTYPE; beneficiary bigint;
BEGIN
  SELECT * INTO trip FROM per_diem_requests WHERE id=NEW.request_id FOR UPDATE;
  IF NOT FOUND OR trip.status<>'approved' OR NEW.amount_minor>trip.total_minor
    OR NEW.currency_code<>trip.currency_code OR NEW.recorded_at<trip.approved_at
    OR EXISTS (SELECT 1 FROM per_diem_reconciliations WHERE request_id=NEW.request_id) THEN
    RAISE EXCEPTION 'Advance must be within an approved unreconciled per diem request' USING ERRCODE='23514';
  END IF;
  SELECT user_id INTO beneficiary FROM employees WHERE id=trip.employee_id FOR SHARE;
  IF NEW.recorded_by_user_id IN (trip.approved_by_user_id,beneficiary) THEN
    RAISE EXCEPTION 'Payment recorder must be independent of approving user and employee' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
