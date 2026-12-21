import { HttpError } from '../middleware/error.js';
import { audit } from './audit.js';
import { sumMinor } from './money.js';

export const STAFF_LOAN_ITEM = 'staff_loan_repayment';
export const isStaffLoanItem = item => item.kind === STAFF_LOAN_ITEM;

// Earlier migration fixtures still exercise legacy payroll. If the loan
// foundation exists but its integration migration is missing, fail closed.
export async function staffLoanPayrollAvailable(db) {
  const {rows:[r]}=await db.query("SELECT to_regclass('staff_loan_payroll_reservations') IS NOT NULL AS enabled, to_regclass('staff_loans') IS NOT NULL AS foundation");
  if (r.foundation && !r.enabled) throw new HttpError(503,'Apply the staff loan payroll migration before processing payroll','migration_required');
  return r.enabled;
}
export async function loadPayrollLoanContext(db) {
  const loanIntegration=await staffLoanPayrollAvailable(db);
  if(!loanIntegration)return {loanIntegration};
  const {rows:[r]}=await db.query('SELECT currency_code FROM payroll_settings');
  return {loanIntegration,loanCurrency:r.currency_code};
}

// One query across the period's employees. Only funded loans and installments
// already due by this payroll month enter the calculation.
export async function loadPayrollLoanCandidates(db, employeeIds, month) {
  const {rows}=await db.query(`SELECT l.id,l.employee_id,l.loan_type_name,l.currency_code,
    b.outstanding_minor,(b.repaid_minor-l.schedule_repaid_minor) AS repaid_minor,COALESCE(r.reserved_minor,0) AS reserved_minor,
    COALESCE((SELECT sum(i.amount_minor) FROM staff_loan_installments i
      WHERE i.loan_id=l.id AND i.schedule_version=l.schedule_version AND i.due_month<= $2::date),0) AS scheduled_minor
    FROM staff_loans l JOIN staff_loan_balances b ON b.loan_id=l.id
    LEFT JOIN staff_loan_payroll_reservations r ON r.loan_id=l.id
    WHERE l.employee_id=ANY($1::bigint[]) AND l.status='active' AND b.outstanding_minor>0
      AND l.repayment_start_month<=$2::date AND EXISTS(
      SELECT 1 FROM staff_loan_transactions t WHERE t.loan_id=l.id AND t.kind='disbursement'
      AND date_trunc('month',t.transaction_date)::date<=$2::date)
    ORDER BY l.repayment_start_month,l.id`,[employeeIds,month.length===7?month+'-01':month]);
  const byEmployee=new Map();
  for(const row of rows){
    const id=Number(row.employee_id);
    if(!byEmployee.has(id))byEmployee.set(id,[]);
    byEmployee.get(id).push(row);
  }
  return byEmployee;
}

// Oldest due loan first; collect overdue shortages before future installments.
// Never reduce the employee's net below zero or deduct reserved principal.
// Existing manual deductions, tax and pension take precedence.
export function addStaffLoanDeductions(computed, candidates=[], currency) {
  let availableNet=Math.max(0,computed.netMinor);
  const items=[];
  for(const row of candidates){
    const due=Math.max(0,Math.min(Number(row.outstanding_minor),Number(row.scheduled_minor)-Number(row.repaid_minor))-Number(row.reserved_minor));
    if(due>0&&row.currency_code!==currency)throw new HttpError(409,'A due staff loan uses a different currency from payroll. Review its currency before processing payroll.','loan_currency_mismatch',{loanId:Number(row.id)});
    const amountMinor=Math.min(availableNet,due);
    if(amountMinor<=0)continue;
    items.push({kind:STAFF_LOAN_ITEM,label:'Staff loan LN-'+String(row.id).padStart(6,'0')+' · '+row.loan_type_name,rate:null,baseMinor:null,amountMinor,sourceId:Number(row.id)});
    availableNet-=amountMinor;
  }
  const total=sumMinor(items.map(i=>i.amountMinor));
  return {...computed,otherDeductionsMinor:sumMinor([computed.otherDeductionsMinor,total]),netMinor:computed.netMinor-total,items:[...computed.items,...items]};
}

// Use only the frozen approved items, not today's schedule or salary.
export async function postStaffLoanRepayments(db,{periodId,actorId,paidOn,month}){
  const {rows}=await db.query(`SELECT i.source_id AS loan_id,i.amount_minor,e.id AS entry_id
    FROM payroll_entries e JOIN payroll_entry_items i ON i.entry_id=e.id
    WHERE e.period_id=$1 AND i.kind='staff_loan_repayment' ORDER BY i.source_id`,[periodId]);
  for(const row of rows){
    await db.query(`INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,payroll_entry_id,recorded_by_user_id)
      VALUES($1,'payroll_repayment',$2,$3,$4,$5,$6)`,
      [row.loan_id,row.amount_minor,paidOn,'staff-loan-payroll:'+row.loan_id+':'+row.entry_id,row.entry_id,actorId]);
    const {rows:[balance]}=await db.query('SELECT outstanding_minor FROM staff_loan_balances WHERE loan_id=$1',[row.loan_id]);
    const repaid=Number(balance.outstanding_minor)===0;
    if(repaid)await db.query("UPDATE staff_loans SET status='repaid',version=version+1,updated_at=now() WHERE id=$1",[row.loan_id]);
    await audit(db,{actorId,action:'staff_loan.payroll_repayment',entityType:'staff_loan',entityId:Number(row.loan_id),
      details:{periodId,payrollMonth:month,repaymentMinor:Number(row.amount_minor),outstandingMinor:Number(balance.outstanding_minor),paidOn,...(repaid?{from:'active',to:'repaid'}:{})}});
  }
}

// Pending administrative approval requests must not silently apply different
// loan deductions after a reservation, payment, disbursement or schedule change.
export async function staffLoanPayrollFingerprint(db,operation){
  if(!await staffLoanPayrollAvailable(db))return null;
  const payment=operation.permission==='payroll.pay';
  const {rows:[r]}=await db.query(`SELECT count(*)::int AS count,
    md5(COALESCE(string_agg(md5(jsonb_build_array(l.id,l.version,l.status,l.schedule_version,l.currency_code,
      b.outstanding_minor,b.repaid_minor,COALESCE(r.reserved_minor,0))::text),'' ORDER BY l.id),'')) AS digest
    FROM staff_loans l JOIN staff_loan_balances b ON b.loan_id=l.id LEFT JOIN staff_loan_payroll_reservations r ON r.loan_id=l.id
    WHERE ${payment?"EXISTS(SELECT 1 FROM payroll_entry_items i JOIN payroll_entries e ON e.id=i.entry_id WHERE e.period_id=$1 AND i.kind='staff_loan_repayment' AND i.source_id=l.id)":"l.status='active'"}`,payment?[operation.periodId]:[]);
  return r.count?r.digest:null;
}
