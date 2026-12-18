-- Preserve legacy training records without inferring their term classification.
-- Existing calls are targeted only to employees with non-cancelled nominations;
-- a legacy call with no participants is hidden until HR selects employees.
ALTER TABLE training_calls ADD COLUMN training_type text
  CHECK (training_type IN ('short_term','medium_term','long_term'));
CREATE TABLE training_call_recipients (
  call_id bigint NOT NULL REFERENCES training_calls(id) ON DELETE CASCADE,
  employee_id bigint NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  PRIMARY KEY(call_id,employee_id)
);
CREATE INDEX training_call_recipients_employee_idx ON training_call_recipients(employee_id,call_id);
INSERT INTO training_call_recipients(call_id,employee_id)
  SELECT call_id,employee_id FROM training_records WHERE call_id IS NOT NULL AND status<>'cancelled';
