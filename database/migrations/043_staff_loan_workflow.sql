-- Phase 3: operational approval and recording of actual disbursement.
-- New constraints are additive; existing payroll and loan amount records are not rewritten.
ALTER TABLE staff_loan_transactions
  ADD COLUMN payment_method text CHECK (payment_method IN ('bank_transfer','cash','other')),
  ADD COLUMN payment_reference text CHECK (char_length(btrim(payment_reference)) BETWEEN 1 AND 200),
  ADD CONSTRAINT staff_loan_payment_details_pair CHECK ((payment_method IS NULL)=(payment_reference IS NULL));

CREATE TABLE staff_loan_workflow_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  loan_id bigint NOT NULL REFERENCES staff_loans(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('submit','approve','reject','cancel','disburse')),
  from_status text NOT NULL,
  to_status text NOT NULL,
  actor_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL DEFAULT '' CHECK (char_length(note)<=1000),
  UNIQUE(loan_id,action),
  CHECK (
    (action='submit' AND from_status='draft' AND to_status='pending') OR
    (action='approve' AND from_status='pending' AND to_status='approved') OR
    (action='reject' AND from_status='pending' AND to_status='rejected') OR
    (action='cancel' AND from_status IN ('draft','pending','approved') AND to_status='cancelled') OR
    (action='disburse' AND from_status='approved' AND to_status='active')
  ),
  CHECK (action NOT IN ('reject','cancel') OR btrim(note)<>'')
);
CREATE INDEX staff_loan_workflow_events_loan_idx ON staff_loan_workflow_events(loan_id,id);
CREATE TRIGGER staff_loan_workflow_immutable BEFORE UPDATE OR DELETE ON staff_loan_workflow_events
  FOR EACH ROW EXECUTE FUNCTION protect_staff_loan_history();

-- Installed separately from migration 042 so existing deployed history remains intact.
-- Draft schedules may be replaced only by creating a new version; submitted
-- schedules and historical versions cannot be silently edited.
CREATE FUNCTION guard_staff_loan_installment_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE loan staff_loans%ROWTYPE;
BEGIN
  SELECT * INTO loan FROM staff_loans WHERE id=NEW.loan_id FOR SHARE;
  IF NOT FOUND OR loan.status<>'draft' OR NEW.schedule_version<>loan.schedule_version THEN
    RAISE EXCEPTION 'Only the current draft schedule accepts installments' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_installment_insert_guard BEFORE INSERT ON staff_loan_installments
  FOR EACH ROW EXECUTE FUNCTION guard_staff_loan_installment_insert();
CREATE TRIGGER staff_loan_installment_immutable BEFORE UPDATE OR DELETE ON staff_loan_installments
  FOR EACH ROW EXECUTE FUNCTION protect_staff_loan_history();

CREATE FUNCTION guard_staff_loan_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE borrower bigint;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'draft' OR NEW.submitted_by_user_id IS NOT NULL OR NEW.approved_by_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'Staff loans must start as a draft' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status<>'draft' AND
    ROW(NEW.employee_id,NEW.loan_type_id,NEW.loan_type_name,NEW.principal_minor,NEW.currency_code,NEW.purpose,NEW.remarks,
        NEW.submitted_by_user_id,NEW.submitted_at)
      IS DISTINCT FROM
    ROW(OLD.employee_id,OLD.loan_type_id,OLD.loan_type_name,OLD.principal_minor,OLD.currency_code,OLD.purpose,OLD.remarks,
        OLD.submitted_by_user_id,OLD.submitted_at) THEN
    RAISE EXCEPTION 'Submitted loan details are immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.status<>'draft' AND OLD.status NOT IN ('active','paused') AND
    ROW(NEW.repayment_months,NEW.repayment_start_month,NEW.schedule_version) IS DISTINCT FROM
    ROW(OLD.repayment_months,OLD.repayment_start_month,OLD.schedule_version) THEN
    RAISE EXCEPTION 'Submitted repayment schedule is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status=OLD.status THEN
    IF ROW(NEW.submitted_by_user_id,NEW.submitted_at,NEW.approved_by_user_id,NEW.approved_at)
      IS DISTINCT FROM ROW(OLD.submitted_by_user_id,OLD.submitted_at,OLD.approved_by_user_id,OLD.approved_at) THEN
      RAISE EXCEPTION 'Workflow metadata requires a valid status transition' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT (
    (OLD.status='draft' AND NEW.status IN ('pending','cancelled')) OR
    (OLD.status='pending' AND NEW.status IN ('approved','rejected','cancelled')) OR
    (OLD.status='approved' AND NEW.status IN ('active','cancelled')) OR
    (OLD.status='active' AND NEW.status IN ('paused','repaid')) OR
    (OLD.status='paused' AND NEW.status IN ('active','repaid'))
  ) THEN RAISE EXCEPTION 'Invalid staff loan status transition' USING ERRCODE='23514'; END IF;
  IF NEW.status='pending' THEN
    IF NEW.submitted_by_user_id IS NULL OR NEW.submitted_at IS NULL OR NEW.approved_by_user_id IS NOT NULL OR
      (SELECT count(*) FROM staff_loan_installments i WHERE i.loan_id=NEW.id AND i.schedule_version=NEW.schedule_version)<>NEW.repayment_months OR
      EXISTS (SELECT 1 FROM staff_loan_installments i WHERE i.loan_id=NEW.id AND i.schedule_version=NEW.schedule_version
        AND (i.installment_no>NEW.repayment_months OR
             i.due_month<>(NEW.repayment_start_month+make_interval(months=>i.installment_no-1))::date OR
             i.amount_minor<>CASE WHEN i.installment_no=NEW.repayment_months
                THEN NEW.principal_minor-(NEW.principal_minor/NEW.repayment_months)*(NEW.repayment_months-1)
                ELSE NEW.principal_minor/NEW.repayment_months END)) THEN
      RAISE EXCEPTION 'Submitting a loan requires a complete exact repayment schedule' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.status='approved' THEN
    SELECT user_id INTO borrower FROM employees WHERE id=NEW.employee_id;
    IF NEW.approved_by_user_id IS NULL OR NEW.approved_by_user_id IN (NEW.created_by_user_id,NEW.submitted_by_user_id,borrower) THEN
      RAISE EXCEPTION 'Loan approval must be independent of the creator, submitter and borrower' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.status='active' AND OLD.status='approved' THEN
    IF NOT EXISTS (SELECT 1 FROM staff_loan_transactions t WHERE t.loan_id=NEW.id AND t.kind='disbursement' AND t.amount_minor=NEW.principal_minor) THEN
      RAISE EXCEPTION 'A loan must be disbursed before activation' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.status='repaid' AND (
    NOT EXISTS (SELECT 1 FROM staff_loan_transactions t WHERE t.loan_id=NEW.id AND t.kind='disbursement') OR
    EXISTS (SELECT 1 FROM staff_loan_balances b WHERE b.loan_id=NEW.id AND b.outstanding_minor<>0)
  ) THEN
    RAISE EXCEPTION 'A loan cannot be marked repaid while principal remains outstanding' USING ERRCODE='23514';
  ELSIF NEW.status='cancelled' AND EXISTS (SELECT 1 FROM staff_loan_transactions t WHERE t.loan_id=NEW.id AND t.kind='disbursement') THEN
    RAISE EXCEPTION 'A disbursed loan cannot be cancelled' USING ERRCODE='23514';
  END IF;
  -- Only submission and approval may set their respective identities.
  IF NEW.status<>'pending' AND ROW(NEW.submitted_by_user_id,NEW.submitted_at) IS DISTINCT FROM ROW(OLD.submitted_by_user_id,OLD.submitted_at) THEN
    RAISE EXCEPTION 'Submission metadata cannot be changed' USING ERRCODE='23514';
  END IF;
  IF NEW.status<>'approved' AND ROW(NEW.approved_by_user_id,NEW.approved_at) IS DISTINCT FROM ROW(OLD.approved_by_user_id,OLD.approved_at) THEN
    RAISE EXCEPTION 'Approval metadata cannot be changed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_workflow_guard BEFORE INSERT OR UPDATE ON staff_loans
  FOR EACH ROW EXECUTE FUNCTION guard_staff_loan_workflow();

-- Database backstop for new financial records. Existing historical entries
-- without reference/method are preserved by the nullable additive columns.
CREATE FUNCTION guard_staff_loan_disbursement_details() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE loan staff_loans%ROWTYPE; borrower bigint;
BEGIN
  IF NEW.kind<>'disbursement' THEN RETURN NEW; END IF;
  SELECT * INTO loan FROM staff_loans WHERE id=NEW.loan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Staff loan not found' USING ERRCODE='23503'; END IF;
  SELECT user_id INTO borrower FROM employees WHERE id=loan.employee_id;
  IF NEW.payment_method IS NULL OR NEW.payment_reference IS NULL OR NEW.recorded_by_user_id IN (loan.approved_by_user_id,borrower) THEN
    RAISE EXCEPTION 'Disbursement requires payment evidence and a recorder independent of the approver and borrower' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_disbursement_details_guard BEFORE INSERT ON staff_loan_transactions
  FOR EACH ROW EXECUTE FUNCTION guard_staff_loan_disbursement_details();
