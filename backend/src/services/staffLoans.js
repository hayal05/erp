import {createHash} from 'node:crypto';
import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {scopeSql,coversEmployee} from './accessScope.js';
import {MAX_MINOR} from './money.js';
import {validationError} from './dbErrors.js';
import {pageSchema,pageOffset,pageResult,likePattern} from './sql.js';
import {audit,diffFields} from './audit.js';
import {companyDate} from './attendance.js';
import {hasPermission} from './permissions.js';
import {staffLoanQuote} from './staffLoanSchedule.js';

export const loanStatuses=['draft','pending','approved','active','paused','repaid','rejected','cancelled'];
const terms={
  loanTypeId:v.int({required:true,min:1}),purpose:v.string({required:true,max:1000}),
  principalMinor:v.int({required:true,min:1,max:MAX_MINOR}),
  repaymentMonths:v.int({required:true,min:1,max:2147483647}),repaymentStartMonth:v.date({required:true}),
  remarks:v.string({default:'',max:1000}),
};
export const loanCreate={employeeId:v.int({required:true,min:1}),...terms};
export const loanUpdate={version:v.int({required:true,min:1,max:2147483647}),...terms};
export const loanListQuery={...pageSchema,search:v.string({max:120}),status:v.enum({values:loanStatuses}),loanTypeId:v.int({min:1}),monitor:v.enum({values:['overdue','reserved']})};
export const loanEmployeeQuery={...pageSchema,search:v.string({required:true,min:1,max:120})};
const notFound=()=>new HttpError(404,'Loan or employee not found in your access scope','not_found');
const manage='staff_loans.manage',read='staff_loans.read',approve='staff_loans.approve',disburse='staff_loans.disburse',repay='staff_loans.repay',adjust='staff_loans.adjust';
const versionField=v.int({required:true,min:1,max:2147483647});
export const loanTransition={version:versionField,note:v.string({default:'',max:1000})};
export const loanReason={version:versionField,note:v.string({required:true,max:1000})};
export const loanDisbursement={...loanTransition,paidOn:v.date({required:true}),paymentMethod:v.enum({required:true,values:['bank_transfer','cash','other']}),paymentReference:v.string({required:true,max:200})};
export const loanRepayment={...loanDisbursement,amountMinor:v.int({required:true,min:1,max:MAX_MINOR})};
export const loanReschedule={...loanReason,repaymentMonths:terms.repaymentMonths,repaymentStartMonth:terms.repaymentStartMonth};
const editable=(user,r)=>r.status==='draft'&&r.employee_status==='active'&&r.account_active&&coversEmployee(user,manage,r.employee_id,r.department_id)&&coversEmployee(user,'employees.read',r.employee_id,r.department_id);
const can=(user,permission,r)=>coversEmployee(user,permission,r.employee_id,r.department_id);
const activeEmployee=r=>r.employee_status==='active'&&r.account_active;
const independentReviewer=(user,r)=>![r.created_by_user_id,r.submitted_by_user_id,r.borrower_user_id].some(id=>id!=null&&Number(id)===Number(user.id));
const independentDisburser=(user,r)=>![r.approved_by_user_id,r.borrower_user_id].some(id=>id!=null&&Number(id)===Number(user.id));
function actions(user,r){
  const reviewer=can(user,approve,r)&&independentReviewer(user,r);
  const registrar=can(user,manage,r)&&can(user,'employees.read',r);
  const servicing=['active','paused'].includes(r.status)&&Number(r.outstanding_minor)>0;
  const independent=Number(user.id)!==Number(r.borrower_user_id);
  const adjustable=servicing&&independent&&can(user,adjust,r)&&Number(r.reserved_minor)===0;
  return {canRepay:servicing&&independent&&can(user,repay,r)&&Number(r.outstanding_minor)>Number(r.reserved_minor),
    canPause:adjustable&&r.status==='active',canResume:adjustable&&r.status==='paused',canReschedule:adjustable,
    canSubmit:editable(user,r),canApprove:r.status==='pending'&&reviewer&&activeEmployee(r),
    canReject:r.status==='pending'&&reviewer,
    canCancel:((r.status==='draft'||r.status==='pending')&&registrar)||(r.status==='approved'&&reviewer&&Number(r.disbursed_minor)===0),
    canDisburse:r.status==='approved'&&activeEmployee(r)&&can(user,disburse,r)&&independentDisburser(user,r)&&Number(r.disbursed_minor)===0};
}
// Share the saved schedule/reservation definitions with read-only portfolio BI.
export const staffLoanMonitoringColumns=`COALESCE(pr.reserved_minor,0) reserved_minor,
  CASE WHEN l.status='active' THEN greatest(0,least(b.outstanding_minor,COALESCE(m.past,0)-(b.repaid_minor-l.schedule_repaid_minor))) ELSE 0 END::bigint overdue_minor,
  CASE WHEN l.status='active' THEN greatest(0,least(b.outstanding_minor,COALESCE(m.due,0)-(b.repaid_minor-l.schedule_repaid_minor))-COALESCE(pr.reserved_minor,0)) ELSE 0 END::bigint due_minor`;
const columns=`l.*,e.employee_code,u.full_name employee_name,e.department_id,e.status employee_status,u.is_active account_active,u.id borrower_user_id,
  d.name department_name,p.name position_name,e.job_title,to_char(l.repayment_start_month,'YYYY-MM-DD') start_month,
  to_char(disb.transaction_date,'YYYY-MM-DD') disbursed_on,
  COALESCE(b.disbursed_minor,0) disbursed_minor,COALESCE(b.repaid_minor,0) repaid_minor,COALESCE(b.outstanding_minor,0) outstanding_minor,
  ${staffLoanMonitoringColumns}`;
const from=`FROM staff_loans l JOIN employees e ON e.id=l.employee_id JOIN users u ON u.id=e.user_id
 LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id
 LEFT JOIN staff_loan_transactions disb ON disb.loan_id=l.id AND disb.kind='disbursement'
 JOIN staff_loan_balances b ON b.loan_id=l.id
 LEFT JOIN staff_loan_payroll_reservations pr ON pr.loan_id=l.id`;
const companyMonth=()=>companyDate().slice(0,7)+'-01';
export const staffLoanMonitorJoin=month=>`LEFT JOIN LATERAL (
 SELECT sum(amount_minor) FILTER(WHERE due_month<${month}::date) past,
   sum(amount_minor) FILTER(WHERE due_month<=${month}::date) due
 FROM staff_loan_installments i WHERE i.loan_id=l.id AND i.schedule_version=l.schedule_version
 AND i.due_month<=${month}::date
) m ON TRUE`;
const monitorJoin=staffLoanMonitorJoin;
function view(user,r,detail=false){
  const item={id:Number(r.id),loanCode:'LN-'+String(r.id).padStart(6,'0'),employeeId:Number(r.employee_id),employeeCode:r.employee_code,
    employeeName:r.employee_name,departmentName:r.department_name,positionName:r.position_name,jobTitle:r.job_title,loanTypeId:Number(r.loan_type_id),loanTypeName:r.loan_type_name,
    principalMinor:Number(r.principal_minor),currencyCode:r.currency_code,repaymentMonths:Number(r.repayment_months),
    repaymentStartMonth:r.start_month,disbursedOn:r.disbursed_on,disbursedMinor:Number(r.disbursed_minor),repaidMinor:Number(r.repaid_minor),
    outstandingMinor:Number(r.outstanding_minor),reservedMinor:Number(r.reserved_minor),overdueMinor:Number(r.overdue_minor),dueMinor:Number(r.due_minor),
    scheduleRepaidMinor:Number(r.schedule_repaid_minor),schedulePrincipalMinor:Number(r.principal_minor)-Number(r.schedule_repaid_minor),status:r.status,version:Number(r.version),scheduleVersion:Number(r.schedule_version),
    createdAt:r.created_at,canEdit:editable(user,r),...actions(user,r)};
  return detail?{...item,purpose:r.purpose,remarks:r.remarks,quote:staffLoanQuote({...item,principalMinor:item.schedulePrincipalMinor})}:item;
}
export async function listStaffLoans(db,user,query){
  const args=[query.status??null,query.loanTypeId??null,likePattern(query.search??''),query.monitor??null,companyMonth()],scope=scopeSql(user,read,'e',args);
  const {rows:[r]}=await db.query(`WITH visible AS (
    SELECT ${columns} ${from} ${monitorJoin('$5')} WHERE ${scope}
  ), eligible AS (
    SELECT * FROM visible WHERE ($1::text IS NULL OR status=$1)
    AND ($2::bigint IS NULL OR loan_type_id=$2)
    AND ($4::text IS NULL OR ($4='overdue' AND overdue_minor>0) OR ($4='reserved' AND reserved_minor>0))
    AND (employee_name ILIKE $3 ESCAPE '\\' OR employee_code ILIKE $3 ESCAPE '\\' OR loan_type_name ILIKE $3 ESCAPE '\\'
      OR ('LN-'||lpad(id::text,greatest(6,length(id::text)),'0')) ILIKE $3 ESCAPE '\\')
  ), historical_types AS (
    SELECT DISTINCT ON (loan_type_id) loan_type_id AS id,loan_type_name AS name FROM visible v ORDER BY loan_type_id,v.id DESC
  ), selected AS (SELECT * FROM eligible ORDER BY id DESC LIMIT $${args.length+1} OFFSET $${args.length+2})
  SELECT (SELECT count(*)::int FROM eligible) total,
    (SELECT count(*)::int FROM eligible WHERE status='draft') drafts,
    (SELECT count(*)::int FROM eligible WHERE status='active') active,
    (SELECT count(*)::int FROM eligible WHERE status='paused') paused,
    (SELECT count(*)::int FROM eligible WHERE overdue_minor>0) overdue,
    (SELECT COALESCE(sum(reserved_minor) FILTER (WHERE currency_code='ETB'),0)::text FROM eligible) reserved,
    (SELECT COALESCE(sum(outstanding_minor) FILTER (WHERE currency_code='ETB'),0)::text FROM eligible) outstanding,
    COALESCE((SELECT json_agg(selected ORDER BY id DESC) FROM selected),'[]'::json) items,
    COALESCE((SELECT json_agg(historical_types ORDER BY lower(name),id) FROM historical_types),'[]'::json) types`,[...args,query.pageSize,pageOffset(query)]);
  return {...pageResult(r.items.map(row=>view(user,row)),query,r.total),types:r.types.map(t=>({...t,id:Number(t.id)})),summary:{total:r.total,drafts:r.drafts,active:r.active,paused:r.paused,overdue:r.overdue,reservedMinor:r.reserved,outstandingMinor:r.outstanding}};
}
export async function listStaffLoanEmployees(db,user,query){
  const args=[likePattern(query.search)],a=scopeSql(user,manage,'e',args),b=scopeSql(user,'employees.read','e',args);
  const {rows:[r]}=await db.query(`WITH eligible AS (
    SELECT e.id,e.employee_code AS "employeeCode",u.full_name AS "employeeName",d.name AS "departmentName"
    FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.status='active' AND u.is_active AND ${a} AND ${b}
    AND (u.full_name ILIKE $1 ESCAPE '\\' OR e.employee_code ILIKE $1 ESCAPE '\\')
  ), selected AS (SELECT * FROM eligible ORDER BY lower("employeeName"),id LIMIT $${args.length+1} OFFSET $${args.length+2})
  SELECT (SELECT count(*)::int FROM eligible) total,
    COALESCE((SELECT json_agg(selected ORDER BY lower("employeeName"),id) FROM selected),'[]'::json) items`,[...args,query.pageSize,pageOffset(query)]);
  return pageResult(r.items.map(e=>({...e,id:Number(e.id)})),query,r.total);
}
async function loadLoan(db,user,id,{lock=false}={}){
  // Acquire the parent lock before reading derived balances and reservations.
  // At read committed, a lock wait must not leave us using a pre-wait ledger snapshot.
  if(lock){
    const args=[id],scope=scopeSql(user,read,'e',args);
    const {rows}=await db.query(`SELECT l.id FROM staff_loans l JOIN employees e ON e.id=l.employee_id
      JOIN users u ON u.id=e.user_id WHERE l.id=$1 AND ${scope} FOR UPDATE OF l FOR SHARE OF e,u`,args);
    if(!rows.length)throw notFound();
  }
  const args=[id,companyMonth()],scope=scopeSql(user,read,'e',args);
  const {rows:[r]}=await db.query(`SELECT ${columns} ${from} ${monitorJoin('$2')} WHERE l.id=$1 AND ${scope}`,args);
  if(!r)throw notFound();
  return r;
}
export async function readStaffLoan(db,user,id){
  const row=await loadLoan(db,user,id),item=view(user,row,true);
  const {rows:history}=await db.query(`SELECT e.id,e.action,e.from_status AS "fromStatus",e.to_status AS "toStatus",
    u.full_name AS "actorName",e.occurred_at AS "occurredAt",e.note FROM staff_loan_workflow_events e JOIN users u ON u.id=e.actor_user_id
    WHERE e.loan_id=$1 ORDER BY e.id`,[id]);
  const {rows:[payment]}=await db.query(`SELECT to_char(t.transaction_date,'YYYY-MM-DD') AS "paidOn",t.amount_minor AS "amountMinor",
    t.payment_method AS "paymentMethod",t.payment_reference AS "paymentReference",u.full_name AS "recordedBy",t.recorded_at AS "recordedAt"
    FROM staff_loan_transactions t JOIN users u ON u.id=t.recorded_by_user_id WHERE t.loan_id=$1 AND t.kind='disbursement'`,[id]);
  return {...item,companyToday:companyDate(),approvalDate:row.approved_at?companyDate(new Date(row.approved_at)):null,
    history:history.map(e=>({...e,id:Number(e.id)})),disbursement:payment?{...payment,amountMinor:Number(payment.amountMinor)}:null};
}
export async function listStaffLoanInstallments(db,user,id,query){
  const loan=await loadLoan(db,user,id);
  const version=query.scheduleVersion??Number(loan.schedule_version);
  const {rows:versions}=await db.query(`SELECT schedule_version AS version,count(*)::int AS months,
    sum(amount_minor)::bigint AS "principalMinor",to_char(min(due_month),'YYYY-MM-DD') AS "startMonth",
    to_char(max(due_month),'YYYY-MM-DD') AS "endMonth"
    FROM staff_loan_installments WHERE loan_id=$1 GROUP BY schedule_version ORDER BY schedule_version DESC`,[id]);
  if(!versions.some(v=>Number(v.version)===version))throw notFound();
  const {rows:[r]}=await db.query(`WITH current_schedule AS (
    SELECT installment_no AS "installmentNo",to_char(due_month,'YYYY-MM-DD') AS "dueMonth",amount_minor AS "amountMinor"
    FROM staff_loan_installments WHERE loan_id=$1 AND schedule_version=$2
  ), selected AS (SELECT * FROM current_schedule ORDER BY "installmentNo" LIMIT $3 OFFSET $4)
  SELECT (SELECT count(*)::int FROM current_schedule) total,COALESCE((SELECT json_agg(selected ORDER BY "installmentNo") FROM selected),'[]'::json) items`,
  [id,version,query.pageSize,pageOffset(query)]);
  return {...pageResult(r.items.map(i=>({...i,amountMinor:Number(i.amountMinor)})),query,r.total),scheduleVersion:version,currentScheduleVersion:Number(loan.schedule_version),versions:versions.map(v=>({...v,version:Number(v.version),principalMinor:Number(v.principalMinor)}))};
}
export async function listStaffLoanRepayments(db,user,id,query){
  await loadLoan(db,user,id);
  const {rows:[r]}=await db.query(`WITH repayments AS (
    SELECT t.id,t.kind,t.amount_minor AS "amountMinor",to_char(t.transaction_date,'YYYY-MM-DD') AS "paidOn",
      to_char(p.period_month,'YYYY-MM') AS "payrollMonth",u.full_name AS "recordedBy",
      t.payment_method AS "paymentMethod",t.payment_reference AS "paymentReference"
    FROM staff_loan_transactions t JOIN users u ON u.id=t.recorded_by_user_id
    LEFT JOIN payroll_entries e ON e.id=t.payroll_entry_id LEFT JOIN payroll_periods p ON p.id=e.period_id
    WHERE t.loan_id=$1 AND t.kind<>'disbursement'
  ), selected AS (SELECT * FROM repayments ORDER BY "paidOn" DESC,id DESC LIMIT $2 OFFSET $3)
  SELECT (SELECT count(*)::int FROM repayments) total,
    COALESCE((SELECT reserved_minor FROM staff_loan_payroll_reservations WHERE loan_id=$1),0) reserved,
    COALESCE((SELECT json_agg(selected ORDER BY "paidOn" DESC,id DESC) FROM selected),'[]'::json) items`,
  [id,query.pageSize,pageOffset(query)]);
  return {...pageResult(r.items.map(i=>({...i,id:Number(i.id),amountMinor:Number(i.amountMinor)})),query,r.total),reservedMinor:Number(r.reserved)};
}
async function employeeForDraft(db,user,id){
  const {rows:[e]}=await db.query('SELECT e.id,e.department_id,e.status,u.is_active FROM employees e JOIN users u ON u.id=e.user_id WHERE e.id=$1 FOR SHARE OF e,u',[id]);
  if(!e||!coversEmployee(user,manage,e.id,e.department_id)||!coversEmployee(user,'employees.read',e.id,e.department_id)||!coversEmployee(user,read,e.id,e.department_id))throw notFound();
  if(e.status!=='active'||!e.is_active)throw validationError({employeeId:'Choose an active employee'});
}
async function activeType(db,id){
  const {rows:[t]}=await db.query('SELECT id,name FROM staff_loan_types WHERE id=$1 AND active FOR SHARE',[id]);
  if(!t)throw validationError({loanTypeId:'Choose an active loan type'});
  return t;
}
function checkedQuote(body){
  try{return staffLoanQuote(body);}catch(err){throw validationError({repaymentMonths:err.message});}
}
async function saveSchedule(db,id,version,quote){
  // One set-based query rather than one round-trip per month. The shared quote
  // calculates exact amounts and bounds the end date before any write.
  await db.query(`INSERT INTO staff_loan_installments(loan_id,schedule_version,installment_no,due_month,amount_minor)
    SELECT $1,$2,n,($3::date+make_interval(months=>n-1))::date,
      CASE WHEN n=$4 THEN $6::bigint ELSE $5::bigint END FROM generate_series(1,$4::int) n`,
    [id,version,quote.repaymentStartMonth,quote.repaymentMonths,quote.monthlyMinor,quote.finalMinor]);
}
export async function createStaffLoan(db,user,body){
  await employeeForDraft(db,user,body.employeeId);
  const type=await activeType(db,body.loanTypeId),quote=checkedQuote(body);
  const {rows:[r]}=await db.query(`INSERT INTO staff_loans(employee_id,loan_type_id,loan_type_name,purpose,principal_minor,repayment_months,repayment_start_month,remarks,created_by_user_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [body.employeeId,type.id,type.name,body.purpose,body.principalMinor,body.repaymentMonths,body.repaymentStartMonth,body.remarks,user.id]);
  await saveSchedule(db,r.id,1,quote);
  await audit(db,{actorId:user.id,action:'staff_loan.create',entityType:'staff_loan',entityId:r.id,details:{employeeId:body.employeeId,loanTypeName:type.name,principalMinor:body.principalMinor,repaymentMonths:body.repaymentMonths,repaymentStartMonth:body.repaymentStartMonth,status:'draft'}});
  return readStaffLoan(db,user,r.id);
}
export async function updateStaffLoan(db,user,id,body){
  const row=await loadLoan(db,user,id,{lock:true}),before=view(user,row,true);
  if(!coversEmployee(user,manage,row.employee_id,row.department_id)||!coversEmployee(user,'employees.read',row.employee_id,row.department_id))
    throw notFound();
  if(!before.canEdit||before.version!==body.version)throw new HttpError(409,'This loan is no longer editable or has changed. Reload and try again.','conflict');
  const quote=checkedQuote(body);
  const typeName=before.loanTypeId===body.loanTypeId?before.loanTypeName:(await activeType(db,body.loanTypeId)).name;
  const after={...before,...body,loanTypeName:typeName};
  const changes=diffFields(before,after,['loanTypeId','loanTypeName','principalMinor','repaymentMonths','repaymentStartMonth','purpose','remarks']);
  if(!Object.keys(changes).length)return before;
  const regenerate=['principalMinor','repaymentMonths','repaymentStartMonth'].some(k=>Object.hasOwn(changes,k));
  const scheduleVersion=before.scheduleVersion+(regenerate?1:0);
  await db.query(`UPDATE staff_loans SET loan_type_id=$2,loan_type_name=$3,purpose=$4,principal_minor=$5,repayment_months=$6,repayment_start_month=$7,remarks=$8,
    schedule_version=$9,version=version+1,updated_at=now() WHERE id=$1`,
    [id,body.loanTypeId,typeName,body.purpose,body.principalMinor,body.repaymentMonths,body.repaymentStartMonth,body.remarks,scheduleVersion]);
  if(regenerate)await saveSchedule(db,id,scheduleVersion,quote);
  // Private free text does not enter the audit feed. Its modification is still recorded.
  for(const key of ['purpose','remarks'])if(changes[key])changes[key]={from:'[protected]',to:'[updated]'};
  await audit(db,{actorId:user.id,action:'staff_loan.update',entityType:'staff_loan',entityId:id,details:{employeeId:before.employeeId,changes,scheduleVersion}});
  return readStaffLoan(db,user,id);
}

// Draft approval is its own workflow, not the generic administrative change
// queue. Each transition runs under a locked loan/employee row and a version check.
const transitionFlags={submit:'canSubmit',approve:'canApprove',reject:'canReject',cancel:'canCancel',disburse:'canDisburse'};
const targetStatus={submit:'pending',approve:'approved',reject:'rejected',cancel:'cancelled',disburse:'active'};
const expectedStates={submit:['draft'],approve:['pending'],reject:['pending'],cancel:['draft','pending','approved'],disburse:['approved']};
export async function transitionStaffLoan(db,user,id,action,body){
  const r=await loadLoan(db,user,id,{lock:true});
  const permission=action==='submit'?manage:action==='disburse'?disburse:action==='cancel'&&r.status!=='approved'?manage:approve;
  if(!hasPermission(user,permission)||!can(user,permission,r))throw new HttpError(403,'You do not have permission for this loan action','forbidden');
  if(Number(r.version)!==body.version||!expectedStates[action].includes(r.status))throw new HttpError(409,'This loan has changed or is not in the required state. Reload and try again.','conflict');
  if(!actions(user,r)[transitionFlags[action]])throw new HttpError(403,'This action requires an eligible independent staff member and loan status','forbidden');
  const today=companyDate(),firstMonth=today.slice(0,7)+'-01';
  if(action==='submit'||action==='approve'){
    await activeType(db,r.loan_type_id);
    if(r.start_month<firstMonth)throw validationError({repaymentStartMonth:'The first repayment month has passed. Use a current or future month.'});
  }
  if(action==='disburse'){
    const approvedOn=companyDate(new Date(r.approved_at));
    if(body.paidOn<approvedOn||body.paidOn>today)throw validationError({paidOn:'Payment date must be between the approval date and today'});
    if(body.paidOn.slice(0,7)+'-01'>r.start_month)throw validationError({paidOn:'Payment cannot be recorded after the approved first repayment month. Cancel and register revised terms.'});
    // Principal and request key are server-owned. The ledger trigger serializes
    // writers and rejects duplicate disbursements; activation and audit commit atomically.
    await db.query(`INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,recorded_by_user_id,payment_method,payment_reference,remarks)
      VALUES($1,'disbursement',$2,$3,$4,$5,$6,$7,$8)`,
      [id,r.principal_minor,body.paidOn,'staff-loan-disbursement:'+id,user.id,body.paymentMethod,body.paymentReference,body.note]);
  }
  const next=targetStatus[action];
  if(action==='submit')await db.query("UPDATE staff_loans SET status='pending',submitted_by_user_id=$2,submitted_at=now(),version=version+1,updated_at=now() WHERE id=$1",[id,user.id]);
  else if(action==='approve')await db.query("UPDATE staff_loans SET status='approved',approved_by_user_id=$2,approved_at=now(),version=version+1,updated_at=now() WHERE id=$1",[id,user.id]);
  else if(action==='disburse')await db.query("UPDATE staff_loans SET status='active',updated_at=now() WHERE id=$1",[id]); // ledger already increments version
  else await db.query('UPDATE staff_loans SET status=$2,version=version+1,updated_at=now() WHERE id=$1',[id,next]);
  await db.query('INSERT INTO staff_loan_workflow_events(loan_id,action,from_status,to_status,actor_user_id,note) VALUES($1,$2,$3,$4,$5,$6)',
    [id,action,r.status,next,user.id,body.note]);
  const details={employeeId:Number(r.employee_id),changes:{status:{from:r.status,to:next}},...(body.note?{note:'[recorded]'}:{})};
  if(action==='disburse')Object.assign(details,{disbursedMinor:Number(r.principal_minor),paidOn:body.paidOn,paymentMethod:body.paymentMethod});
  await audit(db,{actorId:user.id,action:'staff_loan.'+action,entityType:'staff_loan',entityId:id,details});
  return readStaffLoan(db,user,id);
}

// Servicing actions are scoped separately from loan creation/approval. Only
// actual, independently recorded receipts affect the principal ledger.
function assertServicing(user,r,permission,body){
  if(!can(user,permission,r)||Number(user.id)===Number(r.borrower_user_id))
    throw new HttpError(403,'This action requires an authorized staff member other than the borrower','forbidden');
  if(!['active','paused'].includes(r.status)||Number(r.version)!==body.version||Number(r.outstanding_minor)<=0)
    throw new HttpError(409,'This loan has changed or is no longer outstanding. Reload and review it.','conflict');
}
export async function repayStaffLoan(db,user,id,body){
  const r=await loadLoan(db,user,id,{lock:true});
  assertServicing(user,r,repay,body);
  const {rows:[funding]}=await db.query("SELECT to_char(transaction_date,'YYYY-MM-DD') AS date FROM staff_loan_transactions WHERE loan_id=$1 AND kind='disbursement'",[id]);
  if(!funding||body.paidOn<funding.date||body.paidOn>companyDate())throw validationError({paidOn:'Choose a date from disbursement through today'});
  if(body.amountMinor>Number(r.outstanding_minor)-Number(r.reserved_minor))throw validationError({amountMinor:'Amount exceeds the outstanding balance available after approved payroll reservations'});
  const reference=body.paymentReference.trim(),receiptHash=createHash('sha256').update(reference.toLowerCase()).digest('hex');
  await db.query(`INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,recorded_by_user_id,payment_method,payment_reference,remarks)
    VALUES($1,'direct_repayment',$2,$3,$4,$5,$6,$7,$8)`,
    [id,body.amountMinor,body.paidOn,'staff-loan-direct:'+id+':'+receiptHash,user.id,body.paymentMethod,reference,body.note]);
  const {rows:[balance]}=await db.query('SELECT outstanding_minor FROM staff_loan_balances WHERE loan_id=$1',[id]);
  const closed=Number(balance.outstanding_minor)===0;
  if(closed)await db.query("UPDATE staff_loans SET status='repaid',version=version+1,updated_at=now() WHERE id=$1",[id]);
  await audit(db,{actorId:user.id,action:'staff_loan.direct_repayment',entityType:'staff_loan',entityId:id,
    details:{employeeId:Number(r.employee_id),repaymentMinor:body.amountMinor,outstandingMinor:Number(balance.outstanding_minor),paidOn:body.paidOn,paymentMethod:body.paymentMethod,...(closed?{changes:{status:{from:r.status,to:'repaid'}}}:{})}});
  return readStaffLoan(db,user,id);
}

export async function prepareLoanAdjustment(db,user,id,action,body,{lock=false}={}){
  const r=await loadLoan(db,user,id,{lock});
  assertServicing(user,r,adjust,body);
  if(Number(r.reserved_minor)>0)throw new HttpError(409,'An approved unpaid payroll reserves part of this loan. Record its payment before adjusting the loan.','conflict');
  if((action==='pause'&&r.status!=='active')||(action==='resume'&&r.status!=='paused'))
    throw new HttpError(409,'Loan status no longer permits this adjustment','conflict');
  let quote=null;
  if(action==='reschedule'){
    if(body.repaymentStartMonth<companyMonth())throw validationError({repaymentStartMonth:'Choose the current or a future month'});
    quote=checkedQuote({...body,principalMinor:Number(r.outstanding_minor)});
  }
  return {r,quote};
}
const termSnapshot=r=>({status:r.status,scheduleVersion:Number(r.schedule_version),repaymentMonths:Number(r.repayment_months),repaymentStartMonth:r.start_month,
  scheduleRepaidMinor:Number(r.schedule_repaid_minor),schedulePrincipalMinor:Number(r.principal_minor)-Number(r.schedule_repaid_minor)});
export async function adjustStaffLoan(db,user,id,action,body){
  const {r,quote}=await prepareLoanAdjustment(db,user,id,action,body,{lock:true});
  const reviewerId=db.reviewerId??null;
  if(reviewerId!=null&&Number(reviewerId)===Number(r.borrower_user_id))throw new HttpError(403,'Borrowers cannot review their own loan adjustments','forbidden');
  const previous=termSnapshot(r);
  if(action==='reschedule'){
    const version=Number(r.schedule_version)+1;
    await db.query(`UPDATE staff_loans SET repayment_months=$2,repayment_start_month=$3,schedule_version=$4,
      schedule_repaid_minor=$5,version=version+1,updated_at=now() WHERE id=$1`,[id,quote.repaymentMonths,quote.repaymentStartMonth,version,r.repaid_minor]);
    await saveSchedule(db,id,version,quote);
  }else await db.query('UPDATE staff_loans SET status=$2,version=version+1,updated_at=now() WHERE id=$1',[id,action==='pause'?'paused':'active']);
  const {rows:[change]}=await db.query(`INSERT INTO staff_loan_adjustments(loan_id,kind,reason,previous_terms,new_terms,recorded_by_user_id,loan_version,approved_by_user_id)
    SELECT id,$2,$3,$4::jsonb,staff_loan_terms(l),$5,version,$6 FROM staff_loans l WHERE id=$1 RETURNING new_terms`,
    [id,action,body.note,JSON.stringify(previous),user.id,reviewerId]);
  await audit(db,{actorId:user.id,action:'staff_loan.'+action,entityType:'staff_loan',entityId:id,
    details:{employeeId:Number(r.employee_id),changes:diffFields(previous,change.new_terms,Object.keys(previous)),note:'[recorded]'}});
  return readStaffLoan(db,user,id);
}
export async function listStaffLoanAdjustments(db,user,id,query){
  await loadLoan(db,user,id);
  const {rows:[r]}=await db.query(`WITH history AS (
    SELECT a.id,a.kind,a.reason,a.previous_terms AS "previousTerms",a.new_terms AS "newTerms",u.full_name AS "recordedBy",
    reviewer.full_name AS "approvedBy",a.recorded_at AS "recordedAt" FROM staff_loan_adjustments a
    JOIN users u ON u.id=a.recorded_by_user_id LEFT JOIN users reviewer ON reviewer.id=a.approved_by_user_id WHERE a.loan_id=$1
  ), selected AS (SELECT * FROM history ORDER BY id DESC LIMIT $2 OFFSET $3)
  SELECT (SELECT count(*)::int FROM history) total,COALESCE((SELECT json_agg(selected ORDER BY id DESC) FROM selected),'[]'::json) items`,
  [id,query.pageSize,pageOffset(query)]);
  return pageResult(r.items.map(i=>({...i,id:Number(i.id)})),query,r.total);
}
