import { v } from '../middleware/validate.js';
import { HttpError } from '../middleware/error.js';
import { hasPermission } from './permissions.js';
import { scopeSql } from './accessScope.js';
import { withTransaction } from '../db/pool.js';
import { analyticsMonths, MONTH_PATTERN, comparisonMonth } from '../../../shared/analyticsPeriods.mjs';

const payrollPermission = 'payroll.read';
const overview = { id: 'payroll-overview', group: 'Payroll', title: 'Payroll overview', permission: payrollPermission };
// Cost endpoints expose only cost fields, with the existing independent company-cost scope.
export const financialAnalyticsDefinitions = [
  { id: 'payroll-earnings', group: 'Payroll', title: 'Earnings, allowances & benefits', permission: payrollPermission,
    totalKey: 'grossMinor', fields: {
      basicMinor: 'sum(pe.basic_minor)', allowanceMinor: 'sum(pe.allowance_minor)',
      benefitMinor: 'sum(COALESCE(pe.benefit_minor,0))', grossMinor: 'sum(pe.gross_minor)',
    } },
  { id: 'payroll-deductions', group: 'Payroll', title: 'Taxes, pension & deductions', permission: payrollPermission,
    totalKey: 'deductionsMinor', fields: {
      deductionsMinor: 'sum(pe.gross_minor::numeric-pe.net_minor)', incomeTaxMinor: 'sum(pe.income_tax_minor)',
      otherTaxMinor: 'sum(pe.other_tax_minor)', pensionMinor: 'sum(pe.employee_pension_minor)',
      staffLoanMinor: 'sum(COALESCE(loan.amount,0))',
      otherDeductionMinor: 'sum(pe.other_deductions_minor-COALESCE(loan.amount,0))',
    }, loan: true },
  { id: 'employer-cost', group: 'Finance', title: 'Employer cost analysis', permission: 'company_costs.read',
    totalKey: 'employerCostMinor', fields: {
      grossMinor: 'sum(pe.gross_minor)', employerPensionMinor: 'sum(pe.employer_pension_minor)',
      employerCostMinor: 'sum(pe.employer_cost_minor)', netMinor: 'sum(pe.net_minor)',
    } },
];
export const analyticsCatalog = user => [overview, ...financialAnalyticsDefinitions].filter(item => hasPermission(user, item.permission))
  .map(({ id, group, title }) => ({ id, group, title }));

const monthRule = () => v.string({ required: true, pattern: MONTH_PATTERN, patternMessage: 'Use YYYY-MM' });
export const payrollAnalyticsSchema = {
  fromMonth: monthRule(), toMonth: monthRule(), departmentId: v.int({ min: 1 }),
  comparison: v.enum({ values: ['previous_month', 'previous_year', 'none'], default: 'previous_month' }),
};

const loanJoin = `LEFT JOIN LATERAL (SELECT sum(i.amount_minor) AS amount FROM payroll_entry_items i
  WHERE i.entry_id=pe.id AND i.kind='staff_loan_repayment') loan ON TRUE`;
const paidJoin = `FROM payroll_periods p JOIN payroll_entries pe ON pe.period_id=p.id
  JOIN employees e ON e.id=pe.employee_id LEFT JOIN departments d ON d.id=e.department_id`;
const currencySql = "NULLIF(p.config_snapshot->'settings'->>'currencyCode','')";

// Only departments and months containing paid entries the caller can see.
export async function payrollAnalyticsLookups(user, permission = payrollPermission) {
  return withTransaction(async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const args = [], scope = scopeSql(user, permission, 'e', args);
    const { rows } = await db.query(`SELECT e.department_id AS id, d.name,
      to_char(max(p.period_month),'YYYY-MM') AS latest_month ${paidJoin}
      WHERE p.status='paid' AND ${scope}
      GROUP BY e.department_id,d.name ORDER BY d.name NULLS LAST,e.department_id`, args);
    return {
      latestMonth: rows.reduce((latest, row) => !latest || row.latest_month > latest ? row.latest_month : latest, null),
      departments: rows.filter(row => row.id != null).map(row => ({ id: Number(row.id), name: row.name })),
    };
  });
}

const moneyKeys = ['grossMinor','netMinor','deductionsMinor','incomeTaxMinor','pensionMinor','staffLoanMinor','otherMinor'];
function totals(rows, keys = moneyKeys) {
  if (!rows.length) return null;
  const result = { employeeCount: 0, ...Object.fromEntries(keys.map(key => [key, 0n])) };
  for (const row of rows) {
    result.employeeCount += row.employeeCount;
    for (const key of keys) result[key] += BigInt(row[key]);
  }
  // Aggregate integer minor units exactly even above JS's safe integer range.
  for (const key of keys) result[key] = result[key].toString();
  return result;
}
const datasetKey = row => row.currency ? `currency:${row.currency}` : `unknown:${row.month}`;
function groupRows(rows, key) {
  const result = new Map();
  for (const row of rows) {
    const group = key(row);
    if (!result.has(group)) result.set(group, []);
    result.get(group).push(row);
  }
  return result;
}
function normalizedRow(row) {
  const gross = BigInt(row.gross_minor), net = BigInt(row.net_minor), tax = BigInt(row.tax_minor);
  const pension = BigInt(row.pension_minor), loan = BigInt(row.loan_minor);
  const deductions = gross - net;
  return {
    month: row.month, currency: row.currency, departmentId: row.department_id == null ? null : Number(row.department_id),
    departmentName: row.department_name ?? 'Unassigned', employeeCount: Number(row.employee_count),
    grossMinor: gross.toString(), netMinor: net.toString(), deductionsMinor: deductions.toString(),
    incomeTaxMinor: tax.toString(), pensionMinor: pension.toString(), staffLoanMinor: loan.toString(),
    otherMinor: (deductions - tax - pension - loan).toString(),
  };
}

// All comparisons use the exact calendar comparison month and the same
// currency. Unknown legacy currencies are isolated by month and never compared.
export function buildPayrollAnalytics(rows, filters) {
  return buildDatasets(rows.map(normalizedRow), filters, moneyKeys, 'grossMinor', true);
}
function buildDatasets(rows, filters, keys, totalKey, overview = false) {
  const months = analyticsMonths(filters.fromMonth, filters.toMonth);
  const all = groupRows(rows, datasetKey);
  const datasets = [];
  for (const [key, datasetRows] of all) {
    const monthRows = groupRows(datasetRows, row => row.month);
    const available = months.filter(month => monthRows.has(month));
    if (!available.length) continue;
    const latestMonth = available.at(-1);
    const currency = datasetRows[0].currency;
    const compareMonth = currency ? comparisonMonth(latestMonth, filters.comparison) : null;
    const currentRows = monthRows.get(latestMonth);
    const compareRows = compareMonth ? monthRows.get(compareMonth) ?? [] : [];
    const previousDepartments = new Map(compareRows.map(row => [row.departmentId, row]));
    const current = totals(currentRows, keys);
    const departments = currentRows.map(row => ({
      id: row.departmentId == null ? 'unassigned' : row.departmentId,
      departmentId: row.departmentId, departmentName: row.departmentName,
      ...(overview ? {
        employeeCount: row.employeeCount, grossMinor: row.grossMinor,
        comparisonGrossMinor: previousDepartments.get(row.departmentId)?.grossMinor ?? null,
      } : {
        ...totals([row], keys),
        comparisonTotalMinor: previousDepartments.get(row.departmentId)?.[totalKey] ?? null,
      }),
    })).sort((a, b) => BigInt(a[totalKey]) === BigInt(b[totalKey])
      ? a.departmentName.localeCompare(b.departmentName) : BigInt(a[totalKey]) > BigInt(b[totalKey]) ? -1 : 1);
    datasets.push({
      key, currency, latestMonth, comparisonMonth: compareMonth, current, comparison: totals(compareRows, keys),
      // No paid payroll (or a different currency) is missing, not a zero payroll.
      trend: months.map(month => ({ month, totals: totals(monthRows.get(month) ?? [], keys) })),
      departments,
    });
  }
  datasets.sort((a, b) => b.latestMonth.localeCompare(a.latestMonth) || a.key.localeCompare(b.key));
  return { fromMonth: filters.fromMonth, toMonth: filters.toMonth, departmentId: filters.departmentId ?? null,
    comparison: filters.comparison, datasets };
}

export async function readPayrollAnalytics(user, filters) {
  let earliest;
  try {
    analyticsMonths(filters.fromMonth, filters.toMonth);
    earliest = comparisonMonth(filters.fromMonth, filters.comparison) ?? filters.fromMonth;
  } catch (err) {
    throw new HttpError(400, err.message, 'validation');
  }
  // At most 24 requested months plus comparison lookback. Scope is applied
  // before any grouping or totals; the source fields are saved paid payroll.
  return withTransaction(async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const args = [earliest + '-01', filters.toMonth + '-01', filters.departmentId ?? null];
    const scope = scopeSql(user, payrollPermission, 'e', args);
    const { rows } = await db.query(`SELECT to_char(p.period_month,'YYYY-MM') AS month, ${currencySql} AS currency,
      e.department_id, d.name AS department_name, count(*)::int AS employee_count,
      sum(pe.gross_minor)::text AS gross_minor, sum(pe.net_minor)::text AS net_minor,
      sum(pe.income_tax_minor)::text AS tax_minor, sum(pe.employee_pension_minor)::text AS pension_minor,
      sum(COALESCE(loan.amount,0))::text AS loan_minor
      ${paidJoin}
      ${loanJoin}
      WHERE p.status='paid' AND p.period_month >= $1::date AND p.period_month <= $2::date
        AND ($3::bigint IS NULL OR e.department_id=$3) AND ${scope}
      GROUP BY p.period_month,${currencySql},e.department_id,d.name
      ORDER BY p.period_month,d.name NULLS LAST,e.department_id`, args);
    return buildPayrollAnalytics(rows, filters);
  });
}

// Financial workspaces share the same comparison, currency and department rules.
export function buildFinancialAnalytics(rows, filters, definition) {
  const keys = Object.keys(definition.fields);
  return buildDatasets(rows.map(row => ({
    month: row.month, currency: row.currency, departmentId: row.department_id == null ? null : Number(row.department_id),
    departmentName: row.department_name ?? 'Unassigned', employeeCount: Number(row.employee_count),
    ...Object.fromEntries(keys.map(key => [key, String(row[key])])),
  })), filters, keys, definition.totalKey);
}

export async function readFinancialAnalytics(user, filters, definition) {
  if (!financialAnalyticsDefinitions.includes(definition) || !hasPermission(user, definition.permission)) {
    throw new HttpError(403, 'Access denied', 'forbidden');
  }
  let earliest;
  try {
    analyticsMonths(filters.fromMonth, filters.toMonth);
    earliest = comparisonMonth(filters.fromMonth, filters.comparison) ?? filters.fromMonth;
  } catch (err) {
    throw new HttpError(400, err.message, 'validation');
  }
  return withTransaction(async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const args = [earliest+'-01', filters.toMonth+'-01', filters.departmentId ?? null];
    const scope = scopeSql(user, definition.permission, 'e', args);
    const where = `WHERE p.status='paid' AND p.period_month >= $1::date AND p.period_month <= $2::date
      AND ($3::bigint IS NULL OR e.department_id=$3) AND ${scope}`;
    const fields = Object.entries(definition.fields).map(([key, sql]) => `${sql}::text AS "${key}"`).join(', ');
    const { rows } = await db.query(`SELECT to_char(p.period_month,'YYYY-MM') AS month, ${currencySql} AS currency,
      e.department_id, d.name AS department_name, count(*)::int AS employee_count, ${fields}
      ${paidJoin} ${definition.loan ? loanJoin : ''} ${where}
      GROUP BY p.period_month,${currencySql},e.department_id,d.name`, args);
    const result = buildFinancialAnalytics(rows, filters, definition);
    if (definition.id === 'payroll-earnings' && result.datasets.length) {
      // Saved item snapshots only. Legacy lump-sum allowances have unknown taxability.
      // Query only the latest selected paid month per currency, within the same scope/transaction.
      const latest = [...new Set(result.datasets.map(d => d.latestMonth+'-01'))];
      const { rows: breakdown } = await db.query(`WITH entries AS (
        SELECT to_char(p.period_month,'YYYY-MM') AS month, ${currencySql} AS currency,
          pe.allowances, pe.benefits, pe.allowance_minor
        ${paidJoin} ${where} AND p.period_month=ANY($${args.length+1}::date[])
      ), items AS (
        SELECT month,currency,'allowance' AS kind,btrim(i->>'type') AS label,
          (i->>'taxable')::boolean AS taxable,(i->>'amountMinor')::numeric AS amount
        FROM entries CROSS JOIN LATERAL jsonb_array_elements(allowances) i
        UNION ALL
        SELECT month,currency,'benefit',btrim(i->>'type'),(i->>'taxable')::boolean,(i->>'amountMinor')::numeric
        FROM entries CROSS JOIN LATERAL jsonb_array_elements(benefits) i
        UNION ALL
        SELECT month,currency,'allowance','Legacy / unclassified',NULL::boolean,allowance_minor::numeric
        FROM entries WHERE allowances IS NULL AND allowance_minor<>0
      )
      SELECT month,currency,kind,min(label) AS label,taxable,trunc(sum(amount))::text AS amount
      FROM items GROUP BY month,currency,kind,lower(label),taxable
      ORDER BY kind,lower(label),taxable NULLS LAST`, [...args,latest]);
      for (const dataset of result.datasets) {
        dataset.earningsTypes = breakdown.filter(row => datasetKey(row) === dataset.key && row.month === dataset.latestMonth)
          .map(({kind,label,taxable,amount}) => ({kind,label,taxable,amountMinor:amount}));
      }
    }
    return result;
  });
}
