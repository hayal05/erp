-- Phase 1: independent staff-loan foundation. No payroll calculation or
-- deduction-item changes, no default loan policy, and no existing data updates.
CREATE TABLE staff_loan_types (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (char_length(description)<=1000),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX staff_loan_types_name_key ON staff_loan_types(lower(btrim(name)));

CREATE TABLE staff_loans (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  loan_type_id bigint NOT NULL REFERENCES staff_loan_types(id) ON DELETE RESTRICT,
  loan_type_name text NOT NULL CHECK (char_length(btrim(loan_type_name)) BETWEEN 1 AND 100),
  purpose text NOT NULL CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 1000),
  principal_minor bigint NOT NULL CHECK (principal_minor BETWEEN 1 AND 9999999999999),
  currency_code text NOT NULL DEFAULT 'ETB' CHECK (currency_code ~ '^[A-Z]{3}$'),
  repayment_months integer NOT NULL CHECK (repayment_months>0 AND repayment_months<=principal_minor),
  repayment_start_month date NOT NULL CHECK (extract(day FROM repayment_start_month)=1
    AND repayment_start_month BETWEEN DATE '0001-01-01' AND DATE '9999-12-01'),
  schedule_version integer NOT NULL DEFAULT 1 CHECK (schedule_version>0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','active','paused','repaid','rejected','cancelled')),
  remarks text NOT NULL DEFAULT '' CHECK (char_length(remarks)<=1000),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  submitted_at timestamptz,
  approved_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  CHECK ((submitted_by_user_id IS NULL)=(submitted_at IS NULL)),
  CHECK ((approved_by_user_id IS NULL)=(approved_at IS NULL)),
  CHECK (approved_by_user_id IS NULL OR (submitted_by_user_id IS NOT NULL AND submitted_by_user_id<>approved_by_user_id AND approved_at>=submitted_at)),
  CHECK (status NOT IN ('approved','active','paused','repaid') OR approved_by_user_id IS NOT NULL),
  -- Validate the whole term without depending on a fixed 12-month limit or
  -- overflowing a date by adding an arbitrary integer interval.
  CHECK (extract(year FROM repayment_start_month)*12 + extract(month FROM repayment_start_month)+repayment_months-1 <= 9999*12+12)
);
CREATE INDEX staff_loans_employee_idx ON staff_loans(employee_id,id DESC);
CREATE INDEX staff_loans_status_idx ON staff_loans(status,id DESC);
CREATE INDEX staff_loans_type_idx ON staff_loans(loan_type_id);

-- An approved loan's original borrower, category and principal are historical
-- facts. Later adjustments may change the remaining schedule, not those facts.
CREATE FUNCTION protect_staff_loan_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.approved_by_user_id IS NOT NULL AND
    ROW(NEW.employee_id,NEW.loan_type_id,NEW.loan_type_name,NEW.principal_minor,NEW.currency_code,NEW.approved_by_user_id,NEW.approved_at)
    IS DISTINCT FROM ROW(OLD.employee_id,OLD.loan_type_id,OLD.loan_type_name,OLD.principal_minor,OLD.currency_code,OLD.approved_by_user_id,OLD.approved_at) THEN
    RAISE EXCEPTION 'Approved staff loan identity and principal cannot be changed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_identity_guard BEFORE UPDATE ON staff_loans
  FOR EACH ROW EXECUTE FUNCTION protect_staff_loan_identity();

-- Schedule versions retain the original plan if the term is later rescheduled.
CREATE TABLE staff_loan_installments (
  loan_id bigint NOT NULL REFERENCES staff_loans(id) ON DELETE RESTRICT,
  schedule_version integer NOT NULL CHECK (schedule_version>0),
  installment_no integer NOT NULL CHECK (installment_no>0),
  due_month date NOT NULL CHECK (extract(day FROM due_month)=1 AND due_month BETWEEN DATE '0001-01-01' AND DATE '9999-12-01'),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 9999999999999),
  PRIMARY KEY (loan_id,schedule_version,installment_no),
  UNIQUE (loan_id,schedule_version,due_month)
);
CREATE INDEX staff_loan_installments_due_idx ON staff_loan_installments(due_month,loan_id);

-- A transaction records actual movement of principal, not a proposed payroll
-- deduction. All amounts are positive minor units; direction is defined by kind.
CREATE TABLE staff_loan_transactions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  loan_id bigint NOT NULL REFERENCES staff_loans(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('disbursement','direct_repayment','payroll_repayment')),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 9999999999999),
  transaction_date date NOT NULL,
  request_key text NOT NULL UNIQUE CHECK (char_length(btrim(request_key)) BETWEEN 1 AND 200),
  payroll_entry_id bigint REFERENCES payroll_entries(id) ON DELETE RESTRICT,
  recorded_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  remarks text NOT NULL DEFAULT '' CHECK (char_length(remarks)<=1000),
  CHECK ((kind='payroll_repayment')=(payroll_entry_id IS NOT NULL))
);
CREATE INDEX staff_loan_transactions_loan_idx ON staff_loan_transactions(loan_id,id);
CREATE UNIQUE INDEX staff_loan_one_disbursement ON staff_loan_transactions(loan_id) WHERE kind='disbursement';
CREATE UNIQUE INDEX staff_loan_one_payroll_repayment ON staff_loan_transactions(loan_id,payroll_entry_id) WHERE kind='payroll_repayment';

CREATE TABLE staff_loan_adjustments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  loan_id bigint NOT NULL REFERENCES staff_loans(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('pause','resume','reschedule')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  previous_terms jsonb NOT NULL CHECK (jsonb_typeof(previous_terms)='object'),
  new_terms jsonb NOT NULL CHECK (jsonb_typeof(new_terms)='object'),
  recorded_by_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_loan_adjustments_loan_idx ON staff_loan_adjustments(loan_id,id);

CREATE FUNCTION protect_staff_loan_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Staff loan history cannot be modified or deleted';
END;
$$;
CREATE TRIGGER staff_loan_transaction_immutable BEFORE UPDATE OR DELETE ON staff_loan_transactions
  FOR EACH ROW EXECUTE FUNCTION protect_staff_loan_history();
CREATE TRIGGER staff_loan_adjustment_immutable BEFORE UPDATE OR DELETE ON staff_loan_adjustments
  FOR EACH ROW EXECUTE FUNCTION protect_staff_loan_history();

-- Protect the principal ledger even if a later service bypasses its prechecks.
-- Updating the parent version serializes concurrent entries, including under
-- repeatable-read isolation (a competing writer must retry its transaction).
CREATE FUNCTION validate_staff_loan_transaction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE loan staff_loans%ROWTYPE; outstanding numeric; disbursement_date date;
BEGIN
  UPDATE staff_loans SET version=version+1,updated_at=now() WHERE id=NEW.loan_id RETURNING * INTO loan;
  IF NOT FOUND THEN RAISE EXCEPTION 'Staff loan not found' USING ERRCODE='23503'; END IF;
  SELECT COALESCE(sum(CASE WHEN kind='disbursement' THEN amount_minor ELSE -amount_minor END),0),
    min(transaction_date) FILTER (WHERE kind='disbursement')
    INTO outstanding,disbursement_date FROM staff_loan_transactions WHERE loan_id=loan.id;
  IF NEW.kind='disbursement' THEN
    IF loan.status<>'approved' OR disbursement_date IS NOT NULL OR NEW.amount_minor<>loan.principal_minor THEN
      RAISE EXCEPTION 'Disbursement must match the approved principal and occur once' USING ERRCODE='23514';
    END IF;
  ELSE
    IF loan.status NOT IN ('active','paused') OR disbursement_date IS NULL OR NEW.transaction_date<disbursement_date OR NEW.amount_minor>outstanding THEN
      RAISE EXCEPTION 'Repayment requires a disbursed loan and cannot exceed the outstanding principal' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='payroll_repayment' AND (loan.status<>'active' OR NOT EXISTS (
      SELECT 1 FROM payroll_entries e JOIN payroll_periods p ON p.id=e.period_id
      WHERE e.id=NEW.payroll_entry_id AND e.employee_id=loan.employee_id AND p.status='paid' AND p.paid_on=NEW.transaction_date
    )) THEN
      RAISE EXCEPTION 'Payroll repayment requires a paid payroll entry for the same employee and an active loan' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_transaction_guard BEFORE INSERT ON staff_loan_transactions
  FOR EACH ROW EXECUTE FUNCTION validate_staff_loan_transaction();

-- Balances are derived, never mutable or duplicated on the loan master.
CREATE VIEW staff_loan_balances AS
SELECT l.id AS loan_id,
  COALESCE(t.disbursed_minor,0)::bigint AS disbursed_minor,
  COALESCE(t.repaid_minor,0)::bigint AS repaid_minor,
  (COALESCE(t.disbursed_minor,0)-COALESCE(t.repaid_minor,0))::bigint AS outstanding_minor
FROM staff_loans l LEFT JOIN (
  SELECT loan_id,
    sum(amount_minor) FILTER (WHERE kind='disbursement') AS disbursed_minor,
    sum(amount_minor) FILTER (WHERE kind<>'disbursement') AS repaid_minor
  FROM staff_loan_transactions GROUP BY loan_id
) t ON t.loan_id=l.id;
