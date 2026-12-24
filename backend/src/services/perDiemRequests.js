import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {validationError} from './dbErrors.js';
import {scopeSql,coversEmployee} from './accessScope.js';
import {hasPermission} from './permissions.js';
import {pageSchema,pageOffset,pageResult,likePattern} from './sql.js';
import {audit,diffFields} from './audit.js';
import {MAX_MINOR} from './money.js';
import {companyDate} from './attendance.js';
import {tripDays,isTripDate,perDiemQuote,perDiemTravelTypes,perDiemStatuses,perDiemPaymentMethods,perDiemPaymentStatuses,perDiemSettlementStatuses,perDiemReconciliationQuote} from '../../../shared/perDiem.mjs';

const read='per_diem.read',manage='per_diem.manage',override='per_diem.rates.override',approve='per_diem.approve',pay='per_diem.pay',settle='per_diem.settle';
const terms={
  rateId:v.int({required:true,min:1}),rateVersion:v.int({required:true,min:1,max:2147483647}),
  purpose:v.string({required:true,max:1000}),departureDate:v.date({required:true}),returnDate:v.date({required:true}),
  eligibleDays:v.int({required:true,min:1,max:3_652_059}),dailyRateMinor:v.int({min:1,max:MAX_MINOR}),
  overrideReason:v.string({max:1000,default:''}),remarks:v.string({max:1000,default:''}),
};
const version=v.int({required:true,min:1,max:2147483647});
export const perDiemCreate={employeeId:v.int({required:true,min:1}),...terms};
export const perDiemUpdate={version,...terms};
export const perDiemCancel={version,reason:v.string({required:true,max:1000})};
export const perDiemReview={version,note:v.string({default:'',max:1000})};
export const perDiemReject={version,note:v.string({required:true,max:1000})};
export const perDiemAdvance={...perDiemReview,amountMinor:v.int({required:true,min:1,max:MAX_MINOR}),
  paidOn:v.date({required:true}),paymentMethod:v.enum({required:true,values:perDiemPaymentMethods}),
  paymentReference:v.string({required:true,max:200}),confirmed:v.boolean({required:true})};
export const perDiemReconcile={version,actualDepartureDate:v.date({nullable:true}),actualReturnDate:v.date({nullable:true}),
  actualEligibleDays:v.int({required:true,min:0,max:3_652_059}),reason:v.string({required:true,max:1000}),
  evidenceReference:v.string({required:true,max:200})};
export const perDiemSettle={...perDiemReview,amountMinor:v.int({required:true,min:0,max:MAX_MINOR}),
  direction:v.enum({required:true,values:['additional_payment','refund','no_transfer']}),
  settlementDate:v.date({nullable:true}),paymentMethod:v.enum({values:perDiemPaymentMethods,nullable:true}),
  paymentReference:v.string({max:200,nullable:true}),confirmed:v.boolean({required:true})};
export const perDiemListQuery={...pageSchema,search:v.string({max:160}),travelType:v.enum({values:perDiemTravelTypes}),status:v.enum({values:perDiemStatuses}),paymentStatus:v.enum({values:perDiemPaymentStatuses,perDiemSettlementStatuses,perDiemReconciliationQuote})};
export const perDiemEmployeeQuery={...pageSchema,search:v.string({required:true,max:120})};
const notFound=()=>new HttpError(404,'Per diem request or employee not found in your access scope','not_found');
const checkPermission=(user,p)=>{if(!hasPermission(user,p))throw new HttpError(403,'This per diem activity is not allowed','forbidden');};
const allowedManage=(user,r)=>[read,manage,'employees.read'].every(p=>coversEmployee(user,p,r.employee_id,r.department_id));
const active=r=>r.employee_status==='active'&&r.account_active;
const editable=(user,r)=>r.status==='draft'&&active(r)&&allowedManage(user,r);
const canOverride=(user,r)=>allowedManage(user,r)&&coversEmployee(user,override,r.employee_id,r.department_id);
const can=(user,p,r)=>coversEmployee(user,p,r.employee_id,r.department_id);
const independent=(user,...ids)=>!ids.some(id=>id!=null&&Number(id)===Number(user.id));
const reviewer=(user,r)=>can(user,approve,r)&&independent(user,r.created_by_user_id,r.submitted_by_user_id,r.beneficiary_user_id);
const canPay=(user,r)=>r.status==='approved'&&!r.advance_id&&!r.reconciliation_id&&can(user,pay,r)&&independent(user,r.approved_by_user_id,r.beneficiary_user_id);
const canCancel=(user,r)=>['draft','pending'].includes(r.status)&&allowedManage(user,r);
const canReconcile=(user,r)=>r.status==='approved'&&r.reconciliation_status!=='settled'&&can(user,settle,r)&&independent(user,r.beneficiary_user_id);
const canSettle=(user,r)=>r.reconciliation_status==='pending'&&can(user,settle,r)&&
  independent(user,r.beneficiary_user_id,r.prepared_by_user_id,r.last_prepared_by_user_id,...(r.prior_preparers??[]));
const columns=`r.*,e.employee_code,u.full_name employee_name,e.department_id,d.name department_name,
  p.name position_name,e.job_title,e.status employee_status,u.is_active account_active,u.id beneficiary_user_id,
  a.id advance_id,COALESCE(a.amount_minor,0) advance_minor,to_char(a.paid_on,'YYYY-MM-DD') advance_paid_on,
  CASE WHEN a.id IS NOT NULL THEN 'recorded' WHEN s.id IS NOT NULL THEN 'not_required' WHEN r.status='approved' THEN 'awaiting' ELSE 'not_applicable' END payment_status,
  s.id reconciliation_id,s.status reconciliation_status,s.actual_eligible_days,s.actual_total_minor,s.balance_minor,
  to_char(s.actual_departure_date,'YYYY-MM-DD') actual_departure_on,to_char(s.actual_return_date,'YYYY-MM-DD') actual_return_on,to_char(s.settlement_date,'YYYY-MM-DD') settled_on,
  s.confirmed_at settlement_confirmed_at,s.prepared_by_user_id,s.last_prepared_by_user_id,
  CASE WHEN s.id IS NOT NULL THEN ARRAY(SELECT DISTINCT al.actor_user_id FROM audit_logs al
    WHERE al.entity_type='per_diem_request' AND al.entity_id=r.id::text AND al.action='per_diem_request.reconcile' AND al.actor_user_id IS NOT NULL)
    ELSE '{}'::bigint[] END prior_preparers,
  CASE WHEN s.id IS NOT NULL THEN s.status WHEN r.status='approved' THEN 'unreconciled' ELSE 'not_applicable' END settlement_status,
  to_char(r.departure_date,'YYYY-MM-DD') departure_on,to_char(r.return_date,'YYYY-MM-DD') return_on`;
const from=`FROM per_diem_requests r JOIN employees e ON e.id=r.employee_id JOIN users u ON u.id=e.user_id
  LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id
  LEFT JOIN per_diem_advances a ON a.request_id=r.id
  LEFT JOIN per_diem_reconciliations s ON s.request_id=r.id`;
const requestCode=id=>'PD-'+String(id).padStart(6,'0');
function item(user,r,detail=false){
  return {id:Number(r.id),requestCode:requestCode(r.id),employeeId:Number(r.employee_id),employeeCode:r.employee_code,employeeName:r.employee_name,
    departmentName:r.department_name,positionName:r.position_name,jobTitle:r.job_title,travelType:r.travel_type,destination:r.destination,
    rateId:Number(r.rate_id),rateVersion:Number(r.rate_version),configuredRateMinor:Number(r.configured_rate_minor),
    dailyRateMinor:Number(r.daily_rate_minor),currencyCode:r.currency_code,departureDate:r.departure_on,returnDate:r.return_on,
    eligibleDays:Number(r.eligible_days),totalMinor:Number(r.total_minor),status:r.status,version:Number(r.version),
    advanceMinor:Number(r.advance_minor),advancePaidOn:r.advance_paid_on,paymentStatus:r.payment_status,
    settlementStatus:r.settlement_status,actualEligibleDays:r.actual_eligible_days==null?null:Number(r.actual_eligible_days),
    actualTotalMinor:r.actual_total_minor==null?null:Number(r.actual_total_minor),balanceMinor:r.balance_minor==null?null:Number(r.balance_minor),
    actualReturnDate:r.actual_return_on,settlementDate:r.settled_on??(r.settlement_confirmed_at?companyDate(new Date(r.settlement_confirmed_at)):null),
    canReconcile:canReconcile(user,r),canSettle:canSettle(user,r),
    canEdit:editable(user,r),canCancel:canCancel(user,r),canOverride:canOverride(user,r),canSubmit:editable(user,r),
    canApprove:r.status==='pending'&&reviewer(user,r)&&active(r),canReject:r.status==='pending'&&reviewer(user,r),canPay:canPay(user,r),
    ...(detail?{purpose:r.purpose,remarks:r.remarks,overrideReason:r.override_reason,createdAt:r.created_at}:{}),
  };
}
export async function listPerDiemRequests(db,user,q){
  checkPermission(user,read);
  const args=[likePattern(q.search??''),q.travelType??null,q.status??null,q.paymentStatus??null,q.settlementStatus??null],scope=scopeSql(user,read,'e',args);
  const {rows:[result]}=await db.query(`WITH eligible AS (
    SELECT ${columns} ${from} WHERE ${scope}
    AND ($2::text IS NULL OR r.travel_type=$2) AND ($3::text IS NULL OR r.status=$3)
    AND ($4::text IS NULL OR ($4='recorded' AND a.id IS NOT NULL) OR ($4='awaiting' AND r.status='approved' AND a.id IS NULL AND s.id IS NULL)
      OR ($4='not_required' AND a.id IS NULL AND s.id IS NOT NULL)
      OR ($4='not_applicable' AND r.status<>'approved' AND a.id IS NULL))
    AND ($5::text IS NULL OR ($5='unreconciled' AND r.status='approved' AND s.id IS NULL) OR s.status=$5)
    AND (e.employee_code ILIKE $1 ESCAPE '\\' OR u.full_name ILIKE $1 ESCAPE '\\' OR r.destination ILIKE $1 ESCAPE '\\'
      OR ('PD-'||lpad(r.id::text,greatest(6,length(r.id::text)),'0')) ILIKE $1 ESCAPE '\\')
  ), selected AS (SELECT * FROM eligible ORDER BY id DESC LIMIT $${args.length+1} OFFSET $${args.length+2})
  SELECT (SELECT count(*)::int FROM eligible) total,
    (SELECT count(*)::int FROM eligible WHERE status='draft') drafts,
    (SELECT count(*)::int FROM eligible WHERE status='pending') pending,
    (SELECT COALESCE(sum(total_minor) FILTER (WHERE status IN ('draft','pending','approved')),0)::text FROM eligible) requested,
    (SELECT count(*)::int FROM eligible WHERE payment_status='awaiting') awaiting,
    (SELECT COALESCE(sum(advance_minor),0)::text FROM eligible) advanced,
    (SELECT count(*)::int FROM eligible WHERE settlement_status='unreconciled') unreconciled,
    (SELECT count(*)::int FROM eligible WHERE settlement_status='pending') pending_settlement,
    (SELECT count(*)::int FROM eligible WHERE settlement_status='settled') settled,
    (SELECT COALESCE(sum(balance_minor) FILTER (WHERE settlement_status='pending' AND balance_minor>0),0)::text FROM eligible) additional_due,
    (SELECT COALESCE(sum(-balance_minor) FILTER (WHERE settlement_status='pending' AND balance_minor<0),0)::text FROM eligible) refund_due,
    (SELECT COALESCE(sum(actual_total_minor) FILTER (WHERE settlement_status='settled'),0)::text FROM eligible) settled_total,
    COALESCE((SELECT json_agg(selected ORDER BY id DESC) FROM selected),'[]'::json) items`,
    [...args,q.pageSize,pageOffset(q)]);
  return {...pageResult(result.items.map(r=>item(user,r)),q,result.total),summary:{total:result.total,drafts:result.drafts,pending:result.pending,requestedMinor:result.requested,awaitingPayment:result.awaiting,advancedMinor:result.advanced,
    unreconciled:result.unreconciled,pendingSettlement:result.pending_settlement,settled:result.settled,additionalDueMinor:result.additional_due,
    refundDueMinor:result.refund_due,settledTotalMinor:result.settled_total}};
}
export async function listPerDiemEmployees(db,user,q){
  for(const p of [read,manage,'employees.read'])checkPermission(user,p);
  const args=[likePattern(q.search)],scopes=[read,manage,'employees.read'].map(p=>scopeSql(user,p,'e',args));
  const {rows:[r]}=await db.query(`WITH eligible AS (
    SELECT e.id,e.department_id,e.employee_code,u.full_name employee_name,d.name department_name,p.name position_name,e.job_title
    FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id
    WHERE e.status='active' AND u.is_active AND ${scopes.join(' AND ')}
    AND (e.employee_code ILIKE $1 ESCAPE '\\' OR u.full_name ILIKE $1 ESCAPE '\\')
  ), selected AS (SELECT * FROM eligible ORDER BY lower(employee_name),id LIMIT $${args.length+1} OFFSET $${args.length+2})
  SELECT (SELECT count(*)::int FROM eligible) total,
    COALESCE((SELECT json_agg(selected ORDER BY lower(employee_name),id) FROM selected),'[]'::json) items`,[...args,q.pageSize,pageOffset(q)]);
  return pageResult(r.items.map(e=>({id:Number(e.id),employeeCode:e.employee_code,employeeName:e.employee_name,departmentName:e.department_name,
    positionName:e.position_name,jobTitle:e.job_title,canOverride:canOverride(user,{...e,employee_id:e.id})})),q,r.total);
}
async function loadRequest(db,user,id,{lock=false}={}){
  checkPermission(user,read);
  const args=[id],scope=scopeSql(user,read,'e',args);
  // Acquire the request lock before reading the derived advance state: a concurrent
  // payment that commits during the lock wait must be visible to the next read.
  if(lock){
    const {rows}=await db.query(`SELECT r.id FROM per_diem_requests r JOIN employees e ON e.id=r.employee_id
      JOIN users u ON u.id=e.user_id WHERE r.id=$1 AND ${scope} FOR UPDATE OF r FOR SHARE OF e,u`,args);
    if(!rows.length)throw notFound();
  }
  const {rows:[r]}=await db.query(`SELECT ${columns} ${from} WHERE r.id=$1 AND ${scope}`,args);
  if(!r)throw notFound();
  return r;
}
export async function readPerDiemRequest(db,user,id){
  const r=await loadRequest(db,user,id);
  const {rows:history}=await db.query(`SELECT l.id,l.action,l.occurred_at AS "occurredAt",u.full_name AS "actorName",l.reason AS note
    FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_user_id WHERE l.entity_type='per_diem_request' AND l.entity_id=$1
    AND l.action IN ('per_diem_request.submit','per_diem_request.approve','per_diem_request.reject','per_diem_request.cancel','per_diem_request.pay','per_diem_request.reconcile','per_diem_request.settle')
    ORDER BY l.occurred_at,l.id`,[String(id)]);
  const {rows:[payment]}=await db.query(`SELECT a.amount_minor AS "amountMinor",to_char(a.paid_on,'YYYY-MM-DD') AS "paidOn",
    a.payment_method AS "paymentMethod",a.payment_reference AS "paymentReference",a.note,u.full_name AS "recordedBy",
    a.recorded_at AS "recordedAt" FROM per_diem_advances a JOIN users u ON u.id=a.recorded_by_user_id WHERE a.request_id=$1`,[id]);
  const {rows:[reconciliation]}=await db.query(`SELECT s.status,to_char(s.actual_departure_date,'YYYY-MM-DD') AS "actualDepartureDate",
    to_char(s.actual_return_date,'YYYY-MM-DD') AS "actualReturnDate",s.actual_eligible_days AS "actualEligibleDays",
    s.daily_rate_minor AS "dailyRateMinor",s.advance_minor AS "advanceMinor",s.actual_total_minor AS "actualTotalMinor",s.balance_minor AS "balanceMinor",
    s.reason,s.evidence_reference AS "evidenceReference",p.full_name AS "preparedBy",lp.full_name AS "lastPreparedBy",s.updated_at AS "updatedAt",
    c.full_name AS "confirmedBy",s.confirmed_at AS "confirmedAt",to_char(s.settlement_date,'YYYY-MM-DD') AS "settlementDate",
    s.payment_method AS "paymentMethod",s.payment_reference AS "paymentReference",s.confirmation_note AS "confirmationNote"
    FROM per_diem_reconciliations s JOIN users p ON p.id=s.prepared_by_user_id
    JOIN users lp ON lp.id=s.last_prepared_by_user_id LEFT JOIN users c ON c.id=s.confirmed_by_user_id WHERE s.request_id=$1`,[id]);
  const approvalDate=r.approved_at?companyDate(new Date(r.approved_at)):null;
  const settlementEarliest=[approvalDate,r.actual_return_on,r.advance_paid_on].filter(Boolean).sort().at(-1)??null;
  return {...item(user,r,true),settlementEarliest,companyToday:companyDate(),approvalDate,
    history:history.map(e=>({...e,id:Number(e.id),action:e.action.split('.').at(-1)})),
    advance:payment?{...payment,amountMinor:Number(payment.amountMinor)}:null,
    reconciliation:reconciliation?{...reconciliation,...Object.fromEntries(['actualEligibleDays','dailyRateMinor','advanceMinor','actualTotalMinor','balanceMinor'].map(k=>[k,Number(reconciliation[k])]))}:null};
}
async function employeeForDraft(db,user,id){
  const {rows:[e]}=await db.query(`SELECT e.id employee_id,e.department_id,e.status employee_status,u.is_active account_active
    FROM employees e JOIN users u ON u.id=e.user_id WHERE e.id=$1 FOR SHARE OF e,u`,[id]);
  if(!e||!allowedManage(user,e))throw notFound();
  if(!active(e))throw validationError({employeeId:'Choose an active employee'});
  return e;
}
async function rateForDraft(db,body,old){
  // Edit a saved draft without silently adopting a catalog change. Selecting a
  // new version explicitly refreshes the snapshot and requires an active rate.
  if(old&&Number(old.rate_id)===body.rateId&&Number(old.rate_version)===body.rateVersion)return {
    rateId:body.rateId,rateVersion:body.rateVersion,travelType:old.travel_type,destination:old.destination,configuredRateMinor:Number(old.configured_rate_minor)
  };
  const {rows:[r]}=await db.query('SELECT * FROM per_diem_rates WHERE id=$1 FOR SHARE',[body.rateId]);
  if(!r||!r.active||Number(r.version)!==body.rateVersion)throw new HttpError(409,'Selected rate changed or is no longer active. Select a current rate.','conflict',{fields:{rateId:'Select a current active rate'}});
  return {rateId:Number(r.id),rateVersion:Number(r.version),travelType:r.travel_type,destination:r.destination,configuredRateMinor:Number(r.daily_rate_minor)};
}
async function validatedTerms(db,user,employee,body,old){
  const rate=await rateForDraft(db,body,old),days=tripDays(body.departureDate,body.returnDate);
  if(days===null)throw validationError({returnDate:'Return date must be on or after a valid departure date'});
  if(body.eligibleDays>days)throw validationError({eligibleDays:'Eligible days cannot exceed the trip duration'});
  const dailyRateMinor=body.dailyRateMinor??rate.configuredRateMinor,changed=dailyRateMinor!==rate.configuredRateMinor;
  if(changed&&!canOverride(user,employee))throw new HttpError(403,'Rate override is outside your access scope','forbidden');
  if(changed&&!body.overrideReason)throw validationError({overrideReason:'Enter a reason for overriding the configured rate'});
  if(!changed&&body.overrideReason)throw validationError({overrideReason:'A reason is only required for a changed rate'});
  try{perDiemQuote({...body,dailyRateMinor});}catch(err){throw validationError({dailyRateMinor:err.message});}
  return {...rate,dailyRateMinor,overrideReason:changed?body.overrideReason:null,purpose:body.purpose,departureDate:body.departureDate,returnDate:body.returnDate,eligibleDays:body.eligibleDays,remarks:body.remarks};
}
const termsArgs=t=>[t.rateId,t.rateVersion,t.travelType,t.destination,t.purpose,t.departureDate,t.returnDate,t.eligibleDays,t.configuredRateMinor,t.dailyRateMinor,t.overrideReason,t.remarks];
const auditFields=['rateId','rateVersion','travelType','destination','departureDate','returnDate','eligibleDays','configuredRateMinor','dailyRateMinor','totalMinor','status'];
export async function createPerDiemRequest(db,user,b){
  checkPermission(user,manage);
  const employee=await employeeForDraft(db,user,b.employeeId),t=await validatedTerms(db,user,employee,b);
  const {rows:[r]}=await db.query(`INSERT INTO per_diem_requests(employee_id,rate_id,rate_version,travel_type,destination,purpose,departure_date,return_date,eligible_days,configured_rate_minor,daily_rate_minor,override_reason,remarks,created_by_user_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,[b.employeeId,...termsArgs(t),user.id]);
  const result=await readPerDiemRequest(db,user,r.id);
  await audit(db,{actorId:user.id,action:'per_diem_request.create',entityType:'per_diem_request',entityId:r.id,details:Object.fromEntries(auditFields.map(k=>[k,result[k]]))});
  return result;
}
function assertDraft(user,r,version){
  if(!allowedManage(user,r))throw notFound();
  if(r.status!=='draft'||Number(r.version)!==version)throw new HttpError(409,'Per diem draft changed. Reload and review.','conflict');
}
export async function updatePerDiemRequest(db,user,id,b){
  checkPermission(user,manage);
  const r=await loadRequest(db,user,id,{lock:true});assertDraft(user,r,b.version);
  if(!active(r))throw validationError({employeeId:'Employee is no longer active'});
  const before=item(user,r,true),t=await validatedTerms(db,user,r,b,r);
  await db.query(`UPDATE per_diem_requests SET rate_id=$2,rate_version=$3,travel_type=$4,destination=$5,purpose=$6,departure_date=$7,return_date=$8,
    eligible_days=$9,configured_rate_minor=$10,daily_rate_minor=$11,override_reason=$12,remarks=$13,version=version+1,updated_at=now() WHERE id=$1`,[id,...termsArgs(t)]);
  const result=await readPerDiemRequest(db,user,id);
  await audit(db,{actorId:user.id,action:'per_diem_request.update',entityType:'per_diem_request',entityId:id,details:{changes:diffFields(before,result,auditFields),version:result.version}});
  return result;
}
export async function transitionPerDiemRequest(db,user,id,action,b){
  const permission=action==='submit'||action==='cancel'?manage:action==='pay'?pay:approve;
  checkPermission(user,permission);
  const r=await loadRequest(db,user,id,{lock:true});
  if(!can(user,permission,r)||([manage].includes(permission)&&!allowedManage(user,r)))throw notFound();
  if(Number(r.version)!==b.version)throw new HttpError(409,'Per diem request changed. Reload and review.','conflict');
  if(action==='submit'&&r.status!=='draft'||['approve','reject'].includes(action)&&r.status!=='pending'||
    action==='cancel'&&!['draft','pending'].includes(r.status)||action==='pay'&&(r.status!=='approved'||r.advance_id||r.reconciliation_id)){
    throw new HttpError(409,'This action is no longer available for the request','conflict');
  }
  if(['approve','reject'].includes(action)&&!reviewer(user,r))throw new HttpError(403,'Review must be independent of the creator, submitter and employee','forbidden');
  if(['submit','approve'].includes(action)&&!active(r))throw validationError({employeeId:'Employee is no longer active'});
  let target=r.status;
  if(action==='submit'){
    // An override already saved by an authorized manager is reviewed as part
    // of the immutable snapshot; the reviewer cannot change the rate.
    target='pending';
    await db.query("UPDATE per_diem_requests SET status='pending',submitted_by_user_id=$2,submitted_at=now(),version=version+1,updated_at=now() WHERE id=$1",[id,user.id]);
  } else if(action==='approve'){
    target='approved';
    await db.query("UPDATE per_diem_requests SET status='approved',approved_by_user_id=$2,approved_at=now(),version=version+1,updated_at=now() WHERE id=$1",[id,user.id]);
  } else if(action==='reject'){
    target='rejected';
    await db.query("UPDATE per_diem_requests SET status='rejected',rejected_by_user_id=$2,rejected_at=now(),rejection_reason=$3,version=version+1,updated_at=now() WHERE id=$1",[id,user.id,b.note]);
  } else if(action==='cancel'){
    target='cancelled';
    await db.query("UPDATE per_diem_requests SET status='cancelled',version=version+1,updated_at=now() WHERE id=$1",[id]);
  } else if(action==='pay'){
    if(!canPay(user,r))throw new HttpError(403,'Payment recorder must be independent of the approver and employee','forbidden');
    if(!b.confirmed)throw validationError({confirmed:'Confirm that the advance has actually been paid'});
    if(!isTripDate(b.paidOn)||b.paidOn<companyDate(new Date(r.approved_at))||b.paidOn>companyDate())throw validationError({paidOn:'Payment date must be between approval and today'});
    if(b.amountMinor>Number(r.total_minor))throw validationError({amountMinor:'Advance cannot exceed the approved per diem total'});
    await db.query(`INSERT INTO per_diem_advances(request_id,amount_minor,paid_on,payment_method,payment_reference,note,recorded_by_user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,b.amountMinor,b.paidOn,b.paymentMethod,b.paymentReference,b.note,user.id]);
  } else throw new Error('Unknown per diem workflow action');
  const details=action==='pay'?{advanceMinor:b.amountMinor,paidOn:b.paidOn,paymentMethod:b.paymentMethod}:{
    changes:{status:{from:r.status,to:target}}};
  await audit(db,{actorId:user.id,action:'per_diem_request.'+action,entityType:'per_diem_request',entityId:id,
    reason:action==='cancel'?b.reason:b.note||null,details});
  return readPerDiemRequest(db,user,id);
}
export const cancelPerDiemRequest=(db,user,id,b)=>transitionPerDiemRequest(db,user,id,'cancel',b);

// Save or revise actual travel facts, then confirm the exact final balance in
// a separate action by an independent authorized user. Neither action alters
// the approved request or advance, nor creates payroll or payroll-settlement rows.
export async function reconcilePerDiemRequest(db,user,id,b){
  checkPermission(user,settle);
  const r=await loadRequest(db,user,id,{lock:true});
  if(!can(user,settle,r))throw notFound();
  if(Number(r.version)!==b.version||r.status!=='approved'||r.reconciliation_status==='settled')
    throw new HttpError(409,'Per diem reconciliation changed or is unavailable. Reload and review.','conflict');
  if(!canReconcile(user,r))throw new HttpError(403,'Employees cannot reconcile their own per diem','forbidden');
  if((b.actualDepartureDate||b.actualReturnDate)&&(!isTripDate(b.actualDepartureDate)||!isTripDate(b.actualReturnDate)||b.actualReturnDate<b.actualDepartureDate))
    throw validationError({actualReturnDate:'Select both valid actual travel dates in order'});
  if(b.actualReturnDate&&b.actualReturnDate>companyDate())throw validationError({actualReturnDate:'Actual travel must have ended by today'});
  let quote;
  try{quote=perDiemReconciliationQuote({...b,dailyRateMinor:Number(r.daily_rate_minor),advanceMinor:Number(r.advance_minor)});}
  catch(err){throw validationError({actualEligibleDays:err.message});}
  const values=[id,b.actualDepartureDate??null,b.actualReturnDate??null,b.actualEligibleDays,b.reason,b.evidenceReference,user.id];
  if(r.reconciliation_id){
    await db.query(`UPDATE per_diem_reconciliations SET actual_departure_date=$2,actual_return_date=$3,actual_eligible_days=$4,
      reason=$5,evidence_reference=$6,last_prepared_by_user_id=$7,updated_at=now() WHERE request_id=$1`,values);
  }else{
    await db.query(`INSERT INTO per_diem_reconciliations(request_id,actual_departure_date,actual_return_date,actual_eligible_days,reason,evidence_reference,
      prepared_by_user_id,last_prepared_by_user_id,daily_rate_minor,advance_minor,currency_code) VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10)`,
      [...values,r.daily_rate_minor,r.advance_minor,r.currency_code]);
  }
  const before={actualDepartureDate:r.actual_departure_on,
    actualReturnDate:r.actual_return_on,actualEligibleDays:r.actual_eligible_days==null?null:Number(r.actual_eligible_days),
    actualTotalMinor:r.actual_total_minor==null?null:Number(r.actual_total_minor),balanceMinor:r.balance_minor==null?null:Number(r.balance_minor),settlementStatus:r.settlement_status};
  const after={actualDepartureDate:b.actualDepartureDate??null,actualReturnDate:b.actualReturnDate??null,actualEligibleDays:b.actualEligibleDays,
    actualTotalMinor:quote.actualTotalMinor,balanceMinor:quote.balanceMinor,settlementStatus:'pending'};
  await audit(db,{actorId:user.id,action:'per_diem_request.reconcile',entityType:'per_diem_request',entityId:id,reason:b.reason,
    details:{...after,advanceMinor:Number(r.advance_minor),changes:diffFields(before,after,Object.keys(after))}});
  return readPerDiemRequest(db,user,id);
}
export async function settlePerDiemRequest(db,user,id,b){
  checkPermission(user,settle);
  const r=await loadRequest(db,user,id,{lock:true});
  if(!can(user,settle,r))throw notFound();
  if(Number(r.version)!==b.version||r.reconciliation_status!=='pending')throw new HttpError(409,'Settlement changed or is unavailable. Reload and review.','conflict');
  if(!canSettle(user,r))throw new HttpError(403,'Settlement must be independently confirmed by someone who did not prepare it and is not the beneficiary','forbidden');
  const balance=Number(r.balance_minor),direction=balance>0?'additional_payment':balance<0?'refund':'no_transfer';
  if(b.direction!==direction||b.amountMinor!==Math.abs(balance))throw new HttpError(409,'The exact settlement balance changed. Reload and review.','conflict');
  if(!b.confirmed)throw validationError({confirmed:'Confirm the actual settlement or that no transfer is needed'});
  if(balance!==0){
    const earliest=[companyDate(new Date(r.approved_at)),r.actual_return_on,r.advance_paid_on].filter(Boolean).sort().at(-1);
    if(!isTripDate(b.settlementDate)||b.settlementDate<earliest||b.settlementDate>companyDate())
      throw validationError({settlementDate:'Choose a date from approval, actual return and advance payment through today'});
    if(!b.paymentMethod||!b.paymentReference)throw validationError({paymentReference:'Record the method and actual transfer or refund reference'});
  }else if(b.settlementDate||b.paymentMethod||b.paymentReference)throw validationError({paymentReference:'No transfer details are allowed for a zero balance'});
  await db.query(`UPDATE per_diem_reconciliations SET status='settled',confirmed_by_user_id=$2,confirmed_at=now(),
    settlement_date=$3,payment_method=$4,payment_reference=$5,confirmation_note=$6 WHERE request_id=$1`,
    [id,user.id,b.settlementDate??null,b.paymentMethod??null,b.paymentReference??null,b.note]);
  await audit(db,{actorId:user.id,action:'per_diem_request.settle',entityType:'per_diem_request',entityId:id,reason:b.note||null,
    details:{actualTotalMinor:Number(r.actual_total_minor),advanceMinor:Number(r.advance_minor),balanceMinor:balance,settlementDirection:direction,
      settlementDate:b.settlementDate??null,paymentMethod:b.paymentMethod??null,changes:{settlementStatus:{from:'pending',to:'settled'}}}});
  return readPerDiemRequest(db,user,id);
}
