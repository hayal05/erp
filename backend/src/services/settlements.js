import { HttpError } from '../middleware/error.js';
export const LOAN_FUND_KIND = 'staff_loan_repayment';
export const SETTLEMENT_KINDS = Object.freeze(['income_tax','pension',LOAN_FUND_KIND]);
// Each aggregate is calculated separately to avoid multiplying employee amounts by payment count.
// Keep the original settlement formula shared with BI. The bounded variant
// applies paid-payroll month constraints to all three component scans, not
// just the final output, and includes all transfer dates for those cohorts.
function liabilityCte(bounded=false){
  const range=bounded?' AND p.period_month >= $1::date AND p.period_month < $2::date':'';
  return `WITH liabilities AS (
  SELECT p.id, p.period_month, p.paid_on, p.config_snapshot->'settings'->>'currencyCode' AS currency,
    count(e.id)::int AS employee_count, COALESCE(sum(e.income_tax_minor),0) AS tax_due,
    COALESCE(sum(e.employee_pension_minor),0) AS employee_pension,
    COALESCE(sum(e.employer_pension_minor),0) AS employer_pension
  FROM payroll_periods p LEFT JOIN payroll_entries e ON e.period_id=p.id WHERE p.status='paid'${range} GROUP BY p.id
), loan_dues AS (
  SELECT e.period_id, sum(i.amount_minor) AS loan_due
  FROM payroll_entry_items i JOIN payroll_entries e ON e.id=i.entry_id
  JOIN payroll_periods p ON p.id=e.period_id
  WHERE p.status='paid' AND i.kind='staff_loan_repayment'${range} GROUP BY e.period_id
), payments AS (
  SELECT s.period_id, COALESCE(sum(s.amount_minor) FILTER(WHERE s.kind='income_tax'),0) AS tax_settled,
    COALESCE(sum(s.amount_minor) FILTER(WHERE s.kind='pension'),0) AS pension_settled,
    COALESCE(sum(s.amount_minor) FILTER(WHERE s.kind='staff_loan_repayment'),0) AS loan_settled
  FROM payroll_settlements s${bounded?" JOIN payroll_periods p ON p.id=s.period_id WHERE p.status='paid'"+range:''} GROUP BY s.period_id
), balances AS (
  SELECT l.*, COALESCE(s.tax_settled,0) AS tax_settled, COALESCE(s.pension_settled,0) AS pension_settled,
    l.tax_due-COALESCE(s.tax_settled,0) AS tax_balance,
    l.employee_pension+l.employer_pension-COALESCE(s.pension_settled,0) AS pension_balance,
    COALESCE(d.loan_due,0) AS loan_due, COALESCE(s.loan_settled,0) AS loan_settled,
    COALESCE(d.loan_due,0)-COALESCE(s.loan_settled,0) AS loan_balance
  FROM liabilities l LEFT JOIN payments s ON s.period_id=l.id LEFT JOIN loan_dues d ON d.period_id=l.id
)`;
}
export const LIABILITY_CTE=liabilityCte();
export const BOUNDED_LIABILITY_CTE=liabilityCte(true);
export function safeAmount(value) {
  const n=Number(value);
  if(!Number.isSafeInteger(n)) throw new HttpError(500,'Settlement total exceeds the supported amount range','amount_range');
  return n;
}
export const toBalance = r => ({ id:Number(r.id),month:r.month,paidOn:r.paid_on,currency:r.currency,employeeCount:r.employee_count,
  incomeTaxMinor:safeAmount(r.tax_due),incomeTaxSettledMinor:safeAmount(r.tax_settled),incomeTaxBalanceMinor:safeAmount(r.tax_balance),
  employeePensionMinor:safeAmount(r.employee_pension),companyPensionMinor:safeAmount(r.employer_pension),
  pensionMinor:safeAmount(BigInt(r.employee_pension)+BigInt(r.employer_pension)),pensionSettledMinor:safeAmount(r.pension_settled),pensionBalanceMinor:safeAmount(r.pension_balance),
  staffLoanRepaymentMinor:safeAmount(r.loan_due),staffLoanSettledMinor:safeAmount(r.loan_settled),staffLoanBalanceMinor:safeAmount(r.loan_balance) });
export const settlementRemaining = (row,kind) => BigInt(kind==='income_tax'?row.tax_balance:kind==='pension'?row.pension_balance:row.loan_balance);
export const PAYMENT_COLUMNS = `s.id,s.period_id,s.kind,s.amount_minor,to_char(s.payment_date,'YYYY-MM-DD') AS payment_date,
  s.reference,s.notes,s.recorded_at,u.full_name AS recorded_by`;
export const toPayment = r => ({id:Number(r.id),periodId:Number(r.period_id),kind:r.kind,amountMinor:safeAmount(r.amount_minor),
  paymentDate:r.payment_date,reference:r.reference,notes:r.notes,recordedAt:r.recorded_at,recordedBy:r.recorded_by});
export async function paidPeriod(db,id,{lock=false}={}) {
  const {rows:[r]}=await db.query(`SELECT id,status,to_char(paid_on,'YYYY-MM-DD') AS paid_on FROM payroll_periods WHERE id=$1${lock?' FOR UPDATE':''}`,[id]);
  if(!r)throw new HttpError(404,'Payroll period not found','not_found');
  if(r.status!=='paid')throw new HttpError(409,'Only payrolls marked Paid have settlement payables','conflict');
  return r;
}
