import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {validationError} from './dbErrors.js';
import {scopeSql,coversEmployee} from './accessScope.js';
import {hasPermission} from './permissions.js';
import {pageSchema,pageOffset,pageResult,likePattern} from './sql.js';
import {audit,diffFields} from './audit.js';
import {MAX_MINOR} from './money.js';
import {tripDays,perDiemQuote,perDiemTravelTypes,perDiemStatuses} from '../../../shared/perDiem.mjs';

const read='per_diem.read',manage='per_diem.manage',override='per_diem.rates.override';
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
export const perDiemListQuery={...pageSchema,search:v.string({max:160}),travelType:v.enum({values:perDiemTravelTypes}),status:v.enum({values:perDiemStatuses})};
export const perDiemEmployeeQuery={...pageSchema,search:v.string({required:true,max:120})};
const notFound=()=>new HttpError(404,'Per diem request or employee not found in your access scope','not_found');
const checkPermission=(user,p)=>{if(!hasPermission(user,p))throw new HttpError(403,'This per diem activity is not allowed','forbidden');};
const allowedManage=(user,r)=>[read,manage,'employees.read'].every(p=>coversEmployee(user,p,r.employee_id,r.department_id));
const active=r=>r.employee_status==='active'&&r.account_active;
const editable=(user,r)=>r.status==='draft'&&active(r)&&allowedManage(user,r);
const canOverride=(user,r)=>allowedManage(user,r)&&coversEmployee(user,override,r.employee_id,r.department_id);
const columns=`r.*,e.employee_code,u.full_name employee_name,e.department_id,d.name department_name,
  p.name position_name,e.job_title,e.status employee_status,u.is_active account_active,
  to_char(r.departure_date,'YYYY-MM-DD') departure_on,to_char(r.return_date,'YYYY-MM-DD') return_on`;
const from=`FROM per_diem_requests r JOIN employees e ON e.id=r.employee_id JOIN users u ON u.id=e.user_id
  LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id`;
const requestCode=id=>'PD-'+String(id).padStart(6,'0');
function item(user,r,detail=false){
  return {id:Number(r.id),requestCode:requestCode(r.id),employeeId:Number(r.employee_id),employeeCode:r.employee_code,employeeName:r.employee_name,
    departmentName:r.department_name,positionName:r.position_name,jobTitle:r.job_title,travelType:r.travel_type,destination:r.destination,
    rateId:Number(r.rate_id),rateVersion:Number(r.rate_version),configuredRateMinor:Number(r.configured_rate_minor),
    dailyRateMinor:Number(r.daily_rate_minor),currencyCode:r.currency_code,departureDate:r.departure_on,returnDate:r.return_on,
    eligibleDays:Number(r.eligible_days),totalMinor:Number(r.total_minor),status:r.status,version:Number(r.version),
    canEdit:editable(user,r),canCancel:r.status==='draft'&&allowedManage(user,r),canOverride:canOverride(user,r),
    ...(detail?{purpose:r.purpose,remarks:r.remarks,overrideReason:r.override_reason,createdAt:r.created_at}:{}),
  };
}
export async function listPerDiemRequests(db,user,q){
  checkPermission(user,read);
  const args=[likePattern(q.search??''),q.travelType??null,q.status??null],scope=scopeSql(user,read,'e',args);
  const {rows:[result]}=await db.query(`WITH eligible AS (
    SELECT ${columns} ${from} WHERE ${scope}
    AND ($2::text IS NULL OR r.travel_type=$2) AND ($3::text IS NULL OR r.status=$3)
    AND (e.employee_code ILIKE $1 ESCAPE '\\' OR u.full_name ILIKE $1 ESCAPE '\\' OR r.destination ILIKE $1 ESCAPE '\\'
      OR ('PD-'||lpad(r.id::text,greatest(6,length(r.id::text)),'0')) ILIKE $1 ESCAPE '\\')
  ), selected AS (SELECT * FROM eligible ORDER BY id DESC LIMIT $${args.length+1} OFFSET $${args.length+2})
  SELECT (SELECT count(*)::int FROM eligible) total,
    (SELECT count(*)::int FROM eligible WHERE status='draft') drafts,
    (SELECT count(*)::int FROM eligible WHERE status='pending') pending,
    (SELECT COALESCE(sum(total_minor) FILTER (WHERE status IN ('draft','pending','approved')),0)::text FROM eligible) requested,
    COALESCE((SELECT json_agg(selected ORDER BY id DESC) FROM selected),'[]'::json) items`,
    [...args,q.pageSize,pageOffset(q)]);
  return {...pageResult(result.items.map(r=>item(user,r)),q,result.total),summary:{total:result.total,drafts:result.drafts,pending:result.pending,requestedMinor:result.requested}};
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
  const {rows:[r]}=await db.query(`SELECT ${columns} ${from} WHERE r.id=$1 AND ${scope}${lock?' FOR UPDATE OF r FOR SHARE OF e,u':''}`,args);
  if(!r)throw notFound();
  return r;
}
export async function readPerDiemRequest(db,user,id){return item(user,await loadRequest(db,user,id),true);}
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
export async function cancelPerDiemRequest(db,user,id,b){
  checkPermission(user,manage);
  const r=await loadRequest(db,user,id,{lock:true});assertDraft(user,r,b.version);
  await db.query("UPDATE per_diem_requests SET status='cancelled',version=version+1,updated_at=now() WHERE id=$1",[id]);
  await audit(db,{actorId:user.id,action:'per_diem_request.cancel',entityType:'per_diem_request',entityId:id,reason:b.reason,details:{changes:{status:{from:'draft',to:'cancelled'}}}});
  return readPerDiemRequest(db,user,id);
}
