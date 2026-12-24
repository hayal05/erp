# Per Diem Management — Phases 1–6

Phase 1 adds an independent, initially empty PostgreSQL foundation through migration
`051_per_diem_foundation.sql`. It does not create payroll entries, payments, settlements
or documents, change existing custom roles, or migrate existing employee records.
Phase 2 adds HR/Finance navigation, the rate catalog and the scoped travel-request register.
Phase 3 adds migration `052_per_diem_workflow.sql` for independent review and confirmed advances.
Phase 4 adds migration `053_per_diem_reconciliation.sql` for actual-day reconciliation
and independent confirmation of the final balance.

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
and beneficiary, and prepare or independently confirm reconciliation and final settlement.
Custom roles select `per_diem.*` activities independently. Rate configuration is
company-wide (All employees); employee-related activities can be scoped by
department or employee. Request routes enforce the current employee scope for every record operation;
registration also requires employee-read access and override permission is checked separately. No employee self-service or payroll integration is enabled.

## Request register

- GET `/api/per-diem` lists scoped requests, with search, travel-type and status
  and payment-state and settlement-state filters, pagination and scoped summary counts and amounts.
  The Settlements tab uses approved requests and shows actual, advance, balance and closure information.
- GET `/api/per-diem/employees` provides a paginated active-employee picker within
  the intersection of read, registration and employee-read scope.
- GET `/api/per-diem/:id` returns a scoped request.
- POST `/api/per-diem` creates a draft; PATCH `/api/per-diem/:id` edits a draft
  with optimistic version checking; POST `/api/per-diem/:id/cancel` cancels a
  draft or withdraw a pending request with a reason and version checking. No destructive deletion.
- Existing draft rate snapshots can be kept even if the catalog changes;
  selecting a current rate version explicitly refreshes the snapshot.
- Request creation, editing and cancellation write scoped audit records.
  The register provides the audit footer. Reconciliation records supporting document
  references; file uploads remain a later enhancement.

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
  against stale edits and duplicate payment requests. Approved requests cannot be deleted or cancelled; use the
  reconciliation procedure (including zero-day cancellation) to close them.
- The review status stays approved after payment; paymentStatus is separate
  (awaiting, recorded, not_required, not_applicable). Detail includes scoped workflow history
  and payment evidence. HR audit access requires registrar or review scope;
  Finance audit access requires payment or settlement activity and finance audit scope,
  and shows only the corresponding financial events (unless the user also holds HR permissions).

## Reconciliation and final settlement

- POST `/api/per-diem/:id/reconcile`: request version, actualDepartureDate and
  actualReturnDate (both nullable for no travel), whole actualEligibleDays (zero
  permitted), required reason and evidenceReference. Finance or another
  scoped `per_diem.settle` user records or revises actual travel before confirmation.
  Actual return must be no later than company today; actual days must fit the
  actual travel range. Changes, including extensions, must carry a reason and
  a supporting record reference. A no-travel cancellation is zero entitlement.
- Calculation uses the **saved approved daily rate** and confirmed advance, never
  the current catalog: actual entitlement = actual days × saved rate; signed
  balance = actual entitlement − advance. A positive balance is payable to the
  employee; negative is refundable to the company; zero requires no transfer.
  Actuals may differ from the estimate but do not modify approved request history.
  A request with no advance may be reconciled for full reimbursement.
- After first reconciliation, no new advance can be recorded. Pending
  reconciliations can be revised using the current request version; all
  preparation actors are retained in the append-only audit history.
- POST `/api/per-diem/:id/settle`: request version, exact nonnegative amountMinor
  (absolute balance), direction (additional_payment, refund or no_transfer),
  confirmed=true, optional note. For a nonzero balance require settlementDate,
  paymentMethod and paymentReference for the completed external transaction;
  date must be no earlier than approval, actual return or advance payment and no
  later than company today. For zero balance no transfer fields are accepted.
- Confirming requires a different scoped `per_diem.settle` user who has never
  prepared/revised that reconciliation and is not the employee. If all
  authorized users participate in preparation another authorized user is
  required to confirm. Confirmation is terminal, with no partial final transfer,
  edit, deletion or repeat confirmation. Request/advance/settlement are serialized
  under the same lock with database checks and request version increments.
- Settlement uses a separate pending/settled record, retaining the request's
  approval and payment statuses. Financial summary distinguishes pending
  additional payments and refunds from settled actual entitlement across all
  filtered records. This is a register of actual external transactions, not a
  bank integration or authorization to pay. No payroll entries, deductions or
  existing payroll-settlement records are created.

## Phase 5: reports and business intelligence

- Reports → Per diem offers the travel and settlement register (optional planned
  departure range) and cash movements & confirmed entitlement register (required
  actual activity date range). Employee ID, employee, department, trip, destination
  and status/amount fields are separate. Aggregates cover every filtered row,
  independently of pagination. Exports reuse the exact scope and filters.
- BI offers a current approved-trip portfolio with open advances, awaiting
  confirmation, additional amounts due, refunds due and confirmed entitlement,
  and a monthly expenditure and cash-flow analysis with comparison, department,
  destination and travel type breakdowns. Cash paid includes advances and confirmed
  additional transfers; net cash outflow subtracts confirmed refunds. Entitlement
  is counted once on the company-local final confirmation date, separately from
  cash. Zero-transfer closures still count toward confirmed trips.
- Employee-scoped per_diem.read is required before querying reports, lookups, BI
  or exports. Saved views and drill-downs cannot widen that scope. Historical
  destination and rate are retained; department reflects current assignments.
  Excel and PDF exports are supported, capped by existing report limits. Per diem
  exports appear in the permitted audit activity history; scoped auditors see only
  their own exports. Migration 054 adds reporting indexes without editing records.
- No payroll or external bank transfer is created. Currency remains ETB.

## Phase 6: regression and print verification

- All 16 targeted embedded tests pass: complete Per Diem workflows, scoped access,
  audits, saved BI views, export reconciliation, every advertised report (35)
  preview/export, and the existing 1,000-employee export test.
- Both wide Per Diem registers use landscape A3 PDF with opt-in cell text fitting
  for dates, identifiers and amounts. Other reports keep A4 and their existing
  behavior. Synthetic register, activity and analytics PDFs were rendered and
  checked: dates, currency totals and request IDs are intact and protected
  destinations/references are excluded. Analytics retains its existing A4 format.
- Production frontend and backend builds pass; all 282 frontend tests and 418
  offline rendering checks pass.
- Full backend suite before the catalog assertion correction: 561 passed,
  9 failed, 317 skipped. The corrected catalog test passes on rerun. The other
  eight failures were reproduced against main (three employee attachment and
  five training/migration fixture failures). They are not fixed by this feature.
- Optional embedded compatibility sweep for tests that require a database:
  186 passed, 128 failed, and 13 native multi-connection scenarios were excluded.
  A six-test sample of legacy failures also failed on main; the entire sweep
  has not been baseline-verified. This is not equivalent to a native PostgreSQL
  run. The full standard suite still needs an available TEST_DATABASE_URL.

### Reproducible final checks

From the repository root:

```sh
npm --prefix frontend run build
npm --prefix backend run build
(cd backend && node --test tests/perDiemFoundationEmbedded.test.js tests/reportsRolloutEmbedded.test.js)
```

Set PER_DIEM_PDF_ARTIFACTS to a writable directory to retain synthetic PDFs.
When Poppler's pdftotext is available the targeted tests assert exact extracted
amounts, dates, identifiers and absence of sensitive details.

The optional browser regression uses an isolated in-memory PGlite database,
synthetic users, a loopback server and the real built frontend. Install
Playwright separately (or set PLAYWRIGHT_MODULE to its module path), provide
its Chromium installation or set CHROMIUM_PATH to an executable, then run:

```sh
node backend/test-support/per-diem-browser.mjs
```

Set PER_DIEM_BROWSER_ARTIFACTS to retain screenshots and downloads. The browser
script's fixture initialization succeeded but the local Chromium executable was
missing; the live UI assertions (including light/dark and mobile) remain
unverified. Run the browser and native PostgreSQL checks before production
deployment. No production employee data was accessed or changed.
