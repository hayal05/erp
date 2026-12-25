# Internal Requests — Phases 1–5

Requests are a new independent company-wide service, not the existing
administrative change-approval, leave, staff loan, per diem or payroll workflow.
Migration 055 creates three empty tables. No existing records or role assignments
are changed, and no department-specific type names are assumed.

## Access model

- Any signed-in, unlocked employee or management user can browse the minimal
  destination directory and each department's active request types. No additional
  organization or employee-profile permission is conferred.
- Requests activities are in Access Management: `requests.inbox.read`
  (read incoming requests), `requests.inbox.manage` (handle incoming requests;
  includes inbox read), `requests.types.manage` (configure types).
- Admin has company-wide access. Other built-in roles (including HR and Finance)
  are not automatically granted these management activities. Administrators can
  explicitly delegate to officers with department or company-wide custom grants.
- A department grant means the **receiving** department. A selected-employee
  grant never confers access to that employee's department inbox or type catalog.
  A mixed role retains its supported employee-scoped activities only. Separate
  grants combine for each permitted activity, without broadening other activities.
- Own-request visibility is based on authenticated requester user ID; incoming
  visibility is based on assigned receiving departments. These are separate
  predicates. They must be applied to all list, detail, attachment, event,
  notification, audit and report APIs when those are added.

## Phase 1 API (all paths under /api/requests)

- GET `/departments`: optional search (name or department code), page and pageSize.
  Returns only identity and caller's per-department inbox/type capabilities.
- GET `/types?departmentId=ID`: optional search, page, pageSize and includeInactive.
  Active types are available to all users; includeInactive requires the caller's
  type-management permission for that department. General request is always
  available (no stored catalog row needed) even if the department's catalog is
  empty.
- POST `/types`: departmentId, name (1–120), optional description (max 1,000).
  Names are case-insensitively unique per department; General request is reserved.
- PATCH `/types/:id`: current version, name/description/active changes; a stale
  version returns 409. The receiving department cannot change. Types are
  deactivated rather than deleted. Configuration requires explicit authority
  over that receiving department. Type mutations and audit log metadata commit
  together; free-form descriptions are not put in the general audit log.
- All paths use normal authentication, password-change, CSRF and tablet-lock
  middleware. The catalog endpoints were the only mutation endpoints in Phase 1.
  Phase 2 adds authenticated owner-only submission and withdrawal below.

## Database

- `department_request_types`: versioned, department-specific catalog.
- `department_requests`: requester user ID (employee identity optional for
  an administrator without an employee profile), requester and receiving
  department snapshots including codes; optional request type and its version;
  subject, details, low/normal/high/urgent priority, optional required-by date;
  server-controlled submission time, status and optimistic version.
  On insert, the database derives the identity and destination snapshots and
  checks that a selected type is active, belongs to the selected department and
  matches its version. Null type IDs use General request.
- Requests enter pending directly. Submitted details cannot be changed.
  Transitions: pending → accepted → in_progress → completed, or pending
  → rejected (reason required), or pending → cancelled by the requester. An
  independent authorized officer processes the request, even for same-department
  or administrator-originated requests. No self-processing. Terminal records
  stay unchanged. Phase 3 enforces receiving-department authorization and
  expected versions on processing endpoints.
- `department_request_events`: append-only status history generated in the
  same transaction as insertion or status change, with prior/new status, actor,
  note and request version. Historic type and department names remain intact
  after configuration changes. A department referenced by a request or type
  cannot be deleted.

## Phase 2: shared workspace and self-service

- The same Requests page is available at /portal/requests, /hr/requests and
  /finance/requests in each user's already-authorized workspace. Existing
  dashboard, icons, themes and other permissions are unchanged. The mobile
  portal's bottom tabs remain in a single horizontally scrollable row.
- My requests includes compact, paginated rows with a standalone request ID,
  subject, receiving department, type, priority, dates and status; filter by
  search, receiving department, status and priority. Summary counts are over
  the whole filtered result, not just the current page. Search finds historical
  subject, request code, department code/name and type name.
- New request: searchable/paginated department and type selectors, General
  request fallback, subject, details, priority and optional required-by date.
  Requester identity and initial status are never supplied by the UI. Dates
  use the company's today; a required-by date before today is rejected.
- POST /api/requests accepts departmentId, optional requestTypeId and its
  requestTypeVersion (both null for General request), subject (max 200),
  description (max 5,000), priority (default normal), optional requiredBy.
  Successful submission is immediately pending in the receiving department;
  there is no separate manager approval or draft. A changed/inactive/mismatched
  type cannot be used. The employee or management user cannot submit for
  another person, even by manipulating the payload.
- GET /api/requests returns paginated **own** requests with summary, companyToday
  and the user's own destination lookups. Optional page, pageSize, search,
  departmentId, status, priority; requester and inbox query parameters never
  broaden scope. GET /api/requests/:id exposes own details only, or 404.
  POST /api/requests/:id/cancel accepts version and optional reason, and permits
  only owner withdrawal of a pending request. A stale or already accepted,
  processed or cancelled request gives 409. Nothing is deleted.
- Users with requests.types.manage get a Request types tab in all their
  available workspaces. Department search with manageTypesOnly=true at
  /api/requests/departments returns only their managed destinations.
  Custom types can be added, renamed, have descriptions edited, and
  deactivated/reactivated; General request remains available. Only the
  current scoped manager can see inactive types or write configuration.
- Submission and withdrawal write the request, status event and minimal audit
  metadata atomically. Subject, free-form details and withdrawal reasons are
  not copied into the general audit log. The own-request endpoint stays private
  to the owner even for Admin; Phase 3 adds explicitly scoped incoming reads
  and status processing.
- Request attachments/comments, notifications and BI/audit UI are deliberately
  not included yet. No payroll mutations.

## Phase 3: incoming department inbox and status history

- A user with requests.inbox.read sees the Incoming requests tab in the same
  Requests page (employee portal or any permitted management workspace).
  Separate compact columns show request ID, requester employee ID/name/source
  department, subject, receiving department, request type, priority, dates and
  status. The searchable, paginated list and summary cover only the assigned
  receiving departments. Filter options include assigned departments with
  empty inboxes. Source department membership or a selected employee grant
  never grants inbox access.
- GET /api/requests/inbox accepts the same list filters as My requests;
  search also matches requester employee ID, name and source department code
  or name. GET /api/requests/inbox/:id reads one scoped detail or returns 404.
  These are separate guarded routes; even Admin's /api/requests and /:id
  owner endpoints cannot return other people's requests.
- The inbox detail contains server-derived actions for a record. Reading a
  department does not grant handling there, even when another grant permits
  handling a different department. A requester never handles their own request,
  including Admin. When a department has an authorized reader but no handler,
  that reader can see details/history but cannot change status.
- POST /api/requests/inbox/:id/accept, /reject, /start, /complete each require
  the current version, scoped read and manage permissions and a different
  requester/actor. Body: version and note (max 2,000; rejection reason required,
  other notes optional). Every submitted status/actor field outside this schema
  is ignored. Pending → accepted → in_progress → completed; pending → rejected;
  the requester may withdraw pending requests only through My requests.
  Terminal states cannot be reopened. Any authorized officer for the receiving
  department may handle the next step; no individual assignment is imposed.
- Each update locks the request row, checks the current version/status and
  commits the status, immutable event and minimal audit metadata together.
  The general audit log contains the receiving department and status change,
  not request content or processing notes.
- Both own and incoming detail responses include ordered history with status
  transitions, actor names, company-local dates/times and the notes shared
  with the requester and authorized receiving department. The original
  submission uses the stored requester name; later actor user IDs remain in
  immutable history and their current display names are resolved for the UI.
  History is capped at the read request version to avoid displaying a future
  event alongside a stale status. The UI retains only actions allowed by the
  response and asks for confirmation, without exposing handling buttons for
  a read-only or own incoming request.
- No new migration, new permission, existing feature changes or payroll effects
  are needed for this phase. Comments, file attachments, notifications and
  report/audit bar presentation remain later phases.

## Phase 4: participant communication and in-app notifications

- Inside each request, both participants see a compact comment list with
  author and company-local date/time, plus a compact attachment table showing
  document name, size, uploader, date and an authenticated Download button.
  An owner may add comments and files from My requests; a receiving department
  handler may do the same from Incoming requests. Scoped read-only officers
  may see and download, but cannot post. Own incoming rows cannot be used to
  impersonate a handler. Pending, accepted and in-progress requests permit
  communication; rejected, cancelled and completed requests are read-only.
  Comments and attachments are append-only; there is no edit/delete action.
- Migration 056 adds an activity journal and per-user read pointers. Existing
  status events are backfilled without changing request status, requests,
  grants or any payroll records. New status events are mirrored atomically
  by a trigger; comments and attachment metadata are inserted with minimal
  audit records in the same transaction. The database guards terminal
  communications and protects the immutable journal. Note text, file names,
  contents and object IDs are not copied into generic audit metadata.
- Comments are 1–2,000 characters, at most 200 per request. Each request can
  contain at most 20 attachments of 5 MB each (PDF, Word, Excel, JPG, PNG,
  GIF or WebP). File extension, signature, canonical base64 and size checks
  reuse the employee-document validator. These are file validation checks,
  not malware scanning. The existing authenticated Cloudinary raw storage
  configuration is reused, under a separate `natra/request-files/` namespace.
  Upload permission and limits are checked before parsing the large body,
  then checked again under request row lock before saving metadata. Slow
  storage uploads happen outside the DB transaction. An unsuccessful metadata
  or audit write attempts to remove the stored bytes; provider-cleanup failures
  require operational follow-up. No direct or signed provider URL is returned
  to the browser. Downloads use authenticated endpoints, no-store and
  attachment-only response headers, and validate stored size.
- GET /api/requests/unread-count returns `{mine,inbox,total}`, counting
  distinct visible requests with activity by someone other than the caller
  after that caller's read pointer. Own requests never count twice in Inbox.
  New submissions, status changes, comments and documents notify appropriate
  participants. Newly assigned readers can see unread historical records;
  revocation removes the department from count and content on subsequent
  requests. No per-recipient fan-out or email/SMS service.
- My requests and Incoming requests have an Unread badge and an Unread only
  filter, plus per-section counts and a sidebar badge (employee, HR and
  finance). The count refreshes on navigation, focus, visible-tab polling
  every 120–150 seconds and relevant local changes. The count is not a live
  push notification; request details can be explicitly refreshed. The user
  opening a request acknowledges only the most recent activity included
  in the loaded snapshot. Read pointers are per-user, monotonically increasing
  and scoped to the request. Marking read does not acknowledge other users'
  items, later unseen changes, or change the request's status.
- For a request ID, APIs are POST /:id/comments with `{comment}`, POST
  /:id/attachments with `{fileName,fileBase64}`, GET
  /:id/attachments/:attachmentId/download, POST /:id/read with
  `{activityId}`; the same paths start with /inbox for the scoped receiving
  department. The detail response adds canCommunicate, latestActivityId,
  comments and attachments (never storage IDs or file bytes). Existing list
  filters gain unreadOnly; row DTOs gain unread. No extra permission or
  existing icon is introduced. Existing sessions, CSRF and lock gates apply.

## Phase 5: receiving-department reports, BI and audit

- A Requests category appears in the existing Reports sidebar (HR/Finance
  management workspaces) for users with `requests.inbox.read`. The same
  receiving-department visibility predicate is used for the catalog, lookup
  options, register, BI, saved views and Excel/PDF exports. No new grants are
  created; the existing inbox read activity description now explicitly
  mentions reports and exports. Owner-only users and type managers without
  inbox read do not obtain reporting access. Employee-selected grants do not
  infer department-level authorization.
- Department requests register: one row per request, independent request and
  employee IDs, requester, saved requester/receiving department codes and
  names, saved type, priority, submission and due date, current status, due
  state, hours to first decision and hours to completion. Filter by inclusive
  company-local submission dates (either optional), receiving department,
  priority, status, overdue only and request/employee ID or name. Summaries
  cover all filtered rows, not a single page. Full register Excel/PDF exports
  have the same scope, filters and totals (5,000-row limit). The register
  deliberately excludes the request subject, free-text details, comments,
  file names, contents and storage identifiers.
- Department request performance analysis: selected submission-month cohorts
  and a prior-period or prior-year comparison, optional receiving department,
  priority and status filters. Cards and charts show received, open,
  overdue and completed counts, current-status distribution, monthly
  submission cohorts, receiving department performance, request type and
  priority breakdowns. Includes completion share, average elapsed hours to
  first department decision and completion, with number of measured requests.
  A request is open if pending/accepted/in progress, overdue only when open
  and its explicit required-by date is before the company's today. First
  decision = acceptance or rejection, not first comment; elapsed hours use
  recorded status-event timestamps, not working hours. Missing decisions/
  completions are excluded from averages, not zero. Completion share =
  completed / all submissions, including cancelled ones. Averages are weighted
  from underlying seconds and counts. Department groups use the immutable
  destination ID and current department label; type groups preserve the name
  saved on each request within that department. All outcomes, even later
  decisions, are current for the selected submission cohorts, not historical
  snapshots. The current month may be incomplete. For backlog across all
  submission dates, omit date filters in the register.
- BI drill-down narrows the month or receiving department and can open the
  register with the exact submitted date range and dimension filters.
  Existing personal saved-view and export workflows are reused; exports
  retain separate breakdowns, label elapsed metrics in hours and do not
  treat overlapping groups as additive. No currency or payroll effect.
- The existing management Requests audit bottom bar displays modification
  actor/time and change log when the inbox reader or type manager has an
  overlapping HR or Finance audit grant. There is no separate approval
  workflow, so an "Approved by" value is not fabricated. This is separate
  from participant-visible status history in every workspace.
  The same intersection of receiving-department permission and audit scope
  governs record history, the Requests audit area and generic audit report,
  including the all-areas view. An employee-only audit grant or a disjoint
  receiving-department audit grant cannot widen access. Request and type
  mutations show only allowlisted metadata, status changes, comment/upload
  activity IDs and file size, never the protected content. Scoped request
  auditors see only their own report exports; company-wide request auditors
  can also see other actors' request report exports. Free-text register search
  is not stored in the export audit. Report-family filters preserve the
  existing Per Diem audit rules.
- Endpoints: GET /api/reports/requests-lookups, /requests-register/preview
  and /requests-register/export.xlsx or .pdf; GET
  /analytics/requests-intelligence, /analytics/requests-intelligence/lookups
  and /analytics/requests-intelligence/export.xlsx or .pdf under /api/reports;
  existing saved views endpoints; GET /api/audit-history?area=requests and
  /api/audit-history/department_request/:id or /department_request_type/:id.
  No new database migration or icon change.

## Verification

Run from repository root:

```sh
(cd backend && node --test tests/departmentRequestsEmbedded.test.js tests/departmentRequestsSelfServiceEmbedded.test.js tests/departmentRequestsInboxEmbedded.test.js tests/departmentRequestsActivityEmbedded.test.js tests/departmentRequestsReportsEmbedded.test.js)
(cd backend && node --test tests/permissions.test.js tests/accessScope.test.js tests/customAccessEmbedded.test.js tests/accessGrantsEmbedded.test.js tests/perDiemFoundationEmbedded.test.js)
(cd backend && node --test tests/auditHistoryEmbedded.test.js tests/appraisalAuditEmbedded.test.js tests/analyticsExport.test.js tests/reportsRolloutEmbedded.test.js tests/operationsAnalyticsEmbedded.test.js)
npm --prefix backend run build
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run check:ui
```

Phase 1 checks use synthetic employees and an in-memory PostgreSQL-compatible
PGlite database: all 55 migrations, no changes to old data, catalog validation,
authorization, department and own-request boundaries, mixed and employee-only
role grants, revocation, lifecycle constraints and append-only history. Five
Phase 1 and six Phase 2 integration tests pass, including forged requester/status
payloads, cross-account privacy, type versions, filters, summary pagination,
withdrawal, CSRF/tablet-lock protections and audit rollback. Six Phase 3
integration tests cover receiving-department scope vs origin/membership,
read-vs-manage permissions, independent handling, invalid/stale transitions,
rejection, cancellation, immutable history, rollback and revocation. All 57
targeted access/Per Diem regression tests, 290 frontend unit tests, 437 offline
UI render cases and both production builds pass for Phase 3.
Phase 4 adds six embedded integration tests for activity backfill, authorization,
per-user unread state, stale cursors, comment authorship, file signatures,
authenticated downloads, cross-request attachment isolation, rollback/cleanup,
terminal immutability and revoked scope. Storage in these tests is a synthetic
in-memory provider. Production storage credentials, actual provider upload and
download, native PostgreSQL and live browser verification remain pending;
offline UI checks are not a live browser run. All 23 Requests integration tests,
57 targeted access/Per Diem regression tests, 290 frontend unit tests,
439 offline UI render cases and both production builds passed for Phase 4.
Phase 5 adds five embedded reporting/audit integration tests. They cover the
catalog and scoped lookups, date filters, current cohort and prior-cohort
totals, weighted elapsed times, no-data measures, saved views, full Excel/PDF
exports, audit area and record-ID authorization, disjoint/employee audit
grants and revocation. All 28 Requests integration tests passed. The targeted
access, audit, report-rollout, existing Per Diem and analytics regression
suite passed all 88 cases (catalog-size assertions updated for 36 report
tables and 20 analyses, then rerun). The 1,000-employee existing report export
case passed; this is not a Requests concurrent load benchmark. Frontend:
292 unit tests, 442 offline render checks and both production builds passed.
Native PostgreSQL, live storage and a real browser session remain pending.
The frontend build continues to warn that its main bundle is over 500 kB.

## Phase 6 — release-readiness checks

The feature is implemented through Phase 5. Phase 6 adds repeatable release
verification without changing existing icons, payroll or feature permissions.

### Executed locally

- All 28 existing Requests integration cases and two additional readiness
  tests passed. The readiness tests run the actual migration runner for all
  56 migrations, verify checksums and an idempotent second run, and populate
  1,000 synthetic employee accounts and 4,000 requests with real snapshot,
  history and activity triggers. A scoped officer sees exactly 3,000 requests
  in the inbox, register, BI and full spreadsheet export, and cannot see the
  other 1,000. Pagination, exact unread counts, isolated owner access and
  confidential field exclusion are asserted. No concurrent production-load
  or network-latency claim is made from this single embedded engine.
- Existing attachment fixtures now include the required custom document
  type; invalid/missing types are tested. A new SDK-fixture test verifies
  request-file namespace, authenticated raw storage, signed URL expiry,
  cross-namespace rejection, failed-upload cleanup and missing configuration.
  No live provider call was made.
- Broader backend regression (`node --test --test-concurrency=4`):
  918 cases discovered, 596 passed, five Training & HCD test cases
  initially failed in their shared legacy setup, and 317 were skipped
  (native database-dependent tests unavailable). The old training fixture
  used the current department API before the department-code migration;
  it now seeds legacy records in the legacy schema and applies the full
  migration chain before calling current APIs. All five then passed on a
  separate rerun: 601 verified cases across the sweep and rerun, no
  remaining observed test failure. This is not a single clean rerun of
  all 918 cases, and skipped cases are not verified.
- Frontend unit tests (292), compact UI render checks (442), both production
  builds and the production boot smoke passed. The existing frontend bundle
  size warning remains. The boot smoke uses dummy configuration and checks
  startup, health, CORS, anonymous authorization and secret-free logs; it
  does not certify database or provider connectivity.

Run targeted checks from the repository root:

```sh
(cd backend && node --test tests/departmentRequests*Embedded.test.js tests/employeeAttachmentFiles.test.js)
npm --prefix frontend test
npm --prefix frontend run check:ui
npm run build
npm --prefix backend run check:production
```

### Required staging gates (not verified here)

1. **Native PostgreSQL, including real simultaneous transactions.** Use a
   new empty *local disposable* PostgreSQL database named `requests_qa_*`
   (never the ERP's existing database). The script refuses non-local or
   nonempty databases, applies real migrations and checks idempotence,
   independent connection IDs, simultaneous acceptance/withdrawal, comment
   cap races, monotonic read cursors and completion during a delayed upload.
   The synthetic schema/data are retained for inspection; delete the
   disposable database when finished. No native PostgreSQL executable or
   authorized test connection was available in the validation environment.

   ```sh
   # Set the URL privately in the test environment, never commit it.
   cd backend
   node test-support/department-requests-native.mjs
   # Requires REQUESTS_NATIVE_TEST_DATABASE_URL, e.g. a loopback URL
   # ending in /requests_qa_local, with access to a freshly created database.
   ```

2. **Live browser walkthrough.** Build the frontend, make Playwright and a
   real Chromium executable available, then run the following from the root.
   The harness uses only a temporary embedded database and synthetic
   storage, with serialized API calls; native concurrency is tested
   separately. It exercises type setup, Employee/HR/Finance workspaces,
   submission, communication, attachment download, unread state,
   processing, access revocation, audit, BI, save/drill/export, light/dark
   themes and 390 px mobile checks. Synthetic screenshots/downloads are
   written to a temporary directory or `REQUESTS_BROWSER_ARTIFACTS`.
   The script parsed successfully and seeded its fixtures, but browser
   launch failed here because the Chromium executable was missing behind
   the installed launcher. The UI walkthrough has **not** passed yet.

   ```sh
   npm --prefix frontend run build
   cd backend
   # Optionally set PLAYWRIGHT_MODULE and CHROMIUM_PATH to installed paths.
   node test-support/department-requests-browser.mjs
   ```

3. **Real private document storage.** In an authorized staging Cloudinary
   account, configure the three Cloudinary credentials privately and opt
   in to the following smoke. It creates one randomly named synthetic
   raw file, checks that both unsigned delivery routes deny access, reads
   the exact bytes through the authenticated store and deletes the file.
   Never run this against an unapproved account. This smoke has not been
   run here because live credentials and provider access are unavailable.
   File-signature validation is not malware scanning.

   ```sh
   cd backend
   REQUESTS_STORAGE_SMOKE=1 node --env-file=../.env test-support/department-requests-storage-smoke.mjs
   ```

### Deployment checklist

- Review PR #158 and its CI checks. Back up the database and verify a restore
  on staging before applying migrations 055 and 056. Do not edit either
  migration after it is applied; do not drop request data as a rollback.
- Apply migrations before serving the new API/frontend; verify that the
  migration runner reports the database is up to date on a second run.
- Configure HTTPS, session secret, company timezone, private storage and
  the existing frontend origin. Do not log credentials or signed URLs.
- Assign request inbox/type roles only to intended departments; existing
  employees retain their ordinary self-service access. Verify that
  scoped reporting/audit do not reveal other departments or private notes.
- Complete the native, browser and live storage gates above, then test
  with authorized staging users and monitor API latency/errors. Measure
  real concurrent workload and storage costs independently of embedded timings.
- If rollout must stop, disable new access/use and restore the compatible
  application deployment while retaining the additive schema/history;
  coordinate any data restoration separately. No production deployment
  or production database changes have been performed in Phase 6.
