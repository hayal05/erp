# Per Diem Management — Phases 1–3

Phase 1 adds an independent, initially empty PostgreSQL foundation through migration
`051_per_diem_foundation.sql`. It does not create payroll entries, payments, settlements
or documents, change existing custom roles, or migrate existing employee records.
Phase 2 adds HR/Finance navigation, the rate catalog and the scoped travel-request register.
Phase 3 adds migration `052_per_diem_workflow.sql` for independent review and confirmed advances.

## Rate catalog

- One configurable rate per case-insensitive destination and travel type
  (`domestic`, `international`).
- Rates are positive exact ETB minor units (two decimal places); no default amounts
  or statutory tax rules are assumed. Foreign currency and partial-day rules may
  be added only after defining the required policy; this phase supports whole eligible days.
- GET `/api/per-diem/rates` returns paginated records with optional `search`,
  `travelType`, `activeOnly`, `page` and `pageSize` filters. Read-only users see active rates;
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
or inactive rate. Phase 2 exposes scoped request registration and the UI;
Phase 3 exposes guarded review transitions and confirmed advance records. Do not
issue payments or create requests through ad hoc database writes.

## Access

Admin has all activities. HR may read, register, independently review, configure
rates and authorize individual overrides. Finance may read and record confirmed advances, independently of the approver
and beneficiary. Reconciliation will be enabled in Phase 4.
Custom roles select `per_diem.*` activities independently. Rate configuration is
company-wide (All employees); employee-related activities can be scoped by
department or employee. Request routes enforce the current employee scope for every record operation;
registration also requires employee-read access and override permission is checked separately. No employee self-service or payroll integration is enabled.

## Request register

- GET `/api/per-diem` lists scoped requests, with search, travel-type and status
  and payment-state filters, pagination and scoped summary counts and amounts.
- GET `/api/per-diem/employees` provides a paginated active-employee picker within
  the intersection of read, registration and employee-read scope.
- GET `/api/per-diem/:id` returns a scoped request.
- POST `/api/per-diem` creates a draft; PATCH `/api/per-diem/:id` edits a draft
  with optimistic version checking; POST `/api/per-diem/:id/cancel` cancels a
  draft or withdraw a pending request with a reason and version checking. No destructive deletion.
- Existing draft rate snapshots can be kept even if the catalog changes;
  selecting a current rate version explicitly refreshes the snapshot.
- Request creation, editing and cancellation write scoped audit records.
  The register provides the audit footer. Supporting documents and final reconciliation
  are not implemented yet.

## Review and payment

- POST `/api/per-diem/:id/submit`: version and optional note; freezes all submitted travel
  terms. POST `/api/per-diem/:id/approve` or `/api/per-diem/:id/reject`: version and
  review note (required for rejection). Creator, submitter and beneficiary must
  not review their own request, even with Admin access. Rejected/cancelled requests are terminal.
- POST `/api/per-diem/:id/pay`: version, amountMinor, paidOn, paymentMethod
  (bank_transfer, cash or other), paymentReference, optional note, and confirmed=true.
  One actual confirmed advance, partial or full up to the approved total, per
  approved request; actual payment date must be between approval and company today.
  The recorder must differ from the approver and beneficiary. This records an
  already-executed payment; no external transfer or payroll entry is initiated.
- Database triggers enforce legal transitions, immutable submitted terms and an
  immutable single advance; request locks and optimistic versioning protect
  against stale edits and duplicate payment requests. Approved requests cannot
  be cancelled in Phase 3; reconciliation and any adjustment of actual amounts
  belong to Phase 4.
- The review status stays approved after payment; paymentStatus is separate
  (awaiting, recorded, not_applicable). Detail includes scoped workflow history
  and payment evidence. HR audit access requires registrar or review scope;
  Finance audit access requires payment and finance audit scope and shows payment
  events only (unless the user also holds HR permissions).

## Remaining phases

4. Advance reconciliation and final settlement without duplicate payment or payroll deductions.
5. Reports, BI and expanded activity coverage.
6. Regression and browser verification.
