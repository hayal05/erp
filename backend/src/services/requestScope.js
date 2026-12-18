import {EMPLOYEE_OPERATIONS,assertEmployeeActivityScope} from './employeeActivityScope.js';
import {hasPermission,PERMISSIONS} from './permissions.js';
import {permissionScope,scopeSql,assertAttendanceScope,assertEmployeeChangeScope,EMPLOYEE_CHANGE_PERMISSIONS} from './accessScope.js';
import {HttpError} from '../middleware/error.js';
export async function assertReviewScope(db,user,row){
 if(permissionScope(user,row.permission)===null)return;
 if(EMPLOYEE_OPERATIONS.some(o=>o.permission===row.permission))return assertEmployeeActivityScope(db,user,row.permission,row.path,row.payload_preview);
 if(EMPLOYEE_CHANGE_PERMISSIONS.includes(row.permission))return assertEmployeeChangeScope(db,user,row.path,row.payload_preview,row.permission);
 if(row.permission==='attendance.manage'&&/^\/api\/attendance-records\/\d+$/.test(row.path))return assertAttendanceScope(db,user,row.permission,Number(row.path.split('/').at(-1)));
 throw new HttpError(403,'This change is outside your review scope','forbidden');
}
export function requestVisibilitySql(user,params,alias='c'){
 // Ordinary cross-department proposal visibility must not reveal targeted
 // training calls or participant records to managers without training access.
 const privileged=(user.accessRoles??[]).some(r=>['admin','hr','finance'].includes(r));
 if(privileged&&hasPermission(user,'training.admin_read')&&permissionScope(user,'training.admin_read')===null)return 'TRUE';
 if(privileged&&!hasPermission(user,'training.admin_read')){params.push(user.id);return `(${alias}.permission NOT IN ('training.calls.manage','training.records.manage') OR ${alias}.requester_id=$${params.length})`;}
 const shared=privileged?[`${alias}.permission NOT IN ('training.calls.manage','training.records.manage')`]:[];
 params.push(user.id);const own=`${alias}.requester_id=$${params.length}`;
 const areas=['hr','finance'].filter(area=>hasPermission(user,`changes.${area}.approve`));
 if(!areas.length)return `(${[...shared,own].join(' OR ')})`;
 const unrestricted=PERMISSIONS.filter(p=>hasPermission(user,p)&&permissionScope(user,p)===null);
 params.push(areas,unrestricted);const all=`(${alias}.department=ANY($${params.length-1}::text[]) AND ${alias}.permission=ANY($${params.length}::text[]))`;
 const scoped=[];
 if(areas.includes('hr')&&hasPermission(user,'attendance.manage')&&permissionScope(user,'attendance.manage')!==null){
  const condition=scopeSql(user,'attendance.manage','se',params);
  scoped.push(`(${alias}.department='hr' AND ${alias}.permission='attendance.manage' AND EXISTS(SELECT 1 FROM attendance_records sr JOIN employees se ON se.id=sr.employee_id WHERE ${alias}.path='/api/attendance-records/'||sr.id::text AND ${condition}))`);
 }
 for(const permission of EMPLOYEE_CHANGE_PERMISSIONS){
  if(!areas.includes('hr')||!hasPermission(user,permission)||permissionScope(user,permission)===null)continue;
  const condition=scopeSql(user,permission,'se',params);
  params.push(permissionScope(user,permission).departmentIds.map(String));
  const destination=`${alias}.payload_preview->>'departmentId'=ANY($${params.length}::text[])`;
  scoped.push(`(${alias}.department='hr' AND ${alias}.permission='${permission}' AND (
   (${alias}.path='/api/employees' AND ${destination}) OR
   EXISTS(SELECT 1 FROM employees se WHERE ${condition} AND
    ${alias}.path=ANY(ARRAY['/api/employees/'||se.id::text,'/api/employees/'||se.id::text||'/activate','/api/employees/'||se.id::text||'/deactivate','/api/employees/'||se.id::text||'/suspend','/api/employees/'||se.id::text||'/terminate','/api/employees/'||se.id::text||'/resign','/api/employees/'||se.id::text||'/attachments','/api/employees/'||se.id::text||'/progress']) AND
    (NOT (${alias}.payload_preview ? 'departmentId') OR ${alias}.payload_preview->>'departmentId' IS NOT DISTINCT FROM se.department_id::text OR ${destination}))
  ))`);
 }
 for(const op of EMPLOYEE_OPERATIONS){
  if(!areas.includes(op.area)||!hasPermission(user,op.permission)||permissionScope(user,op.permission)===null)continue;
  const condition=scopeSql(user,op.permission,'se',params);
  const from=op.table?`${op.table} sr JOIN employees se ON se.id=sr.employee_id`:'employees se';
  scoped.push(`(${alias}.department='${op.area}' AND ${alias}.permission='${op.permission}' AND EXISTS(SELECT 1 FROM ${from} WHERE ${condition} AND ${alias}.path=${op.pathSql}${op.body?` AND ${alias}.payload_preview->>'employeeId'=se.id::text`:''}))`);
 }
 return `(${[...shared,own,all,...scoped].join(' OR ')})`;
}
