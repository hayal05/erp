import { v } from '../middleware/validate.js';
import { HttpError } from '../middleware/error.js';
import { assertDepartmentScope, coversEmployee, scopeSql } from './accessScope.js';
import { validationError } from './dbErrors.js';
import { pageSchema, pageOffset, pageResult, likePattern } from './sql.js';
import { loadAssignablePosition, positionSalary } from './positions.js';
import { jobGradePay } from './jobGrades.js';
import { saveSalaryProfile } from './salaryProfiles.js';
import { audit, diffFields } from './audit.js';
import { approvalTransaction } from './approvalExecution.js';
import { config } from '../config.js';

export const PROGRESS_KINDS = ['promotion', 'demotion', 'lateral_transfer'];
const id = () => v.int({min:1,required:true});
const nullableId = () => v.int({min:1,required:true,nullable:true});
export const progressBody = {
  kind:v.enum({required:true,values:PROGRESS_KINDS}),
  fromDepartmentId:nullableId(), fromPositionId:nullableId(), fromJobGradeId:nullableId(),
  departmentId:id(), positionId:id(), jobGradeId:nullableId(),
  reason:v.string({required:true,min:1,max:500}), applyPositionSalary:v.boolean({required:true}),
};
export const progressQuery = {...pageSchema,kind:v.enum({values:PROGRESS_KINDS}),search:v.string({max:100}),employeeId:v.int({min:1})};
const numberOrNull = value => value==null?null:Number(value);
const assignment = r => ({
  departmentId:numberOrNull(r.department_id), departmentName:r.department_name??null,
  positionId:numberOrNull(r.position_id), positionName:r.position_name??r.job_title??null,
  jobGradeId:numberOrNull(r.job_grade_id), jobGradeName:r.job_grade_name??null,
});
const sameAssignment=(a,b)=>['departmentId','positionId','jobGradeId'].every(k=>a[k]===b[k]);

// Scope and state are checked both before approval is queued and during execution.
// The locked execution also rejects stale UI selections, including simultaneous
// grade-only or department changes, without altering employee or salary records.
export async function prepareEmployeeProgress(db,user,employeeId,body,{lock=false}={}){
  const {rows:[r]}=await db.query(`SELECT e.id,e.status,e.department_id,e.position_id,e.job_grade_id,e.job_title,
    d.name department_name,p.name position_name,g.name job_grade_name
    FROM employees e LEFT JOIN departments d ON d.id=e.department_id
    LEFT JOIN positions p ON p.id=e.position_id LEFT JOIN position_job_grades g ON g.id=e.job_grade_id
    WHERE e.id=$1${lock?' FOR UPDATE OF e':''}`,[employeeId]);
  if(!r||!coversEmployee(user,'employees.read',r.id,r.department_id)||!coversEmployee(user,'employees.progress.manage',r.id,r.department_id))
    throw new HttpError(404,'Employee not found in your access scope','not_found');
  if(r.status!=='active')throw new HttpError(409,'Only active employees can be moved','conflict');
  const before=assignment(r), expected={departmentId:body.fromDepartmentId,positionId:body.fromPositionId,jobGradeId:body.fromJobGradeId};
  if(!sameAssignment(before,expected))throw new HttpError(409,'The employee’s assignment changed. Reopen the form and review the current assignment.','stale_assignment');
  if(before.departmentId!==body.departmentId)assertDepartmentScope(user,'employees.progress.manage',body.departmentId);
  const destination={departmentId:body.departmentId,positionId:body.positionId,jobGradeId:body.jobGradeId};
  if(sameAssignment(before,destination))throw validationError({positionId:'Choose a different department, position or job grade'});
  const position=await loadAssignablePosition(db,body.positionId,body.departmentId);
  const pay=await jobGradePay(db,position,body.jobGradeId);
  const {rows:[department]}=await db.query('SELECT name FROM departments WHERE id=$1 FOR SHARE',[body.departmentId]);
  if(!department)throw validationError({departmentId:'Department not found'});
  const grade=body.jobGradeId==null?null:(await db.query('SELECT name FROM position_job_grades WHERE position_id=$1 AND id=$2 FOR SHARE',[position.id,body.jobGradeId])).rows[0];
  const after={...destination,departmentName:department.name,positionName:position.name,jobGradeName:grade?.name??null};
  return {before,after,position,pay};
}

export async function recordEmployeeProgress(db,user,employeeId,body){
  const {before,after,position,pay}=await prepareEmployeeProgress(db,user,employeeId,body,{lock:true});
  await db.query('UPDATE employees SET department_id=$2,position_id=$3,job_grade_id=$4,job_title=$5 WHERE id=$1',
    [employeeId,after.departmentId,after.positionId,after.jobGradeId,after.positionName]);
  if(body.applyPositionSalary)await saveSalaryProfile(db,{employeeId,actorId:user.id,values:positionSalary(pay),
    source:{type:'position',positionId:position.id,...(after.jobGradeId==null?{}:{jobGradeId:after.jobGradeId}),progressKind:body.kind}});
  const reviewerId=approvalTransaction.getStore()?.reviewerId??null;
  const {rows:[saved]}=await db.query(`INSERT INTO employee_progress(employee_id,kind,from_assignment,to_assignment,reason,salary_applied,recorded_by_user_id,approved_by_user_id)
    VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8) RETURNING id,recorded_at`,
    [employeeId,body.kind,JSON.stringify(before),JSON.stringify(after),body.reason,body.applyPositionSalary,user.id,reviewerId]);
  await audit(db,{actorId:user.id,action:`employee.${body.kind}`,entityType:'employee',entityId:employeeId,
    reason:body.reason,details:{progressId:Number(saved.id),kind:body.kind,changes:diffFields(before,after,Object.keys(after)),salaryApplied:body.applyPositionSalary}});
  return {id:Number(saved.id),employeeId,kind:body.kind,fromAssignment:before,toAssignment:after,reason:body.reason,salaryApplied:body.applyPositionSalary,recordedAt:saved.recorded_at};
}

export async function readEmployeeProgress(db,user,filters){
  const args=[filters.kind??null,filters.employeeId??null,filters.search?likePattern(filters.search):null,config.company.timezone];
  const readScope=scopeSql(user,'employees.read','e',args),progressScope=scopeSql(user,'employees.progress.read','e',args);
  const where=`WHERE ${readScope} AND ${progressScope} AND ($1::text IS NULL OR p.kind=$1)
    AND ($2::bigint IS NULL OR e.id=$2)
    AND ($3::text IS NULL OR e.employee_code ILIKE $3 ESCAPE '\\' OR u.full_name ILIKE $3 ESCAPE '\\')`;
  const {rows:[r]}=await db.query(`WITH records AS (
    SELECT p.id,p.employee_id AS "employeeId", e.employee_code AS "employeeCode",u.full_name AS "fullName",
      p.kind,p.from_assignment AS "fromAssignment",p.to_assignment AS "toAssignment",p.reason,
      p.salary_applied AS "salaryApplied",actor.full_name AS "recordedBy",reviewer.full_name AS "approvedBy",
      p.recorded_at AS "recordedAt",to_char(p.recorded_at AT TIME ZONE $4,'YYYY-MM-DD') AS "recordedOn"
    FROM employee_progress p JOIN employees e ON e.id=p.employee_id JOIN users u ON u.id=e.user_id
    JOIN users actor ON actor.id=p.recorded_by_user_id LEFT JOIN users reviewer ON reviewer.id=p.approved_by_user_id
    ${where}
  ), selected AS (
    SELECT * FROM records ORDER BY "recordedAt" DESC,id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}
  )
  SELECT (SELECT count(*)::int FROM records) total,
    COALESCE((SELECT json_agg(selected ORDER BY "recordedAt" DESC,id DESC) FROM selected),'[]'::json) items`,
    [...args,filters.pageSize,pageOffset(filters)]);
  return pageResult(r.items.map(item=>({...item,id:Number(item.id),employeeId:Number(item.employeeId)})),filters,r.total);
}
