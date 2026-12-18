-- Optional cash benefits follow the itemized allowance shape, but are separate lists.
-- Null preserves historical payroll and pre-benefit salary packages.
ALTER TABLE positions ADD COLUMN benefits jsonb CHECK (valid_allowances(benefits, 30));
ALTER TABLE position_job_grades ADD COLUMN benefits jsonb CHECK (valid_allowances(benefits, 30));
ALTER TABLE salary_profiles ADD COLUMN benefits jsonb CHECK (valid_allowances(benefits, 60));
ALTER TABLE payroll_entries ADD COLUMN benefit_minor bigint CHECK (benefit_minor BETWEEN 0 AND 9999999999999),
  ADD COLUMN benefits jsonb,
  ADD CONSTRAINT payroll_entries_benefits CHECK (
    (benefits IS NULL AND benefit_minor IS NULL)
    OR (benefits IS NOT NULL AND benefit_minor IS NOT NULL AND valid_allowances(benefits, 60, benefit_minor))
  ),
  DROP CONSTRAINT payroll_entries_gross,
  ADD CONSTRAINT payroll_entries_gross CHECK (gross_minor = basic_minor + allowance_minor + COALESCE(benefit_minor, 0));
