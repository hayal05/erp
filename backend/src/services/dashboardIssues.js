import {dashboardIssueDefinitions,dashboardIssueDefinition} from '../../../shared/dashboardIssues.mjs';
import {scopeSql,permissionScope,EMPLOYEE_CHANGE_PERMISSIONS} from './accessScope.js';
import {EMPLOYEE_OPERATIONS} from './employeeActivityScope.js';
import {hasPermission} from './permissions.js';
import {requestVisibilitySql} from './requestScope.js';
import {config} from '../config.js';
import {HttpError} from '../middleware/error.js';
import {pageOffset,pageResult} from './sql.js';

const today='(SELECT today FROM issue_clock)',age='(SELECT retirement_age FROM issue_clock)';
const active=`e.status='active' AND e.start_date<=${today}`;
const employeeFrom='employees e JOIN users u ON u.id=e.user_id';
const employeeFields='e.id AS employee_id,e.employee_code';
const employeePermissions=EMPLOYEE_CHANGE_PERMISSIONS;
const payrollPermissions=['payroll.prepare','payroll.approve','payroll.pay','salary_profiles.manage','payroll_settings.manage','deductions.manage'];
const employeeChangePaths=alias=>`ARRAY['/api/employees/'||${alias}.id::text,'/api/employees/'||${alias}.id::text||'/activate','/api/employees/'||${alias}.id::text||'/deactivate','/api/employees/'||${alias}.id::text||'/suspend','/api/employees/'||${alias}.id::text||'/terminate','/api/employees/'||${alias}.id::text||'/resign','/api/employees/'||${alias}.id::text||'/attachments','/api/employees/'||${alias}.id::text||'/progress']`;
const permissionList=values=>values.map(value=>`'${value}'`).join(','); // fixed server constants
const required={
 incomplete_attendance:['attendance.read'],missing_salary:['employees.read','payroll.read'],
 probation_ended:['employees.read'],retirement_reached:['employees.read'],pending_leave:['leave.read'],
 employee_approvals:['approvals.read'],pending_letters:['letters.read'],unpaid_payroll:['payroll.read'],
 payroll_approvals:['approvals.read'],other_approvals:['approvals.read'],probation_upcoming:['employees.read'],
 retirement_upcoming:['employees.read'],training_upcoming:['training.admin_read'],appraisal_upcoming:['appraisals.read'],
};
const permitted=(user,key)=>hasPermission(user,'dashboard.read')&&required[key]?.every(p=>hasPermission(user,p));
function employeeScope(user,permissions,args,alias='e'){
 return ['dashboard.read',...permissions].map(p=>scopeSql(user,p,alias,args)).join(' AND ');
}
// For restricted dashboards, a visible approval must also be attributable to an employee
// or onboarding department in both the dashboard and approval scopes. Unattributable
// company-wide approvals are deliberately excluded rather than guessing their scope.
function approvalScope(user,args){
 const permissions=['dashboard.read','approvals.read'];
 const scopes=permissions.map(p=>permissionScope(user,p));
 if(scopes.every(s=>s===null))return 'TRUE';
 const scope=employeeScope(user,['approvals.read'],args);
 const employeePaths=[
  `(c.permission IN (${permissionList(employeePermissions)}) AND c.path=ANY(${employeeChangePaths('e')}))`,
  "(c.permission='attendance.manage' AND EXISTS(SELECT 1 FROM attendance_records a WHERE a.employee_id=e.id AND c.path='/api/attendance-records/'||a.id::text))",
  "(c.permission='leave.manage' AND EXISTS(SELECT 1 FROM leave_requests l WHERE l.employee_id=e.id AND c.path=ANY(ARRAY['/api/leave-admin/requests/'||l.id::text||'/approve','/api/leave-admin/requests/'||l.id::text||'/reject'])))",
 ];
 for(const op of EMPLOYEE_OPERATIONS){
  const pathSql=op.pathSql.replaceAll('se.id','e.id');
  const path=op.table?`EXISTS(SELECT 1 FROM ${op.table} sr WHERE sr.employee_id=e.id AND c.path=${pathSql})`:`c.path=${pathSql}${op.body?" AND c.payload_preview->>'employeeId'=e.id::text":''}`;
  employeePaths.push(`(c.permission='${op.permission}' AND ${path})`);
 }
 const department=scopes.filter(Boolean).map(s=>{args.push(s.departmentIds.map(String));return `c.payload_preview->>'departmentId'=ANY($${args.length}::text[])`;}).join(' AND ');
 return `(EXISTS(SELECT 1 FROM employees e WHERE ${scope} AND (${employeePaths.join(' OR ')})) OR (c.permission='employees.manage' AND c.path='/api/employees' AND ${department}))`;
}
function approvalQuery(user,key,args){
 const visibility=requestVisibilitySql(user,args);
 const scope=approvalScope(user,args);
 const employees=`c.permission IN (${permissionList(employeePermissions)})`,payroll=`c.permission IN (${permissionList(payrollPermissions)})`;
 const filter=key==='employee_approvals'?employees:key==='payroll_approvals'?payroll:`NOT (${employees} OR ${payroll})`;
 return `SELECT c.id::text AS id,'Request #'||c.id::text AS name,
   (CASE WHEN c.permission='employees.progress.manage' THEN 'Employee progress' ELSE replace(c.permission,'.',' ') END) AS detail,
   (c.requested_at AT TIME ZONE (SELECT timezone FROM issue_clock))::date::text AS date,NULL::bigint employee_id,NULL::text employee_code,c.id record_id
   FROM change_requests c WHERE c.status='pending' AND ${filter} AND ${visibility} AND ${scope}`;
}
function issueQuery(user,key,args){
 if(!permitted(user,key))return null;
 if(key.endsWith('_approvals'))return approvalQuery(user,key,args);
 const filter=employeeScope(user,required[key],args);
 // Employee rows share the same date boundary and access predicates in count and detail queries.
 const emp=(condition,detail,date='NULL::text')=>`SELECT e.id::text AS id,u.full_name AS name,${detail} AS detail,${date} AS date,${employeeFields},e.id AS record_id FROM ${employeeFrom} WHERE ${active} AND ${filter} AND ${condition}`;
 const probation='(e.start_date+e.probation_days)';
 const retirement=`(e.date_of_birth+make_interval(years=>${age}))::date`;
 switch(key){
  case 'incomplete_attendance':return `SELECT a.id::text id,u.full_name name,'Incomplete'::text detail,a.work_date::text date,${employeeFields},a.id record_id FROM attendance_records a JOIN employees e ON e.id=a.employee_id JOIN users u ON u.id=e.user_id WHERE ${filter} AND a.status='incomplete' AND a.work_date<=${today}`;
  case 'missing_salary':return emp('NOT EXISTS(SELECT 1 FROM salary_profiles sp WHERE sp.employee_id=e.id)',"'No salary profile'");
  case 'probation_ended':return emp(`e.employment_type='intern' AND e.probation_days IS NOT NULL AND ${probation}<=${today}`,"'Intern probation ended'",`${probation}::text`);
  case 'probation_upcoming':return emp(`e.employment_type='intern' AND e.probation_days IS NOT NULL AND ${probation}>${today} AND ${probation}<=${today}+30`,"'Intern probation ends'",`${probation}::text`);
  case 'retirement_reached':return emp(`e.date_of_birth<=${today} AND ${age} IS NOT NULL AND ${retirement}<=${today}`,"'Retirement age reached'",`${retirement}::text`);
  case 'retirement_upcoming':return emp(`e.date_of_birth<=${today} AND ${age} IS NOT NULL AND ${retirement}>${today} AND ${retirement}<=(${today}+INTERVAL '3 months')::date`,"'Retirement date'",`${retirement}::text`);
  case 'pending_leave':return `SELECT l.id::text id,u.full_name name,COALESCE(l.leave_type_name,t.name) AS detail,l.start_date::text date,${employeeFields},l.id record_id FROM leave_requests l JOIN employees e ON e.id=l.employee_id JOIN users u ON u.id=e.user_id JOIN leave_types t ON t.id=l.leave_type_id WHERE ${filter} AND l.status='pending'`;
  case 'pending_letters':return `SELECT l.id::text id,u.full_name name,l.subject detail,(l.submitted_at AT TIME ZONE (SELECT timezone FROM issue_clock))::date::text date,${employeeFields},l.id record_id FROM employee_letters l JOIN employees e ON e.id=l.employee_id JOIN users u ON u.id=e.user_id WHERE ${filter} AND l.status='pending'`;
  case 'unpaid_payroll':{
   // A scoped viewer sees a period only if a payroll entry in that period is visible.
   const unrestricted=['dashboard.read','payroll.read'].every(p=>permissionScope(user,p)===null);
   return `SELECT p.id::text id,to_char(p.period_month,'YYYY-MM') name,(CASE WHEN p.status='draft' THEN 'Draft' ELSE 'Approved — awaiting payment' END) detail,p.period_month::text date,NULL::bigint employee_id,NULL::text employee_code,p.id record_id FROM payroll_periods p WHERE p.status IN ('draft','approved') AND ${unrestricted?'TRUE':`EXISTS(SELECT 1 FROM payroll_entries pe JOIN employees e ON e.id=pe.employee_id WHERE pe.period_id=p.id AND ${filter})`}`;
  }
  case 'training_upcoming':return `SELECT c.id::text id,c.title name,c.provider detail,c.start_on::text date,NULL::bigint employee_id,NULL::text employee_code,c.id record_id FROM training_calls c WHERE c.status IN ('open','closed') AND c.published_at IS NOT NULL AND c.start_on BETWEEN ${today} AND ${today}+30 AND EXISTS(SELECT 1 FROM training_call_recipients t JOIN employees e ON e.id=t.employee_id JOIN training_records r ON r.call_id=t.call_id AND r.employee_id=e.id WHERE t.call_id=c.id AND e.status='active' AND r.status IN ('nominated','in_progress') AND ${filter})`;
  case 'appraisal_upcoming':return `SELECT c.id::text||':'||e.id::text id,u.full_name name,c.name detail,c.due_on::text date,${employeeFields},c.id record_id FROM appraisal_assignments a JOIN appraisal_cycles c ON c.id=a.cycle_id JOIN employees e ON e.id=a.employee_id JOIN users u ON u.id=e.user_id LEFT JOIN appraisal_reviews r ON r.cycle_id=a.cycle_id AND r.employee_id=a.employee_id WHERE ${filter} AND ${active} AND c.opened_at IS NOT NULL AND c.due_on BETWEEN ${today} AND ${today}+30 AND r.approved_at IS NULL`;
  default:throw new Error('Unknown dashboard issue');
 }
}
const clockCte='WITH issue_clock AS (SELECT $1::date today,$2::int retirement_age,$3::text timezone)';
async function issueContext(db,now){
 const {rows:[r]}=await db.query("SELECT to_char(COALESCE($2::timestamptz,now()) AT TIME ZONE $1,'YYYY-MM-DD') AS today,(SELECT retirement_age FROM retirement_settings WHERE id=1) AS retirement_age",[config.company.timezone,now]);
 return {date:r.today,retirementAge:r.retirement_age,args:[r.today,r.retirement_age,config.company.timezone]};
}
export async function loadDashboardIssues(db,{user,now=null}={}){
 const {date,retirementAge,args}=await issueContext(db,now);
 const visible=dashboardIssueDefinitions.filter(d=>permitted(user,d.key));
 const selects=visible.map(d=>`SELECT '${d.key}' AS key,count(*)::int AS count FROM (${issueQuery(user,d.key,args)}) entries`);
 const counts=selects.length?Object.fromEntries((await db.query(`${clockCte} ${selects.join(' UNION ALL ')}`,args)).rows.map(r=>[r.key,r.count])):{};
 return {date,issues:visible.map(d=>({...d,count:d.key.startsWith('retirement_')&&retirementAge==null?null:counts[d.key]}))};
}
export async function loadDashboardIssueRecords(db,key,q,{user,now=null}={}){
 const definition=dashboardIssueDefinition(key);
 if(!definition)throw new HttpError(404,'Issue not found','not_found');
 if(!permitted(user,key))throw new HttpError(403,'This dashboard issue is not available to your role','forbidden');
 const {date,retirementAge,args}=await issueContext(db,now);
 const sql=issueQuery(user,key,args);
 const {rows:[result]}=await db.query(`${clockCte}, eligible AS (${sql}), selected AS (SELECT * FROM eligible ORDER BY date NULLS LAST,id LIMIT $${args.length+1} OFFSET $${args.length+2}) SELECT (SELECT count(*)::int FROM eligible) AS total,COALESCE((SELECT json_agg(selected ORDER BY date NULLS LAST,id) FROM selected),'[]'::json) AS items`,[...args,q.pageSize,pageOffset(q)]);
 return {...pageResult(result.items.map(r=>({id:r.id,name:r.name,detail:r.detail,date:r.date,employeeId:r.employee_id==null?null:Number(r.employee_id),employeeCode:r.employee_code,recordId:Number(r.record_id)})),q,result.total),date,unavailable:key.startsWith('retirement_')&&retirementAge==null,issue:definition};
}
