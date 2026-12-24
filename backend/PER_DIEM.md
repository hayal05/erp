# Per Diem Management — Phase 1

Phase 1 adds an independent, initially empty PostgreSQL foundation through migration
`051_per_diem_foundation.sql`. It does not create payroll entries, payments, settlements
or documents, change existing custom roles, or migrate existing employee records.

## Rate catalog

- One configurable rate per case-insensitive destination and travel type
  (`domestic`, `international`).
- Rates are positive exact ETB minor units (two decimal places); no default amounts
  or statutory tax rules are assumed. Foreign currency and partial-day rules may
  be added only after defining the required policy; this phase supports whole eligible days.
- GET `/api/per-diem/rates` returns paginated records with optional `search`,
  `travelType`, `page` and `pageSize` filters. Read-only users see active rates;
  company-wide rate managers can also see inactive rates.
- POST `/api/per-diem/rates` creates a rate; PATCH `/api/per-diem/rates/:id`
  updates its versioned terms or activates/deactivates it. No deletion API.
  Non-admin rate changes use the existing independent HR approval queue.
  Rate changes write append-only audit records (`area=per_diem`).

## Travel request foundation

Each request refers to an employee and stores the selected rate ID, version,
destination and configured amount as a snapshot. It records trip purpose, dates,
whole eligible days (up to the inclusive trip length), applied rate and override
reason, currency, computed total, remarks and review metadata. An applied rate
different from the configuration requires a nonblank reason. Historical approved
terms cannot be overwritten; later rate edits do not change saved amounts.
The database validates amounts and date bounds, and prevents selecting a stale
or inactive rate. Phase 2 will expose scoped request registration and the UI;
Phase 3 will expose guarded review transitions and confirmed payments. Do not
issue payments or create requests through ad hoc database writes.

## Access

Admin has all activities. HR may read, register, independently review, configure
rates and authorize individual overrides. Finance may read and will be able to
record payments and reconcile advances when those endpoints are implemented.
Custom roles select `per_diem.*` activities independently. Rate configuration is
company-wide (All employees); employee-related activities can be scoped by
department or employee. The request routes in Phase 2 must enforce the current
employee scope for every record operation and enforce rate-override permission
separately. No employee self-service or payroll integration is enabled.

## Remaining phases

2. HR/Finance navigation, rates UI, scoped employee lookup, draft registration,
   searchable table and validation; preserve the compact shared day/night design.
3. Independent approval and confirmed payment tracking.
4. Advance reconciliation and final settlement without duplicate payment or payroll deductions.
5. Reports, BI and the expanded audit footer.
6. Regression and browser verification.
