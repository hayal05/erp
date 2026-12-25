import {hasPermission,ROLE_PERMISSIONS} from './permissions.js';
import {requestDepartmentScope} from './departmentRequests.js';
import {HttpError} from '../middleware/error.js';

export const REQUEST_AUDIT_FIELDS={
  department_request:['departmentId','requestTypeId','status','priority','activityId','byteSize'],
  department_request_type:['departmentId','name','active','descriptionChanged']
};
const readPermissions={department_request:'requests.inbox.read',department_request_type:'requests.types.manage'};
const tables={department_request:'department_requests',department_request_type:'department_request_types'};
// Audit grants must cover the *receiving department*, not the requester's
// current or historical employee record. Selected-employee grants never
// translate into access to a whole department's requests.
function auditDepartmentScope(user,permission){
  if(!hasPermission(user,permission))return [];
  if((user.accessRoles??[]).some(role=>ROLE_PERMISSIONS[role]?.includes(permission)))return null;
  const grants=(user.customGrants??[]).filter(g=>g.permissions?.includes(permission));
  if(grants.some(g=>g.scopeType==='all'))return null;
  return [...new Set(grants.filter(g=>g.scopeType==='departments').flatMap(g=>g.departmentIds??[]).map(Number))];
}
export function departmentRequestAuditScope(user,type){
  const permission=readPermissions[type];if(!permission)return [];
  const read=requestDepartmentScope(user,permission);
  const hr=auditDepartmentScope(user,'audit.hr'),finance=auditDepartmentScope(user,'audit.finance');
  const audit=hr===null||finance===null?null:[...new Set([...hr,...finance])];
  return read===null?audit:audit===null?read:read.filter(id=>audit.includes(id));
}
export function canReadDepartmentRequestAudit(user,type){
  const scope=departmentRequestAuditScope(user,type);return scope===null||scope.length>0;
}
export function departmentRequestAuditSql(user,type,args,alias='a'){
  const scope=departmentRequestAuditScope(user,type),table=tables[type];
  if(!table)throw new Error('Unknown request audit type');
  if(scope!==null&&!scope.length)return `${alias}.entity_type<>'${type}'`;
  let where='TRUE';
  if(scope!==null){args.push(scope);where=`r.department_id=ANY($${args.length}::bigint[])`;}
  return `(${alias}.entity_type<>'${type}' OR EXISTS(SELECT 1 FROM ${table} r WHERE r.id::text=${alias}.entity_id AND ${where}))`;
}
export async function assertDepartmentRequestAuditScope(db,user,type,id){
  const table=tables[type];if(!table)return;
  const scope=departmentRequestAuditScope(user,type),args=[id];
  if(scope!==null){args.push(scope);}
  if(!(await db.query(`SELECT id FROM ${table} WHERE id=$1 AND ${scope===null?'TRUE':'department_id=ANY($2::bigint[])'}`,args)).rows.length)
    throw new HttpError(404,'Record not found in your receiving department audit scope','not_found');
}
