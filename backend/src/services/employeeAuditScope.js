import {scopeSql,permissionScope,assertEmployeeScope} from './accessScope.js';
import {hasPermission} from './permissions.js';
import {HttpError} from '../middleware/error.js';
import {EMPLOYEE_AUDIT_PERMISSIONS} from './auditHistory.js';
export const EMPLOYEE_AUDIT={
 training_record:{permission:'training.records.manage',domain:'audit.hr',table:'training_records'},
 employee_attachment:{permission:'employees.manage',domain:'audit.hr',table:'employee_attachments'},
 salary_profile:{permission:'salary_profiles.manage',domain:'audit.hr'},leave_request:{permission:'leave.manage',domain:'audit.hr',table:'leave_requests'},
 leave_balance:{permission:'leave.manage',domain:'audit.hr',table:'leave_balances'},deduction_item:{permission:'deductions.manage',domain:'audit.finance',table:'deduction_items',deleted:true},
 vacancy_application:{permission:'vacancies.review',domain:'audit.hr',table:'vacancy_applications'},payroll_entry:{permission:'payroll.read',domain:'audit.hr',table:'payroll_entries',deleted:true},
};
// Employee audit events share a historical entity type, but access depends on
// the specific action and the scope of its corresponding activity.
// Approval rows use the original employee entity and the linked change request.
// Categorize historical approvals by the same activity that created them.
const approvalFor=(alias,suffixes)=>`(${alias}.action='change.approve' AND EXISTS(SELECT 1 FROM change_requests ar
  WHERE ar.id::text=${alias}.details->>'requestId' AND ar.path IN (${suffixes.map(s=>`'/api/employees/'||${alias}.entity_id||'/${s}'`).join(',')})))`;
export const employeeProgressEventSql=(alias='a')=>`(${alias}.action IN ('employee.promotion','employee.demotion','employee.lateral_transfer') OR ${approvalFor(alias,['progress'])})`;
export function employeeEventScopeSql(user,args,alias='a'){
 const progress=employeeProgressEventSql(alias);
 const status=`(${alias}.action IN ('employee.activate','employee.deactivate','employee.suspend','employee.terminate','employee.resign') OR ${approvalFor(alias,['activate','deactivate','suspend','terminate','resign'])})`;
 const photo=`(${alias}.action='employee.photo.update' OR ${approvalFor(alias,['photo'])})`;
 const conditions=[['employees.manage',`NOT (${progress} OR ${status} OR ${photo})`],['employees.photos.manage',photo],['employees.status.manage',status],['employees.progress.read',progress]];
 const predicates=conditions.filter(([permission])=>hasPermission(user,permission)).map(([permission,action])=>{
  const scope=scopeSql(user,permission,'se',args),audit=scopeSql(user,'audit.hr','se',args);
  return `(${action} AND EXISTS(SELECT 1 FROM employees se WHERE se.id::text=${alias}.entity_id AND ${scope} AND ${audit}))`;
 });
 return `(${alias}.entity_type<>'employee' OR (${predicates.join(' OR ')||'FALSE'}))`;
}
export function employeeAuditSql(user,args,alias='a'){
 const employeeEvents=employeeEventScopeSql(user,args,alias);
 return employeeEvents+' AND '+Object.entries(EMPLOYEE_AUDIT).map(([type,c])=>{
  if(type==='training_record'&&!hasPermission(user,c.permission))return `${alias}.entity_type<>'training_record'`;
  if(permissionScope(user,c.permission)===null&&(type==='payroll_entry'||permissionScope(user,c.domain)===null))return 'TRUE';
  const scope=scopeSql(user,c.permission,'se',args);
  const domain=type==='payroll_entry'?'TRUE':scopeSql(user,c.domain,'se',args);
  const match=type==='leave_balance'? `EXISTS(SELECT 1 FROM leave_balances sr WHERE sr.employee_id=se.id AND (sr.id::text=${alias}.entity_id OR (sr.employee_id::text||':'||sr.leave_type_id::text||':'||sr.year::text)=${alias}.entity_id))`:c.table?`EXISTS(SELECT 1 FROM ${c.table} sr WHERE sr.id::text=${alias}.entity_id AND sr.employee_id=se.id)${c.deleted?` OR ${alias}.details->>'employeeId'=se.id::text`:''}`:`se.id::text=${alias}.entity_id`;
  return `(${alias}.entity_type<>'${type}' OR EXISTS(SELECT 1 FROM employees se WHERE (${match}) AND ${scope} AND ${domain}))`;
 }).join(' AND ')+(permissionScope(user,'payroll.read')===null?'':` AND ${alias}.entity_type<>'payroll_period'`);
}
export async function assertEmployeeAuditScope(db,user,type,id){
 if(type==='payroll_period'&&permissionScope(user,'payroll.read')!==null)throw new HttpError(403,'Company-wide payroll audit requires All employees scope','forbidden');
 if(type==='employee'){
  const args=[id],scopes=EMPLOYEE_AUDIT_PERMISSIONS.filter(p=>hasPermission(user,p)).map(p=>scopeSql(user,p,'e',args));
  if(!scopes.length)throw new HttpError(403,'This activity is not allowed','forbidden');
  await assertEmployeeScope(db,user,'audit.hr',id);
  if(!(await db.query(`SELECT 1 FROM employees e WHERE e.id=$1 AND (${scopes.join(' OR ')})`,args)).rows.length)throw new HttpError(404,'Employee not found in your access scope','not_found');
  return;
 }
 const c=EMPLOYEE_AUDIT[type];if(!c)return;
 const employeeId=c.table?(await db.query(`SELECT employee_id FROM ${c.table} WHERE id=$1`,[id])).rows[0]?.employee_id:id;
 await assertEmployeeScope(db,user,c.permission,employeeId);
 if(type!=='payroll_entry')await assertEmployeeScope(db,user,c.domain,employeeId);
}
