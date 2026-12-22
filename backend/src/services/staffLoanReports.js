import { withTransaction } from '../db/pool.js';
import { withAnalyticsRead } from './analyticsRead.js';
import { scopeSql } from './accessScope.js';
import { v } from '../middleware/validate.js';
import { pageSchema, pageOffset, pageResult, likePattern } from './sql.js';
import { attendanceWorkbook } from './attendanceWorkbook.js';
import { attendancePdf } from './attendancePdf.js';
import { formatMoneyMinor } from './reportExportOverview.js';

const permission = 'staff_loans.read';
const fundedStatuses = ['active', 'paused', 'repaid'];
const statusOptions = fundedStatuses.map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }));
const currencyFormat = new Intl.NumberFormat('en-US');
const loanCode = "('LN-'||lpad(l.id::text,greatest(6,length(l.id::text)),'0'))";
const from = `FROM staff_loans l JOIN staff_loan_balances b ON b.loan_id=l.id
  JOIN employees e ON e.id=l.employee_id JOIN users u ON u.id=e.user_id
  LEFT JOIN departments d ON d.id=e.department_id`;
const funded = "b.disbursed_minor>0 AND l.status IN ('active','paused','repaid')";

export async function staffLoanReportLookups(user,{analytics=false}={}) {
  const transaction=analytics?withAnalyticsRead:work=>withTransaction(async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return work(db);
  });
  return transaction(async db => {
    const args = [], scope = scopeSql(user, permission, 'e', args);
    // Lookups only disclose departments/types of funded loans the same user
    // could already see. Retain inactive/historical types for older loans.
    const { rows } = await db.query(`SELECT DISTINCT e.department_id,d.name AS department_name,
      l.loan_type_id,l.loan_type_name FROM staff_loans l JOIN staff_loan_balances b ON b.loan_id=l.id
      JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE ${funded} AND ${scope} ORDER BY l.loan_type_id,l.loan_type_name,e.department_id`, args);
    const departments = new Map(), loanTypes = new Map();
    for (const r of rows) {
      if (r.department_id != null) departments.set(Number(r.department_id), { id: Number(r.department_id), name: r.department_name });
      // If a type was renamed, the selector still filters the original stable
      // type ID and the report displays the frozen name on each loan.
      const id = Number(r.loan_type_id);
      if (!loanTypes.has(id)) loanTypes.set(id, new Set());
      loanTypes.get(id).add(r.loan_type_name);
    }
    return {
      departments: [...departments.values()].sort((a,b) => a.name.localeCompare(b.name)),
      loanTypes: [...loanTypes.entries()].map(([id,names]) => ({id,name:[...names].join(' / ')})).sort((a,b) => a.name.localeCompare(b.name)),
    };
  });
}

async function readLoanBalances(user, filters) {
  return withTransaction(async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const args = [filters.departmentId ?? null, filters.loanTypeId ?? null, filters.status ?? null, likePattern(filters.search ?? '')];
    const scope = scopeSql(user, permission, 'e', args);
    const eligible = `WITH eligible AS (
      SELECT l.id, e.employee_code, u.full_name, d.name AS department_name, ${loanCode} AS loan_code,
        l.loan_type_name, l.currency_code, l.status, b.disbursed_minor, b.repaid_minor, b.outstanding_minor
      ${from}
      WHERE ${funded} AND ${scope}
        AND ($1::bigint IS NULL OR e.department_id=$1)
        AND ($2::bigint IS NULL OR l.loan_type_id=$2)
        AND ($3::text IS NULL OR l.status=$3)
        AND (e.employee_code ILIKE $4 ESCAPE '\\' OR u.full_name ILIKE $4 ESCAPE '\\' OR ${loanCode} ILIKE $4 ESCAPE '\\')
    )`;
    const { rows: totals } = await db.query(`${eligible}
      SELECT currency_code, count(*)::int AS loan_count,
        sum(disbursed_minor) AS principal, sum(repaid_minor) AS repaid, sum(outstanding_minor) AS outstanding
      FROM eligible GROUP BY currency_code ORDER BY currency_code`, args);
    const total = totals.reduce((sum, r) => sum + Number(r.loan_count), 0);
    const { rows } = await db.query(`${eligible}
      SELECT * FROM eligible ORDER BY employee_code,id LIMIT $${args.length+1} OFFSET $${args.length+2}`,
      [...args, filters.pageSize, pageOffset(filters)]);
    const items = rows.map(r => ({
      id: Number(r.id), employeeCode: r.employee_code, fullName: r.full_name, departmentName: r.department_name,
      loanCode: r.loan_code, loanTypeName: r.loan_type_name, currency: r.currency_code, status: r.status,
      principal: Number(r.disbursed_minor)/100, repaid: Number(r.repaid_minor)/100, outstanding: Number(r.outstanding_minor)/100,
    }));
    // These are aggregate values for the entire scoped, filtered result, not
    // the currently displayed page. Never mix different currencies.
    const summaryMetrics = [{ label: filters.status === 'active' ? 'Active loans' : 'Funded loans', value: currencyFormat.format(total) }];
    for (const r of totals) for (const [key,label] of [['principal','Principal'],['repaid','Repaid'],['outstanding','Outstanding']]) {
      summaryMetrics.push({ label: `${label} (${r.currency_code})`, value: formatMoneyMinor(BigInt(r[key])) });
    }
    return { ...pageResult(items, filters, total), summaryMetrics };
  });
}

export const staffLoanReports = [
  ['staff-loan-balances', {
    title: 'Loan balances by employee', group: 'Staff loans', permission,
    description: 'Current funded loan balances from the posted loan ledger. Excludes unfunded applications and unposted payroll reservations. Department is the employee’s current assignment; loan type names are retained from each loan.',
    lookupPath: '/reports/staff-loan-lookups', exports: { xlsx: attendanceWorkbook, pdf: attendancePdf },
    filters: [
      { key: 'departmentId', label: 'Department', type: 'select', placeholder: 'All departments', lookup: 'departments' },
      { key: 'loanTypeId', label: 'Loan type', type: 'select', placeholder: 'All types', lookup: 'loanTypes' },
      { key: 'status', label: 'Status', type: 'select', placeholder: 'All funded statuses', options: statusOptions, default: 'active' },
      { key: 'search', label: 'Employee or loan ID', type: 'search', placeholder: 'Search name or ID' },
    ],
    schema: { ...pageSchema, departmentId: v.int({ min: 1 }), loanTypeId: v.int({ min: 1 }),
      status: v.enum({ values: fundedStatuses }), search: v.string({ max: 120 }) },
    columns: [
      { key: 'employeeCode', header: 'Employee ID', width: 15 }, { key: 'fullName', header: 'Employee', width: 24 },
      { key: 'departmentName', header: 'Department', width: 18 }, { key: 'loanCode', header: 'Loan ID', width: 15 },
      { key: 'loanTypeName', header: 'Loan type', width: 18 }, { key: 'currency', header: 'Currency', width: 10 },
      { key: 'principal', header: 'Principal', width: 16, type: 'money' }, { key: 'repaid', header: 'Repaid', width: 16, type: 'money' },
      { key: 'outstanding', header: 'Outstanding', width: 16, type: 'money' }, { key: 'status', header: 'Status', width: 12 },
    ],
    preview: readLoanBalances,
  }],
];
