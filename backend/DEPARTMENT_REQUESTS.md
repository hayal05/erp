# Internal Requests — Phases 1–2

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
  Planned transitions: pending → accepted → in_progress → completed, or pending
  → rejected (reason required), or pending → cancelled by the requester. An
  independent authorized officer processes the request, even for same-department
  or administrator-originated requests. No self-processing. Terminal records
  stay unchanged. The server will enforce receiving-department authorization and
  expected versions on actual processing endpoints in later phases.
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
  not copied into the general audit log. Request body/history is confidential
  to its owner at this stage, even for Admin's own-request endpoint. Incoming
  request visibility and officer processing will be separate in Phase 3.
- Request attachments/comments, notifications, officer inbox and BI/audit
  display are deliberately not included yet. No payroll mutations.

## Verification

Run from repository root:

```sh
(cd backend && node --test tests/departmentRequestsEmbedded.test.js tests/departmentRequestsSelfServiceEmbedded.test.js)
(cd backend && node --test tests/permissions.test.js tests/accessScope.test.js tests/customAccessEmbedded.test.js tests/accessGrantsEmbedded.test.js tests/perDiemFoundationEmbedded.test.js)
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
withdrawal, CSRF/tablet-lock protections and audit rollback. All 57 targeted
access/Per Diem regression tests, 288 frontend unit tests, 428 offline UI render
cases and both production builds pass. Native PostgreSQL
and live browser verification are still pending; the offline UI is not a live
browser run.

## Remaining

3. Authorized receiving-department inbox, status processing and history.
4. Comments, private attachment uploads/downloads, notifications.
5. Scoped reporting/BI and audit-history UI.
6. Final database, browser, security and UI regression testing.
