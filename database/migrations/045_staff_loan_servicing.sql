-- Keep original principal and the immutable historical schedules. This offset
-- records principal already repaid when the current schedule was established.
ALTER TABLE staff_loans ADD COLUMN schedule_repaid_minor bigint NOT NULL DEFAULT 0
  CHECK (schedule_repaid_minor>=0 AND schedule_repaid_minor<principal_minor);
ALTER TABLE staff_loan_adjustments
  ADD COLUMN loan_version integer CHECK (loan_version>0),
  ADD COLUMN approved_by_user_id bigint REFERENCES users(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX staff_loan_adjustment_version_unique ON staff_loan_adjustments(loan_id,loan_version)
  WHERE loan_version IS NOT NULL;

-- Old direct repayments without receipt details remain readable. Every new
-- direct payment requires evidence and a unique receipt reference per loan.
CREATE UNIQUE INDEX staff_loan_direct_receipt_unique ON staff_loan_transactions(loan_id,lower(btrim(payment_reference)))
  WHERE kind='direct_repayment' AND payment_reference IS NOT NULL;
CREATE FUNCTION guard_direct_staff_loan_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE borrower bigint;
BEGIN
  IF NEW.kind<>'direct_repayment' THEN RETURN NEW; END IF;
  SELECT e.user_id INTO borrower FROM staff_loans l JOIN employees e ON e.id=l.employee_id WHERE l.id=NEW.loan_id;
  IF NEW.payment_method IS NULL OR NEW.payment_reference IS NULL OR NEW.recorded_by_user_id=borrower THEN
    RAISE EXCEPTION 'Direct repayment requires receipt evidence and an independent recorder' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_direct_payment_guard BEFORE INSERT ON staff_loan_transactions
  FOR EACH ROW EXECUTE FUNCTION guard_direct_staff_loan_payment();

CREATE FUNCTION staff_loan_terms(loan staff_loans) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('status',loan.status,'scheduleVersion',loan.schedule_version,
    'repaymentMonths',loan.repayment_months,'repaymentStartMonth',to_char(loan.repayment_start_month,'YYYY-MM-DD'),
    'scheduleRepaidMinor',loan.schedule_repaid_minor,'schedulePrincipalMinor',loan.principal_minor-loan.schedule_repaid_minor)
$$;

-- A reschedule can only establish a new version against the ledger balance at
-- that instant. An approved unpaid payroll's reservation cannot be invalidated.
CREATE FUNCTION guard_staff_loan_servicing_terms() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE changed boolean; adjusted boolean; paid bigint; remaining bigint;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.schedule_repaid_minor<>0 THEN RAISE EXCEPTION 'A draft must start with an unrepaid schedule' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  changed:=ROW(OLD.repayment_months,OLD.repayment_start_month,OLD.schedule_version,OLD.schedule_repaid_minor)
    IS DISTINCT FROM ROW(NEW.repayment_months,NEW.repayment_start_month,NEW.schedule_version,NEW.schedule_repaid_minor);
  adjusted:=OLD.status IN ('active','paused') AND (changed OR (OLD.status<>NEW.status AND NEW.status IN ('active','paused')));
  IF NOT adjusted THEN
    IF OLD.schedule_repaid_minor<>NEW.schedule_repaid_minor THEN RAISE EXCEPTION 'Schedule payment offset is immutable outside rescheduling' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.version<>OLD.version+1 OR EXISTS(SELECT 1 FROM staff_loan_payroll_reservations WHERE loan_id=OLD.id AND reserved_minor>0) THEN
    RAISE EXCEPTION 'Loan adjustment requires the current version and no reserved payroll deductions' USING ERRCODE='23514';
  END IF;
  SELECT repaid_minor,outstanding_minor INTO paid,remaining FROM staff_loan_balances WHERE loan_id=OLD.id;
  IF remaining<=0 THEN RAISE EXCEPTION 'Only outstanding loans may be adjusted' USING ERRCODE='23514'; END IF;
  IF changed AND (NEW.status<>OLD.status OR NEW.schedule_version<>OLD.schedule_version+1 OR
    NEW.schedule_repaid_minor<>paid OR NEW.repayment_months>remaining) THEN
    RAISE EXCEPTION 'Rescheduling must use the unpaid principal and establish the next schedule version' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_servicing_terms_guard BEFORE INSERT OR UPDATE ON staff_loans
  FOR EACH ROW EXECUTE FUNCTION guard_staff_loan_servicing_terms();

-- Submitted schedules cannot be rewritten. A new version permits only the
-- precise installments for that version; a complete version admits no more rows.
CREATE OR REPLACE FUNCTION guard_staff_loan_installment_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE loan staff_loans%ROWTYPE; principal bigint;
BEGIN
  SELECT * INTO loan FROM staff_loans WHERE id=NEW.loan_id FOR SHARE;
  IF NOT FOUND OR NEW.schedule_version<>loan.schedule_version OR
    (loan.status<>'draft' AND (loan.status NOT IN ('active','paused') OR loan.schedule_version<=1)) THEN
    RAISE EXCEPTION 'Only the current draft or revised loan schedule accepts installments' USING ERRCODE='23514';
  END IF;
  IF loan.status<>'draft' THEN
    principal:=loan.principal_minor-loan.schedule_repaid_minor;
    IF NEW.installment_no>loan.repayment_months OR
      NEW.due_month<>(loan.repayment_start_month+make_interval(months=>NEW.installment_no-1))::date OR
      NEW.amount_minor<>(CASE WHEN NEW.installment_no=loan.repayment_months
        THEN principal-(principal/loan.repayment_months)*(loan.repayment_months-1) ELSE principal/loan.repayment_months END) THEN
      RAISE EXCEPTION 'Revised installments must reconcile exactly with the unpaid principal' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION guard_staff_loan_adjustment_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE loan staff_loans%ROWTYPE; borrower bigint;
BEGIN
  SELECT * INTO loan FROM staff_loans WHERE id=NEW.loan_id FOR UPDATE;
  SELECT user_id INTO borrower FROM employees WHERE id=loan.employee_id;
  IF NEW.loan_version IS DISTINCT FROM loan.version OR NEW.new_terms IS DISTINCT FROM staff_loan_terms(loan) OR
    NEW.recorded_by_user_id=borrower OR (NEW.approved_by_user_id IS NOT NULL AND NEW.approved_by_user_id IN (borrower,NEW.recorded_by_user_id)) THEN
    RAISE EXCEPTION 'Adjustment history must identify the current loan version and independent staff' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_adjustment_event_guard BEFORE INSERT ON staff_loan_adjustments
  FOR EACH ROW EXECUTE FUNCTION guard_staff_loan_adjustment_event();

-- Check complete history and schedules at transaction commit, after the
-- service has inserted the new immutable installment rows and adjustment event.
CREATE FUNCTION require_staff_loan_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE action text; n integer; principal bigint;
BEGIN
  IF OLD.status NOT IN ('active','paused') THEN RETURN NEW; END IF;
  IF NEW.schedule_version<>OLD.schedule_version THEN action:='reschedule';
  ELSIF OLD.status='active' AND NEW.status='paused' THEN action:='pause';
  ELSIF OLD.status='paused' AND NEW.status='active' THEN action:='resume';
  ELSE RETURN NEW;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM staff_loan_adjustments a WHERE a.loan_id=NEW.id AND a.loan_version=NEW.version
    AND a.kind=action AND a.previous_terms=staff_loan_terms(OLD) AND a.new_terms=staff_loan_terms(NEW)) THEN
    RAISE EXCEPTION 'Loan adjustment requires immutable decision history' USING ERRCODE='23514';
  END IF;
  IF action='reschedule' THEN
    principal:=NEW.principal_minor-NEW.schedule_repaid_minor;
    SELECT count(*) INTO n FROM staff_loan_installments WHERE loan_id=NEW.id AND schedule_version=NEW.schedule_version;
    IF n<>NEW.repayment_months OR EXISTS(SELECT 1 FROM staff_loan_installments i WHERE i.loan_id=NEW.id AND i.schedule_version=NEW.schedule_version
      AND (i.installment_no>NEW.repayment_months OR i.due_month<>(NEW.repayment_start_month+make_interval(months=>i.installment_no-1))::date
        OR i.amount_minor<>CASE WHEN i.installment_no=NEW.repayment_months THEN principal-(principal/NEW.repayment_months)*(NEW.repayment_months-1)
          ELSE principal/NEW.repayment_months END)) THEN
      RAISE EXCEPTION 'Loan adjustment requires a complete exact revised schedule' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER staff_loan_adjustment_complete AFTER UPDATE ON staff_loans
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_staff_loan_adjustment();

-- Payroll compares accrued installments to payments against the current version.
CREATE OR REPLACE FUNCTION guard_staff_loan_payroll_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item record; loan staff_loans%ROWTYPE; available numeric;
BEGIN
  IF OLD.status<>'draft' OR NEW.status NOT IN ('approved','paid') THEN RETURN NEW; END IF;
  FOR item IN SELECT i.source_id,i.amount_minor,e.id AS entry_id,e.employee_id,e.net_minor,e.other_deductions_minor
    FROM payroll_entry_items i JOIN payroll_entries e ON e.id=i.entry_id
    WHERE e.period_id=NEW.id AND i.kind='staff_loan_repayment' ORDER BY i.source_id
  LOOP
    -- Serialize competing reservations and repayments even under repeatable read.
    UPDATE staff_loans SET version=version+1,updated_at=now() WHERE id=item.source_id RETURNING * INTO loan;
    IF NOT FOUND OR NEW.status<>'approved' OR loan.status<>'active' OR
      loan.employee_id<>item.employee_id OR item.net_minor<0 OR
      loan.currency_code IS DISTINCT FROM (NEW.config_snapshot->'settings'->>'currencyCode') THEN
      RAISE EXCEPTION 'Staff loan is not eligible for the reviewed payroll deduction'
        USING ERRCODE='23514',CONSTRAINT='staff_loan_payroll_approval';
    END IF;
    SELECT least(b.outstanding_minor,
      COALESCE((SELECT sum(amount_minor) FROM staff_loan_installments
        WHERE loan_id=loan.id AND schedule_version=loan.schedule_version AND due_month<=NEW.period_month),0)-(b.repaid_minor-loan.schedule_repaid_minor))
      -COALESCE(r.reserved_minor,0) INTO available
    FROM staff_loan_balances b LEFT JOIN staff_loan_payroll_reservations r USING(loan_id)
    WHERE b.loan_id=loan.id;
    IF item.amount_minor>greatest(0,available) OR NOT EXISTS(
      SELECT 1 FROM staff_loan_transactions t WHERE t.loan_id=loan.id AND t.kind='disbursement'
      AND date_trunc('month',t.transaction_date)::date<=NEW.period_month
    ) THEN
      RAISE EXCEPTION 'Staff loan deduction exceeds the unreserved scheduled amount'
        USING ERRCODE='23514',CONSTRAINT='staff_loan_payroll_approval';
    END IF;
    IF item.other_deductions_minor<>(SELECT COALESCE(sum(i.amount_minor),0) FROM payroll_entry_items i
       WHERE i.entry_id=item.entry_id AND i.kind<>'other_tax') THEN
      RAISE EXCEPTION 'Payroll deduction breakdown must reconcile with the entry total'
        USING ERRCODE='23514',CONSTRAINT='staff_loan_payroll_approval';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
