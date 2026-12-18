-- Distinguish the three reasons an employee is inactive without changing
-- the active/inactive contract used by payroll, attendance and authentication.
ALTER TABLE employees
  ADD COLUMN inactive_kind text,
  ADD CONSTRAINT employees_inactive_kind_valid CHECK (
    inactive_kind IS NULL OR (
      status = 'inactive' AND inactive_kind IN ('suspended', 'terminated', 'resigned')
    )
  );
