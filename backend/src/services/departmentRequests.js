import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission,ROLE_PERMISSIONS} from './permissions.js';
import {audit,diffFields} from './audit.js';
import {likePattern,pageSchema,pageOffset,pageResult} from './sql.js';
import {validationError} from './dbErrors.js';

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
export const requestDepartmentQuery={...pageSchema,search:v.string({max:160})};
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
  const args=[],where=filters.search?(args.push(likePattern(filters.search)),"WHERE (name ILIKE $1 ESCAPE '\\' OR code ILIKE $1 ESCAPE '\\')"):'';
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
