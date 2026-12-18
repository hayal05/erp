-- Existing interns may not yet have a recorded duration; never invent one.
-- Non-interns cannot have a probation period, and a recorded duration is positive.
ALTER TABLE employees
  ADD COLUMN probation_days integer,
  ADD CONSTRAINT employees_intern_probation_days_valid CHECK (
    probation_days IS NULL OR (employment_type = 'intern' AND probation_days > 0)
  );
