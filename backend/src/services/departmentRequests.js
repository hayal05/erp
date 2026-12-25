import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission,ROLE_PERMISSIONS} from './permissions.js';
import {audit,diffFields} from './audit.js';
import {likePattern,pageSchema,pageOffset,pageResult} from './sql.js';
import {validationError} from './dbErrors.js';
import {companyDate} from './attendance.js';

export const REQUESTS_PERMISSIONS=['requests.inbox.read','requests.inbox.manage','requests.types.manage'];
// Do not use the regular employee-based scope helper: a request's recipient
// department is the security boundary. Selecting employees never confers inbox
// access to their department, even when a mixed custom role has other powers.
export function requestDepartmentScope(user,permission){
  if(!REQUESTS_PERMISSIONS.includes(permission)||!hasPermission(user,permission))return [];
  if((user.accessRoles??[]).some(role=>ROLE_PERMISSIONS[role]?.includes(permission)))return null;
  const grants=(user.customGrants??[]).filter(g=>g.permissions?.includes(permission));
  if(grants.some(g=>g.scopeType==='all'))return null;
  return [...new Set(grants.filter(g=>g.scopeType==='departments').flatMap(g=>g.departmentIds??[]).map(Number))];
}
export function coversRequestDepartment(user,permission,departmentId){
  const scope=requestDepartmentScope(user,permission);
  return scope===null||scope.includes(Number(departmentId));
}
export function requestVisibilitySql(user,args,alias='r',view='mine'){
  if(view==='mine'){args.push(user.id);return `${alias}.requester_user_id=$${args.length}`;}
  if(view!=='inbox')throw new HttpError(400,'Choose My requests or Incoming requests','validation');
  const scope=requestDepartmentScope(user,'requests.inbox.read');
  if(scope===null)return 'TRUE';
  args.push(scope);return `${alias}.department_id=ANY($${args.length}::bigint[])`;
}
const missing=()=>new HttpError(404,'Request type not found in your access scope','not_found');
const stale=()=>new HttpError(409,'Request type changed. Reload before saving.','conflict');
function assertManage(user,departmentId){
  if(!coversRequestDepartment(user,'requests.types.manage',departmentId))
    throw new HttpError(403,'Request type management is not permitted for this department','forbidden');
}
const nameRule=v.string({min:1,max:120});
export const requestDepartmentQuery={...pageSchema,search:v.string({max:160}),manageTypesOnly:v.boolean({default:false})};
export const requestTypeQuery={...pageSchema,departmentId:v.int({required:true,min:1}),search:v.string({max:160}),includeInactive:v.boolean({default:false})};
export const requestTypeCreate={departmentId:v.int({required:true,min:1}),name:{...nameRule,required:true},description:v.string({max:1000,default:''})};
export const requestTypeUpdate={version:v.int({required:true,min:1}),name:nameRule,description:v.string({max:1000}),active:v.boolean()};
const dto=r=>({id:Number(r.id),departmentId:Number(r.department_id),name:r.name,description:r.description,active:r.active,version:r.version});
function validateName(name){
  if(name.toLowerCase()==='general request')throw validationError({name:'General request is already available in every department'});
}
async function checkDepartment(db,id,lock=false){
  if(!(await db.query('SELECT id FROM departments WHERE id=$1'+(lock?' FOR SHARE':''),[id])).rows.length)
    throw new HttpError(404,'Department not found','not_found');
}
export async function listRequestDepartments(db,user,filters){
  const args=[],conditions=[];
  if(filters.search){args.push(likePattern(filters.search));conditions.push("(name ILIKE $1 ESCAPE '\\' OR code ILIKE $1 ESCAPE '\\')");}
  if(filters.manageTypesOnly){
    if(!hasPermission(user,'requests.types.manage'))throw new HttpError(403,'Request type management is not allowed','forbidden');
    const scope=requestDepartmentScope(user,'requests.types.manage');
    if(scope!==null){args.push(scope);conditions.push(`id=ANY($${args.length}::bigint[])`);}
  }
  const where=conditions.length?'WHERE '+conditions.join(' AND '):'';
  const {rows}=await db.query(`SELECT id,code,name FROM departments ${where} ORDER BY lower(name),id LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,filters.pageSize,pageOffset(filters)]);
  const {rows:[count]}=await db.query(`SELECT count(*)::int AS total FROM departments ${where}`,args);
  return pageResult(rows.map(r=>({id:Number(r.id),code:r.code,name:r.name,
    canReadInbox:coversRequestDepartment(user,'requests.inbox.read',r.id),
    canManageInbox:coversRequestDepartment(user,'requests.inbox.manage',r.id),
    canManageTypes:coversRequestDepartment(user,'requests.types.manage',r.id)})),filters,count.total);
}
export async function listRequestTypes(db,user,filters){
  const canManage=coversRequestDepartment(user,'requests.types.manage',filters.departmentId);
  if(filters.includeInactive&&!canManage)throw new HttpError(403,'Only the assigned request type manager can view inactive types','forbidden');
  await checkDepartment(db,filters.departmentId);
  const args=[filters.departmentId],conditions=['department_id=$1'];
  if(!filters.includeInactive)conditions.push('active');
  if(filters.search){args.push(likePattern(filters.search));conditions.push(`name ILIKE $${args.length} ESCAPE '\\'`);}
  const where='WHERE '+conditions.join(' AND ');
  const {rows}=await db.query(`SELECT * FROM department_request_types ${where} ORDER BY lower(name),id LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,filters.pageSize,pageOffset(filters)]);
  const {rows:[count]}=await db.query(`SELECT count(*)::int AS total FROM department_request_types ${where}`,args);
  return {...pageResult(rows.map(dto),filters,count.total),canManage,generalRequestAvailable:true};
}
export async function createRequestType(db,user,body){
  assertManage(user,body.departmentId);validateName(body.name);await checkDepartment(db,body.departmentId,true);
  const {rows:[r]}=await db.query(`INSERT INTO department_request_types(department_id,name,description,created_by_user_id,updated_by_user_id)
    VALUES($1,$2,$3,$4,$4) RETURNING *`,[body.departmentId,body.name,body.description,user.id]);
  await audit(db,{actorId:user.id,action:'department_request_type.create',entityType:'department_request_type',entityId:r.id,
    details:{departmentId:Number(r.department_id),name:r.name,active:r.active}});
  return dto(r);
}
export async function updateRequestType(db,user,id,body){
  const {rows:[r]}=await db.query('SELECT * FROM department_request_types WHERE id=$1 FOR UPDATE',[id]);
  if(!r||!coversRequestDepartment(user,'requests.types.manage',r.department_id))throw missing();
  if(r.version!==body.version)throw stale();
  if(!['name','description','active'].some(k=>Object.hasOwn(body,k)))throw validationError({version:'No request type changes supplied'});
  const before=dto(r),after={...before,...body};
  validateName(after.name);
  const changes=diffFields(before,after,['name','description','active']);
  if(!Object.keys(changes).length)return before;
  const {rows:[saved]}=await db.query(`UPDATE department_request_types SET name=$2,description=$3,active=$4,
    version=version+1,updated_by_user_id=$5,updated_at=now() WHERE id=$1 RETURNING *`,[id,after.name,after.description,after.active,user.id]);
  // Activity metadata only: do not place the department's free-form description in the general audit log.
  const safeChanges=diffFields(before,after,['name','active']);
  await audit(db,{actorId:user.id,action:'department_request_type.update',entityType:'department_request_type',entityId:saved.id,
    details:{departmentId:Number(saved.department_id),changes:safeChanges,descriptionChanged:before.description!==after.description}});
  return dto(saved);
}

// Own-request endpoints. Officer inbox and processing are a separate phase;
// no permission, query option or request body can switch these to a wider view.
export const requestStatuses=['pending','accepted','in_progress','completed','rejected','cancelled'];
export const requestPriorities=['low','normal','high','urgent'];
export const ownRequestQuery={...pageSchema,search:v.string({max:200}),departmentId:v.int({min:1}),
  status:v.enum({values:requestStatuses}),priority:v.enum({values:requestPriorities})};
export const submitRequestBody={
  departmentId:v.int({required:true,min:1}),requestTypeId:v.int({min:1,nullable:true,default:null}),
  requestTypeVersion:v.int({min:1,nullable:true,default:null}),subject:v.string({required:true,min:1,max:200}),
  description:v.string({required:true,min:1,max:5000}),priority:v.enum({values:requestPriorities,default:'normal'}),
  requiredBy:v.date({nullable:true,default:null})
};
export const cancelOwnRequestBody={version:v.int({required:true,min:1}),reason:v.string({max:2000,default:''})};
const requestCode=id=>'REQ-'+String(id).padStart(6,'0');
const codeSql="'REQ-'||lpad(r.id::text,greatest(6,length(r.id::text)),'0')";
const ownNotFound=()=>new HttpError(404,'Request not found','not_found');
const conflict=()=>new HttpError(409,'Request changed or is no longer pending. Reload and review.','conflict');
const typeConflict=()=>new HttpError(409,'The selected request type changed or is no longer available. Choose it again.','conflict',
  {fields:{requestTypeId:'Choose a current request type'}});
const retrySubmission=()=>new HttpError(409,'Request conditions changed. Reload and review your selection.','conflict');
const dateText=value=>value==null?null:typeof value==='string'?value.slice(0,10):companyDate(value);
function requestItem(r,detail=false){
  return {id:Number(r.id),requestCode:requestCode(r.id),requesterName:r.requester_name,
    requesterEmployeeCode:r.requester_employee_code,requesterDepartmentName:r.requester_department_name,
    requesterDepartmentCode:r.requester_department_code,departmentId:Number(r.department_id),
    departmentName:r.department_name,departmentCode:r.department_code,requestTypeName:r.request_type_name,
    subject:r.subject,priority:r.priority,status:r.status,version:r.version,requiredBy:dateText(r.required_by_text??r.required_by),
    createdAt:r.created_at,submittedOn:companyDate(new Date(r.created_at)),updatedAt:r.updated_at,canCancel:r.status==='pending',
    ...(detail?{description:r.description,statusNote:r.status_note}:{})};
}
export async function listOwnRequests(db,user,filters){
  const args=[],conditions=[requestVisibilitySql(user,args,'r','mine')];
  if(filters.search){
    args.push(likePattern(filters.search));
    const p='$'+args.length;
    conditions.push(`(${codeSql} ILIKE ${p} ESCAPE '\\' OR r.subject ILIKE ${p} ESCAPE '\\'
      OR r.department_name ILIKE ${p} ESCAPE '\\' OR r.department_code ILIKE ${p} ESCAPE '\\'
      OR r.request_type_name ILIKE ${p} ESCAPE '\\')`);
  }
  for(const [key,column] of [['departmentId','department_id'],['status','status'],['priority','priority']]){
    if(filters[key]!==undefined){args.push(filters[key]);conditions.push(`r.${column}=$${args.length}`);}
  }
  const where=conditions.join(' AND ');
  const {rows}=await db.query(`SELECT r.*,r.required_by::text AS required_by_text FROM department_requests r
    WHERE ${where} ORDER BY r.id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,filters.pageSize,pageOffset(filters)]);
  const {rows:[summary]}=await db.query(`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE status='pending')::int AS pending,
    count(*) FILTER(WHERE status IN ('accepted','in_progress'))::int AS "inProgress",
    count(*) FILTER(WHERE status='completed')::int AS completed,
    count(*) FILTER(WHERE status='rejected')::int AS rejected,
    count(*) FILTER(WHERE status='cancelled')::int AS cancelled FROM department_requests r WHERE ${where}`,args);
  // Only destinations of this user's own requests; keep options stable while filtering.
  const {rows:destinations}=await db.query(`SELECT DISTINCT d.id,d.code,d.name FROM department_requests r
    JOIN departments d ON d.id=r.department_id WHERE r.requester_user_id=$1 ORDER BY d.name,d.id`,[user.id]);
  return {...pageResult(rows.map(r=>requestItem(r)),filters,summary.total),summary,companyToday:companyDate(),
    departments:destinations.map(d=>({...d,id:Number(d.id)}))};
}
export async function readOwnRequest(db,user,id){
  const {rows:[r]}=await db.query('SELECT r.*,r.required_by::text AS required_by_text FROM department_requests r WHERE r.id=$1 AND r.requester_user_id=$2',[id,user.id]);
  if(!r)throw ownNotFound();
  return requestItem(r,true);
}
export async function submitOwnRequest(db,user,body){
  if((body.requestTypeId===null)!==(body.requestTypeVersion===null))
    throw validationError({requestTypeId:'Choose a current request type or General request'});
  if(body.requiredBy&&body.requiredBy<companyDate())throw validationError({requiredBy:'Required-by date cannot be before today'});
  await checkDepartment(db,body.departmentId);
  if(body.requestTypeId!==null){
    const {rows:[type]}=await db.query('SELECT department_id,active,version FROM department_request_types WHERE id=$1',[body.requestTypeId]);
    if(!type||!type.active||Number(type.department_id)!==body.departmentId||type.version!==body.requestTypeVersion)throw typeConflict();
  }
  let r;
  try{
    // Snapshot trigger fills requester and destination fields from real DB records.
    ({rows:[r]}=await db.query(`INSERT INTO department_requests(requester_user_id,department_id,request_type_id,
      request_type_version,subject,description,priority,required_by,updated_by_user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$1) RETURNING *,required_by::text AS required_by_text`,
      [user.id,body.departmentId,body.requestTypeId,body.requestTypeVersion,body.subject,body.description,body.priority,body.requiredBy]));
  }catch(e){if(['23514','23503','40001','40P01'].includes(e.code))throw retrySubmission();throw e;}
  await audit(db,{actorId:user.id,action:'department_request.create',entityType:'department_request',entityId:r.id,
    details:{departmentId:Number(r.department_id),requestTypeId:r.request_type_id==null?null:Number(r.request_type_id),status:r.status,priority:r.priority}});
  return requestItem(r,true);
}
export async function cancelOwnRequest(db,user,id,body){
  const {rows:[before]}=await db.query('SELECT id,status,version,department_id FROM department_requests WHERE id=$1 AND requester_user_id=$2 FOR UPDATE',[id,user.id]);
  if(!before)throw ownNotFound();
  if(before.status!=='pending'||before.version!==body.version)throw conflict();
  const {rows:[r]}=await db.query(`UPDATE department_requests SET status='cancelled',status_note=$3,
    version=version+1,updated_by_user_id=$2 WHERE id=$1 AND requester_user_id=$2 RETURNING *,required_by::text AS required_by_text`,[id,user.id,body.reason]);
  await audit(db,{actorId:user.id,action:'department_request.cancel',entityType:'department_request',entityId:id,
    details:{departmentId:Number(before.department_id),changes:{status:{from:'pending',to:'cancelled'}}}});
  return requestItem(r,true);
}
