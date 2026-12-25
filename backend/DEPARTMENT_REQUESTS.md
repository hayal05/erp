# Internal Requests — Phase 1 foundation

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
  middleware. No public mutation, request submission, handling or attachment
  endpoints are available in Phase 1.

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

## Verification

Run from repository root:

```sh
(cd backend && node --test tests/departmentRequestsEmbedded.test.js)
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
integration tests and 57 targeted access/Per Diem regression tests pass. All 282
frontend tests, 418 offline render cases and both builds pass. Native PostgreSQL
and live browser verification are still pending; the offline UI is not a live
browser run.

## Remaining

2. Requests sidebar in all workspaces, department/type configuration UI,
   new request form and scoped own-request listings/details.
3. Authorized receiving-department inbox, status processing and history.
4. Comments, private attachment uploads/downloads, notifications.
5. Scoped reporting/BI and audit-history UI.
6. Final database, browser, security and UI regression testing.
