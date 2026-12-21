-- A loan fund transfer remits money already withheld from paid payroll.
-- It is a separate settlement record, never a second staff loan repayment.
ALTER TABLE payroll_settlements DROP CONSTRAINT payroll_settlements_kind_check;
ALTER TABLE payroll_settlements ADD CONSTRAINT payroll_settlements_kind_check
  CHECK (kind IN ('income_tax','pension','staff_loan_repayment'));

-- One voucher may cover different periods, but must not be recorded twice
-- for the same loan-fund settlement period.
CREATE UNIQUE INDEX payroll_loan_fund_reference_uq
  ON payroll_settlements(period_id,lower(btrim(reference))) WHERE kind='staff_loan_repayment';

-- Paid payroll rows are immutable. A separate write-lock anchor makes two
-- loan-fund payments against the same period conflict even under repeatable read.
CREATE TABLE payroll_loan_settlement_locks (
  period_id bigint PRIMARY KEY REFERENCES payroll_periods(id) ON DELETE RESTRICT,
  version bigint NOT NULL DEFAULT 1 CHECK (version>0)
);

CREATE OR REPLACE FUNCTION guard_payroll_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text; payroll_paid_on date; liability numeric; settled numeric;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Settlement records cannot be edited or deleted'; END IF;
  SELECT status,paid_on INTO st,payroll_paid_on FROM payroll_periods WHERE id=NEW.period_id FOR UPDATE;
  IF st IS DISTINCT FROM 'paid' THEN RAISE EXCEPTION 'Only paid payrolls can be settled'; END IF;
  IF NEW.kind='staff_loan_repayment' THEN
    IF NEW.payment_date<payroll_paid_on THEN
      RAISE EXCEPTION 'Loan fund transfer cannot precede the paid payroll' USING ERRCODE='23514',CONSTRAINT='loan_fund_settlement_date';
    END IF;
    INSERT INTO payroll_loan_settlement_locks(period_id) VALUES(NEW.period_id)
      ON CONFLICT(period_id) DO UPDATE SET version=payroll_loan_settlement_locks.version+1;
    SELECT COALESCE(sum(i.amount_minor),0) INTO liability
      FROM payroll_entry_items i JOIN payroll_entries e ON e.id=i.entry_id
      WHERE e.period_id=NEW.period_id AND i.kind='staff_loan_repayment';
  ELSE
    SELECT COALESCE(sum(CASE WHEN NEW.kind='income_tax' THEN income_tax_minor
      ELSE employee_pension_minor + employer_pension_minor END),0) INTO liability
      FROM payroll_entries WHERE period_id=NEW.period_id;
  END IF;
  SELECT COALESCE(sum(amount_minor),0) INTO settled FROM payroll_settlements
    WHERE period_id=NEW.period_id AND kind=NEW.kind;
  IF settled + NEW.amount_minor > liability THEN
    RAISE EXCEPTION 'Settlement exceeds the remaining payable balance' USING ERRCODE='23514',CONSTRAINT='settlement_payable_balance';
  END IF;
  RETURN NEW;
END;
$$;
