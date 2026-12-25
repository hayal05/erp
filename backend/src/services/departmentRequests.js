import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission,ROLE_PERMISSIONS} from './permissions.js';
import {audit,diffFields} from './audit.js';
import {likePattern,pageSchema,pageOffset,pageResult} from './sql.js';
import {validationError} from './dbErrors.js';
import {companyDate,companyTime} from './attendance.js';
import {parseAttachment,sendAttachment} from './employeeAttachments.js';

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

// The own and incoming endpoints have separate, server-selected views.
// No permission, query option or request body can broaden the own view.
export const requestStatuses=['pending','accepted','in_progress','completed','rejected','cancelled'];
export const requestPriorities=['low','normal','high','urgent'];
export const ownRequestQuery={...pageSchema,search:v.string({max:200}),departmentId:v.int({min:1}),
  status:v.enum({values:requestStatuses}),priority:v.enum({values:requestPriorities}),unreadOnly:v.boolean({default:false})};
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
// The database trigger enforces the same status progression. Never infer
// authority from status alone or from the requester’s department.
const transitions=Object.freeze({
  accept:{from:'pending',to:'accepted'},
  reject:{from:'pending',to:'rejected'},
  start:{from:'accepted',to:'in_progress'},
  complete:{from:'in_progress',to:'completed'}
});
export const incomingActionBody={version:v.int({required:true,min:1}),note:v.string({max:2000,default:''})};
export const rejectIncomingBody={version:incomingActionBody.version,note:v.string({required:true,min:1,max:2000})};
function isRequester(user,r){return Number(r.requester_user_id)===Number(user.id);}
function canManageIncoming(user,r){
  return !isRequester(user,r)&&coversRequestDepartment(user,'requests.inbox.read',r.department_id)&&coversRequestDepartment(user,'requests.inbox.manage',r.department_id);
}
const openRequest=r=>['pending','accepted','in_progress'].includes(r.status);
const canCommunicate=(user,r,view)=>openRequest(r)&&(view==='mine'?isRequester(user,r):canManageIncoming(user,r));
function requestItem(user,r,view='mine',detail=false){
  const incoming=view==='inbox';
  return {id:Number(r.id),requestCode:requestCode(r.id),requesterName:r.requester_name,
    requesterEmployeeCode:r.requester_employee_code,requesterDepartmentName:r.requester_department_name,
    requesterDepartmentCode:r.requester_department_code,departmentId:Number(r.department_id),
    departmentName:r.department_name,departmentCode:r.department_code,requestTypeName:r.request_type_name,
    subject:r.subject,priority:r.priority,status:r.status,version:r.version,requiredBy:dateText(r.required_by_text??r.required_by),
    createdAt:r.created_at,submittedOn:companyDate(new Date(r.created_at)),updatedAt:r.updated_at,
    canCancel:!incoming&&isRequester(user,r)&&r.status==='pending',unread:!!r.unread,
    ...(incoming?{isOwnRequest:isRequester(user,r),actions:canManageIncoming(user,r)?Object.keys(transitions).filter(a=>transitions[a].from===r.status):[]}:{}),
    ...(detail?{description:r.description,statusNote:r.status_note}:{})};
}
async function requestDetail(db,user,r,view='mine'){
  // The caller has already checked the request scope. Cap history at the
  // read version so concurrent processing cannot display a future event with
  // an older status. Only participant-visible status notes are returned.
  const {rows}=await db.query(`SELECT e.id,e.request_version,e.from_status,e.to_status,e.note,e.occurred_at,u.full_name AS actor
    FROM department_request_events e JOIN users u ON u.id=e.actor_user_id
    WHERE e.request_id=$1 AND e.request_version<=$2 ORDER BY e.request_version`,[r.id,r.version]);
  // The GET detail routes use a repeatable-read snapshot; mutation callers
  // hold the request row lock. A cursor never acknowledges unseen activity.
  const {rows:activity}=await db.query(`SELECT a.id,a.kind,a.actor_user_id,a.comment,a.file_name,a.mime_type,a.byte_size,
      a.occurred_at,u.full_name AS actor FROM department_request_activity a JOIN users u ON u.id=a.actor_user_id
      WHERE a.request_id=$1 ORDER BY a.id`,[r.id]);
  const display=a=>({id:Number(a.id),actorName:isRequester({id:a.actor_user_id},r)?r.requester_name:a.actor,
    occurredAt:a.occurred_at,occurredOn:companyDate(new Date(a.occurred_at)),occurredTime:companyTime(a.occurred_at)});
  const comments=activity.filter(a=>a.kind==='comment').map(a=>({...display(a),comment:a.comment}));
  const attachments=activity.filter(a=>a.kind==='attachment').map(a=>({...display(a),fileName:a.file_name,mimeType:a.mime_type,byteSize:a.byte_size}));
  return {...requestItem(user,r,view,true),canCommunicate:canCommunicate(user,r,view),
    latestActivityId:Number(activity.at(-1)?.id??0),comments,attachments,
    history:rows.map(e=>({id:Number(e.id),version:e.request_version,
    fromStatus:e.from_status,toStatus:e.to_status,actorName:e.request_version===1?r.requester_name:e.actor,
    note:e.note,occurredAt:e.occurred_at,occurredOn:companyDate(new Date(e.occurred_at)),occurredTime:companyTime(e.occurred_at)}))};
}
function requireInboxRead(user){
  if(!hasPermission(user,'requests.inbox.read'))throw new HttpError(403,'Incoming requests are not permitted','forbidden');
}
// Idempotent per-user read state. Own requests count only in My requests,
 // even when the same user is authorized to view the recipient inbox.
function unreadSql(user,args,view){
  args.push(user.id);const p='$'+args.length;
  return `(${view==='inbox'?`r.requester_user_id<>${p} AND `:''}EXISTS(
    SELECT 1 FROM department_request_activity a WHERE a.request_id=r.id AND a.actor_user_id<>${p}
      AND a.id>COALESCE((SELECT last_activity_id FROM department_request_reads d WHERE d.request_id=r.id AND d.user_id=${p}),0)))`;
}
export async function requestUnreadCounts(db,user){
  const count=async view=>{
    const args=[],scope=requestVisibilitySql(user,args,'r',view),unread=unreadSql(user,args,view);
    const {rows:[r]}=await db.query(`SELECT count(*)::int AS total FROM department_requests r WHERE ${scope} AND ${unread}`,args);
    return r.total;
  };
  const mine=await count('mine'),inbox=hasPermission(user,'requests.inbox.read')?await count('inbox'):0;
  return {mine,inbox,total:mine+inbox};
}
async function listRequests(db,user,filters,view){
  const incoming=view==='inbox';
  if(incoming)requireInboxRead(user);
  const args=[],conditions=[requestVisibilitySql(user,args,'r',view)];
  const unreadFilter=filters.unreadOnly?unreadSql(user,args,view):null;
  if(unreadFilter)conditions.push(unreadFilter);
  if(filters.search){
    args.push(likePattern(filters.search));
    const p='$'+args.length;
    const fields=[codeSql,'r.subject','r.department_name','r.department_code','r.request_type_name',
      ...(incoming?['r.requester_name','r.requester_employee_code','r.requester_department_name','r.requester_department_code']:[])];
    conditions.push('('+fields.map(f=>`${f} ILIKE ${p} ESCAPE '\\'`).join(' OR ')+')');
  }
  for(const [key,column] of [['departmentId','department_id'],['status','status'],['priority','priority']]){
    if(filters[key]!==undefined){args.push(filters[key]);conditions.push(`r.${column}=$${args.length}`);}
  }
  const where=conditions.join(' AND '),rowArgs=[...args];
  const unread=unreadFilter??unreadSql(user,rowArgs,view);
  const {rows}=await db.query(`SELECT r.*,r.required_by::text AS required_by_text,${unread} AS unread FROM department_requests r
    WHERE ${where} ORDER BY r.id DESC LIMIT $${rowArgs.length+1} OFFSET $${rowArgs.length+2}`,[...rowArgs,filters.pageSize,pageOffset(filters)]);
  const {rows:[summary]}=await db.query(`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE status='pending')::int AS pending,
    count(*) FILTER(WHERE status IN ('accepted','in_progress'))::int AS "inProgress",
    count(*) FILTER(WHERE status='completed')::int AS completed,
    count(*) FILTER(WHERE status='rejected')::int AS rejected,
    count(*) FILTER(WHERE status='cancelled')::int AS cancelled FROM department_requests r WHERE ${where}`,args);
  // Stable filter options: own destinations only, or assigned receiving
  // departments even if an inbox is currently empty.
  let destinations;
  if(incoming){
    const scope=requestDepartmentScope(user,'requests.inbox.read');
    ({rows:destinations}=await db.query(`SELECT id,code,name FROM departments WHERE ${scope===null?'TRUE':'id=ANY($1::bigint[])'} ORDER BY name,id`,scope===null?[]:[scope]));
  }else{
    ({rows:destinations}=await db.query(`SELECT DISTINCT d.id,d.code,d.name FROM department_requests r
      JOIN departments d ON d.id=r.department_id WHERE r.requester_user_id=$1 ORDER BY d.name,d.id`,[user.id]));
  }
  return {...pageResult(rows.map(r=>requestItem(user,r,view)),filters,summary.total),summary,companyToday:companyDate(),
    departments:destinations.map(d=>({...d,id:Number(d.id)}))};
}
export const listOwnRequests=(db,user,filters)=>listRequests(db,user,filters,'mine');
export const listIncomingRequests=(db,user,filters)=>listRequests(db,user,filters,'inbox');
export async function readOwnRequest(db,user,id){
  const {rows:[r]}=await db.query('SELECT r.*,r.required_by::text AS required_by_text FROM department_requests r WHERE r.id=$1 AND r.requester_user_id=$2',[id,user.id]);
  if(!r)throw ownNotFound();
  return requestDetail(db,user,r);
}
async function incomingRow(db,user,id,lock=false){
  requireInboxRead(user);
  const args=[id],scope=requestVisibilitySql(user,args,'r','inbox');
  const {rows:[r]}=await db.query(`SELECT r.*,r.required_by::text AS required_by_text FROM department_requests r WHERE r.id=$1 AND ${scope}${lock?' FOR UPDATE':''}`,args);
  if(!r)throw ownNotFound();
  return r;
}
export async function readIncomingRequest(db,user,id){
  return requestDetail(db,user,await incomingRow(db,user,id),'inbox');
}
export async function processIncomingRequest(db,user,id,action,body){
  if(!hasPermission(user,'requests.inbox.manage'))throw new HttpError(403,'Incoming request handling is not permitted','forbidden');
  const step=Object.hasOwn(transitions,action)?transitions[action]:null;
  if(!step)throw new HttpError(400,'Invalid request action','validation');
  if(action==='reject'&&!body.note?.trim())throw validationError({note:'Enter a rejection reason'});
  const before=await incomingRow(db,user,id,true);
  if(!canManageIncoming(user,before))throw new HttpError(403,isRequester(user,before)?'You cannot handle your own request':'Request handling is not permitted for this department','forbidden');
  if(before.status!==step.from||before.version!==body.version)
    throw new HttpError(409,'Request changed or this action is no longer available. Reload and review.','conflict');
  const {rows:[r]}=await db.query(`UPDATE department_requests SET status=$2,status_note=$3,
    version=version+1,updated_by_user_id=$4 WHERE id=$1 RETURNING *,required_by::text AS required_by_text`,
    [id,step.to,body.note,user.id]);
  // Free text is kept with the protected request history rather than copied
  // into generic audit records. The update/event/audit commit atomically.
  await audit(db,{actorId:user.id,action:'department_request.'+action,entityType:'department_request',entityId:id,
    details:{departmentId:Number(before.department_id),changes:{status:{from:before.status,to:r.status}}}});
  return requestDetail(db,user,r,'inbox');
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
  return requestDetail(db,user,r);
}
export async function cancelOwnRequest(db,user,id,body){
  const {rows:[before]}=await db.query('SELECT id,status,version,department_id FROM department_requests WHERE id=$1 AND requester_user_id=$2 FOR UPDATE',[id,user.id]);
  if(!before)throw ownNotFound();
  if(before.status!=='pending'||before.version!==body.version)throw conflict();
  const {rows:[r]}=await db.query(`UPDATE department_requests SET status='cancelled',status_note=$3,
    version=version+1,updated_by_user_id=$2 WHERE id=$1 AND requester_user_id=$2 RETURNING *,required_by::text AS required_by_text`,[id,user.id,body.reason]);
  await audit(db,{actorId:user.id,action:'department_request.cancel',entityType:'department_request',entityId:id,
    details:{departmentId:Number(before.department_id),changes:{status:{from:'pending',to:'cancelled'}}}});
  return requestDetail(db,user,r);
}

// Communication APIs explicitly select owner or incoming authority. Never use
// the requester’s origin department to authorize content or file access.
async function participantRow(db,user,id,view,lock=false){
  if(view==='inbox')return incomingRow(db,user,id,lock);
  const {rows:[r]}=await db.query('SELECT * FROM department_requests WHERE id=$1 AND requester_user_id=$2'+(lock?' FOR UPDATE':''),[id,user.id]);
  if(!r)throw ownNotFound();
  return r;
}
export const requestCommentBody={comment:v.string({required:true,min:1,max:2000,pattern:/^[^\u0000]*$/u})};
export const requestReadBody={activityId:v.int({required:true,min:1})};
export const requestAttachmentParams={id:v.int({required:true,min:1}),attachmentId:v.int({required:true,min:1})};
export async function markRequestRead(db,user,id,view,activityId){
  await participantRow(db,user,id,view);
  // Accept only an activity belonging to this request, not an arbitrary high
  // watermark that could suppress other requests or future notifications.
  const {rows}=await db.query('SELECT id FROM department_request_activity WHERE request_id=$1 AND id=$2',[id,activityId]);
  if(!rows.length)throw new HttpError(404,'Request activity not found','not_found');
  await db.query(`INSERT INTO department_request_reads(request_id,user_id,last_activity_id) VALUES($1,$2,$3)
    ON CONFLICT(request_id,user_id) DO UPDATE SET last_activity_id=EXCLUDED.last_activity_id
    WHERE department_request_reads.last_activity_id<EXCLUDED.last_activity_id`,
    [id,user.id,activityId]);
}
export async function assertRequestCommunication(db,user,id,view,lock=false){
  const r=await participantRow(db,user,id,view,lock);
  if(view==='inbox'&&!canManageIncoming(user,r))throw new HttpError(403,'You cannot add communication from this inbox','forbidden');
  if(!openRequest(r))throw new HttpError(409,'This request is closed','conflict');
  return r;
}
async function checkActivityLimit(db,id,kind,limit){
  const {rows:[r]}=await db.query('SELECT count(*)::int AS total FROM department_request_activity WHERE request_id=$1 AND kind=$2',[id,kind]);
  if(r.total>=limit)throw new HttpError(409,kind==='comment'?'Maximum 200 comments per request':'Maximum 20 attachments per request','activity_limit');
}
export async function addRequestComment(db,user,id,view,body){
  const r=await assertRequestCommunication(db,user,id,view,true);
  await checkActivityLimit(db,id,'comment',200);
  const {rows:[a]}=await db.query(`INSERT INTO department_request_activity(request_id,actor_user_id,kind,comment)
    VALUES($1,$2,'comment',$3) RETURNING id`,[id,user.id,body.comment]);
  await audit(db,{actorId:user.id,action:'department_request.comment',entityType:'department_request',entityId:id,
    details:{departmentId:Number(r.department_id),activityId:Number(a.id)}});
  return {id:Number(a.id)};
}
export function parseRequestAttachment(body){
  // Reuse existing canonical filename, size, content-signature and encoding checks.
  return parseAttachment({fileName:body?.fileName,fileBase64:body?.fileBase64,direction:'incoming',documentType:'Request attachment'});
}
export async function preflightRequestAttachment(db,user,id,view){
  await assertRequestCommunication(db,user,id,view);
  await checkActivityLimit(db,id,'attachment',20);
}
export async function addRequestAttachment(db,user,id,view,file,storageId){
  const r=await assertRequestCommunication(db,user,id,view,true);
  await checkActivityLimit(db,id,'attachment',20);
  const {rows:[a]}=await db.query(`INSERT INTO department_request_activity(request_id,actor_user_id,kind,file_name,mime_type,byte_size,storage_id)
    VALUES($1,$2,'attachment',$3,$4,$5,$6) RETURNING id`,[id,user.id,file.fileName,file.mimeType,file.byteSize,storageId]);
  await audit(db,{actorId:user.id,action:'department_request.attachment',entityType:'department_request',entityId:id,
    details:{departmentId:Number(r.department_id),activityId:Number(a.id),byteSize:file.byteSize}});
  return {id:Number(a.id),fileName:file.fileName};
}
export async function downloadRequestAttachment(db,user,id,view,attachmentId,store,res){
  await participantRow(db,user,id,view);
  const {rows:[a]}=await db.query(`SELECT file_name AS "fileName",mime_type AS "mimeType",byte_size AS "byteSize",storage_id
    FROM department_request_activity WHERE request_id=$1 AND id=$2 AND kind='attachment'`,[id,attachmentId]);
  if(!a)throw new HttpError(404,'Attachment not found','not_found');
  const bytes=await store.download(a.storage_id);
  if(bytes.length!==a.byteSize)throw new HttpError(502,'Stored file is incomplete','storage_failed');
  sendAttachment(res,a,bytes);
}
