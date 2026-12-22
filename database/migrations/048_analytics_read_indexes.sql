-- Focused BI indexes; append-only migration, no record or workflow changes.
-- The partial covering index is small even when ordinary payroll deductions
-- dominate the entry item table, and supports set-based loan deductions.
CREATE INDEX payroll_entry_items_staff_loan_entry_cover_idx
  ON payroll_entry_items(entry_id) INCLUDE (amount_minor)
  WHERE kind='staff_loan_repayment';

-- Date-indexed selective historical queries (company-wide or scoped).
-- Existing employee-first indexes still serve individual employee reads.
CREATE INDEX leave_requests_start_date_analytics_idx ON leave_requests(start_date);
CREATE INDEX training_records_start_on_analytics_idx ON training_records(start_on);
CREATE INDEX vacancy_applications_applied_at_analytics_idx ON vacancy_applications(applied_at);
CREATE INDEX payroll_settlements_payment_date_analytics_idx ON payroll_settlements(payment_date);
CREATE INDEX audit_logs_employee_departure_analytics_idx ON audit_logs(occurred_at,entity_id)
  WHERE entity_type='employee' AND action IN ('employee.terminate','employee.resign');
