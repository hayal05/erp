# BI performance and deployment notes

## Reproduce the benchmark

From `backend/`, with development dependencies installed:

```sh
npm run benchmark:analytics -- --employees=1000 --samples=5
```

The script creates a **new in-memory PGlite (embedded PostgreSQL) database**,
applies the repository's migrations, and seeds only synthetic data. It cannot
connect to the configured ERP database. Progress goes to stderr; JSON results
with median/max timings, response sizes and canonical SHA-256 digests go to
stdout. Seed generation and export rendering are not included in reader timings.
All durations are single-process warmed reads, without network or HTTP overhead.
Compare JSON outputs from baseline and candidate code with the same fixture and
company date; digests ignore array ordering, and the regression tests verify the
expected report content and ordering.

### Measurement on 2026-12-22

1,000 synthetic employees, 20 departments, 24 months (2024–2025), 523,000
attendance records, 24,000 paid payroll entries, 24,090 deduction items,
8,000 leave requests, 6,000 training records, 2,000 appraisal assignments,
333 vacancy applications, 90 funded loans, 270 loan ledger transactions,
2,160 installments and 24 settlement payments. Five warmed samples per case.
The baseline uses migration 047; the candidate uses migration 048.

| Analysis | Baseline median (ms) | Optimized median (ms) |
|---|---:|---:|
| payroll-overview | 104.5 | 53.6 |
| payroll-earnings | 51.5 | 51.8 |
| payroll-deductions | 117.2 | 70.5 |
| employer-cost | 37.9 | 44 |
| workforce-overview | 2.8 | 3.5 |
| workforce-turnover | 2.4 | 3.7 |
| workforce-progress | 3.9 | 6.5 |
| workforce-recruitment | 4.5 | 6.4 |
| attendance-intelligence | 1072 | 386.3 |
| leave-intelligence | 19.6 | 21.2 |
| leave-balance-intelligence | 13.2 | 15.1 |
| appraisal-intelligence | 6.5 | 7.8 |
| training-intelligence | 21.9 | 24.6 |
| loan-portfolio | 6.7 | 9.4 |
| loan-ledger | 3.8 | 5.4 |
| settlement-liabilities | 16.7 | 20.8 |
| settlement-transfers | 2.1 | 2.9 |
| attendance-intelligence / department scope | 112 | 102.3 |
| payroll-overview / department scope | 10.7 | 9.6 |
| loan-portfolio / department scope | 4.1 | 5.1 |
| leave-balance-intelligence / department scope | 4.1 | 5.5 |

All 21 cases (17 analytics, four scoped cases) returned identical canonical
result digests and response byte counts before and after. Selected heavier
reads improved significantly; the small reads sometimes gained a few milliseconds
of overhead from transaction safeguards. This is not a latency service-level
agreement or a concurrent-user benchmark. The benchmark also verifies payroll
and loan reconciliation and that a workbook can be exported.

The production frontend build's main JavaScript chunk fell from 625.75 kB
(181.13 kB gzipped) to 536.02 kB (157.11 kB gzipped); the 89.93 kB Reports chunk
loads when someone visits Reports. The main chunk still triggers Vite's 500 kB
advisory. Reports preserves selected filters and drills when switching tabs,
and stops initiating analytics aggregate reads while its analytics tab is hidden.
On returning to analytics it fetches fresh results.

## Safeguards

- Analytics (including its scope-filtered lookups) admits two active database
  reads per API process with six FIFO waiting slots, each waiting at most five
  seconds. This leaves capacity in the five-connection application pool for
  ordinary operations. Overload returns HTTP 429 with retry guidance. Export
  rendering is separately limited to two active jobs and four waiters and runs
  after the database connection has been released.
- BI transactions use repeatable-read/read-only, a 30-second **per-statement**
  timeout and five-second lock timeout, local to the transaction. Known database
  cancellation/lock timeouts return a sanitized HTTP 503. Queue wait, connection
  acquisition, multiple statements, and rendering make these limits different
  from a total request deadline.
- Reads recompute from current permission scopes and authoritative database
  records. There is no shared or stale report-results cache, no new permissions,
  and no change in payroll, loan, or attendance write behavior.
- Attendance groups dates before text formatting, payroll deduction calculations
  aggregate selected paid-period items once, and settlement obligations limit
  work to selected origin payroll cohorts (still including every valid payment
  for those cohorts, regardless of transfer date).
- Migration 048 adds six targeted historical indexes, including a small partial
  covering index on staff-loan deductions. Indexes use storage and add some
  write overhead. The existing attendance indexes are retained.

## Production rollout and remaining verification

Deploy migrations 047 and 048 before the new application. Migration 048 uses
normal transactional index creation, so schedule it during a low-traffic
maintenance window; building indexes can temporarily block writes. Back up
first under the existing deployment procedure and monitor index creation.

Run the benchmark for regression detection, then run realistic load tests against
a dedicated PostgreSQL staging database using production-like CPU, RAM, network,
data distributions, and concurrent ERP operations. Review query plans, peak
memory, pool pressure, p95 response times, export throughput, and write latency.
Per-process admission is not a deployment-wide cap when running multiple API
replicas; capacity planning must account for the number of replicas and database
connection limits. Browser interaction and live PostgreSQL timing have not been
verified by this embedded benchmark. Do not extrapolate local median times to a
hosted database or claim support for 1,000 simultaneous users.
