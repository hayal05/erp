-- Read-only reporting aids. No travel, advance, settlement or payroll rows changed.
CREATE INDEX per_diem_requests_departure_idx ON per_diem_requests(departure_date,id);
CREATE INDEX per_diem_requests_destination_idx ON per_diem_requests(destination,travel_type);
CREATE INDEX per_diem_advances_paid_on_idx ON per_diem_advances(paid_on,request_id);
CREATE INDEX per_diem_reconciliations_settlement_date_idx ON per_diem_reconciliations(settlement_date,request_id) WHERE status='settled' AND settlement_date IS NOT NULL;
CREATE INDEX per_diem_reconciliations_confirmed_at_idx ON per_diem_reconciliations(confirmed_at,request_id) WHERE status='settled';
