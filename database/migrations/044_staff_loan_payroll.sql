-- Phase 4: separate automatic staff loan repayments from legacy manual deductions.
-- Do not rewrite any existing payroll entries or snapshots.
ALTER TABLE payroll_entry_items DROP CONSTRAINT payroll_entry_items_kind_check;
ALTER TABLE payroll_entry_items ADD CONSTRAINT payroll_entry_items_kind_check
  CHECK (kind IN ('other_tax','advance','loan','penalty','other','absence','unpaid_leave','staff_loan_repayment')),
  ADD CONSTRAINT payroll_staff_loan_item_shape CHECK (kind<>'staff_loan_repayment' OR
    (source_id IS NOT NULL AND source_id>0 AND amount_minor>0 AND rate IS NULL AND base_minor IS NULL));
CREATE UNIQUE INDEX payroll_staff_loan_item_unique ON payroll_entry_items(source_id,entry_id)
  WHERE kind='staff_loan_repayment';

-- A reviewed deduction is reserved, not repaid, until the payroll is paid.
CREATE VIEW staff_loan_payroll_reservations AS
SELECT i.source_id AS loan_id,sum(i.amount_minor)::bigint AS reserved_minor
FROM payroll_entry_items i JOIN payroll_entries e ON e.id=i.entry_id
JOIN payroll_periods p ON p.id=e.period_id
WHERE i.kind='staff_loan_repayment' AND p.status='approved'
GROUP BY i.source_id;

CREATE FUNCTION guard_staff_loan_payroll_approval() RETURNS trigger LANGUAGE plpgsql AS $$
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
        WHERE loan_id=loan.id AND schedule_version=loan.schedule_version AND due_month<=NEW.period_month),0)-b.repaid_minor)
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
CREATE TRIGGER staff_loan_payroll_approval_guard BEFORE UPDATE ON payroll_periods
  FOR EACH ROW EXECUTE FUNCTION guard_staff_loan_payroll_approval();

-- The earlier transaction guard takes the parent write lock before this
-- alphabetically later trigger. No repayment may consume another payroll's reservation.
CREATE FUNCTION guard_staff_loan_payroll_repayment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE available numeric;
BEGIN
  IF NEW.kind='disbursement' THEN RETURN NEW; END IF;
  SELECT b.outstanding_minor-COALESCE(r.reserved_minor,0) INTO available
  FROM staff_loan_balances b LEFT JOIN staff_loan_payroll_reservations r USING(loan_id)
  WHERE b.loan_id=NEW.loan_id;
  IF NEW.amount_minor>available OR (NEW.kind='payroll_repayment' AND NOT EXISTS(
    SELECT 1 FROM payroll_entry_items i WHERE i.entry_id=NEW.payroll_entry_id
      AND i.kind='staff_loan_repayment' AND i.source_id=NEW.loan_id AND i.amount_minor=NEW.amount_minor
  )) THEN
    RAISE EXCEPTION 'Repayment must match approved payroll and respect reserved principal'
      USING ERRCODE='23514',CONSTRAINT='staff_loan_payroll_repayment';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_transaction_reservation_guard BEFORE INSERT ON staff_loan_transactions
  FOR EACH ROW EXECUTE FUNCTION guard_staff_loan_payroll_repayment();

-- A paid period and its loan ledger entries must commit together.
CREATE FUNCTION require_staff_loan_payroll_postings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='paid' AND OLD.status<>'paid' AND EXISTS(
    SELECT 1 FROM payroll_entries e JOIN payroll_entry_items i ON i.entry_id=e.id
    WHERE e.period_id=NEW.id AND i.kind='staff_loan_repayment' AND NOT EXISTS(
      SELECT 1 FROM staff_loan_transactions t WHERE t.loan_id=i.source_id AND t.payroll_entry_id=e.id
        AND t.kind='payroll_repayment' AND t.amount_minor=i.amount_minor AND t.transaction_date=NEW.paid_on
    )
  ) THEN
    RAISE EXCEPTION 'All staff loan payroll repayments must be posted with the paid payroll'
      USING ERRCODE='23514',CONSTRAINT='staff_loan_payroll_postings';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER staff_loan_payroll_postings_guard AFTER UPDATE ON payroll_periods
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_staff_loan_payroll_postings();

-- Future pause features must preserve commitments already frozen in payroll.
CREATE FUNCTION guard_reserved_staff_loan_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status='active' AND NEW.status='paused' AND EXISTS(
    SELECT 1 FROM staff_loan_payroll_reservations WHERE loan_id=OLD.id AND reserved_minor>0
  ) THEN
    RAISE EXCEPTION 'An approved unpaid payroll has reserved this staff loan'
      USING ERRCODE='23514',CONSTRAINT='staff_loan_payroll_reservation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_loan_reserved_status_guard BEFORE UPDATE ON staff_loans
  FOR EACH ROW EXECUTE FUNCTION guard_reserved_staff_loan_status();
