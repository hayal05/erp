import {departmentRequestAuditScope,canReadDepartmentRequestAudit,departmentRequestAuditSql} from './departmentRequestAudit.js';
import {requestReportIds} from './departmentRequestReports.js';
import {employeeAuditSql,employeeProgressEventSql} from './employeeAuditScope.js';
import {requestVisibilitySql} from './requestScope.js';
import {scopeSql,permissionScope} from './accessScope.js';
import {AUDIT_RECORDS,canReadAudit,auditChanges} from './auditHistory.js';
import {hasPermission} from './permissions.js';
import {HttpError} from '../middleware/error.js';
import {pageOffset,pageResult} from './sql.js';
const record=(type,entity=AUDIT_RECORDS[type].entity)=>({entity,fields:AUDIT_RECORDS[type].fields,allowed:user=>canReadAudit(user,type)});
const extra=(entity,permission,domains,fields)=>({entity,fields,allowed:user=>hasPermission(user,permission)&&domains.some(p=>hasPermission(user,p))});
const appraisalConfigure=user=>hasPermission(user,'appraisals.configure')&&hasPermission(user,'audit.hr')&&permissionScope(user,'appraisals.configure')===null&&permissionScope(user,'audit.hr')===null;
const letterConfigure=user=>hasPermission(user,'letters.templates.manage')&&hasPermission(user,'audit.hr')&&permissionScope(user,'letters.templates.manage')===null&&permissionScope(user,'audit.hr')===null;
const staffLoanConfigure=user=>hasPermission(user,'staff_loans.types.manage')&&hasPermission(user,'audit.hr')&&permissionScope(user,'staff_loans.types.manage')===null&&permissionScope(user,'audit.hr')===null;
const perDiemConfigure=user=>hasPermission(user,'per_diem.rates.manage')&&hasPermission(user,'audit.hr')&&permissionScope(user,'per_diem.rates.manage')===null&&permissionScope(user,'audit.hr')===null;
const perDiemAuditGrants=user=>[
 ['per_diem.manage','employees.read','audit.hr'],
 ['per_diem.approve','audit.hr'],
 ['per_diem.pay','audit.finance'],
 ['per_diem.settle','audit.finance'],
].filter(ps=>['per_diem.read',...ps].every(p=>hasPermission(user,p)));
const perDiemAuditAllowed=user=>perDiemAuditGrants(user).length>0;
const staffLoanAuditPairs=[['staff_loans.manage','audit.hr'],['staff_loans.approve','audit.hr'],['staff_loans.disburse','audit.finance'],['staff_loans.repay','audit.finance'],['staff_loans.adjust','audit.hr'],['payroll.pay','audit.finance']];
const staffLoanAuditGrants=user=>staffLoanAuditPairs.filter(([p,a])=>hasPermission(user,p)&&hasPermission(user,a)&&hasPermission(user,'staff_loans.read'));
const appraisalReview=user=>hasPermission(user,'audit.hr')&&['appraisals.review','appraisals.approve'].some(p=>hasPermission(user,p));
// Mirror appraisal review/approval read visibility: assignments are private to the
// assigned reviewer and eligible approvers, intersected with HR audit scope.
function appraisalReviewScopeSql(user,args){
 const audit=scopeSql(user,'audit.hr','e',args);
 const visibility=[];
 if(hasPermission(user,'appraisals.review')){
  const scope=scopeSql(user,'appraisals.review','e',args);
  visibility.push(`(aa.reviewer_id=$2 AND e.status='active' AND eu.is_active AND ${scope})`);
 }
 if(hasPermission(user,'appraisals.approve')){
  const scope=scopeSql(user,'appraisals.approve','e',args);
  visibility.push(`(aa.reviewer_id<>$2 AND e.user_id<>$2 AND ${scope} AND EXISTS(SELECT 1 FROM appraisal_reviews r WHERE r.cycle_id=aa.cycle_id AND r.employee_id=aa.employee_id AND r.submitted_at IS NOT NULL))`);
 }
 return `(a.entity_type<>'appraisal_review' OR EXISTS(SELECT 1 FROM appraisal_assignments aa
  JOIN employees e ON e.id=aa.employee_id JOIN users eu ON eu.id=e.user_id JOIN appraisal_cycles ac ON ac.id=aa.cycle_id
  JOIN appraisal_template_publications ap ON ap.template_id=aa.template_id AND ap.version=aa.template_version
  WHERE (aa.cycle_id::text||':'||aa.employee_id::text)=a.entity_id AND ac.opened_at IS NOT NULL AND ${audit} AND (${visibility.join(' OR ')||'FALSE'})))`;
}
const sources={
 department_request:record('department_request'),department_request_type:record('department_request_type'),
 department_request_report:{entity:'report',fields:['report','format','rowCount','analytics'],allowed:user=>canReadDepartmentRequestAudit(user,'department_request')},
 custom_role:record('custom_access_role'),custom_grant:record('custom_access_grant'),retirement:record('retirement_settings'),vacancy:record('vacancy'),application:record('vacancy_application'),
 attachment:record('employee_attachment'),employee:record('employee'),salary:record('salary_profile'),department:record('department'),position:record('position'),
 staff_loan:{entity:'staff_loan',fields:['loanTypeName','principalMinor','repaymentMonths','repaymentStartMonth','status','purpose','remarks','scheduleVersion','schedulePrincipalMinor','scheduleRepaidMinor','disbursedMinor','repaymentMinor','outstandingMinor','payrollMonth','paidOn','paymentMethod'],allowed:user=>staffLoanAuditGrants(user).length>0},
 staff_loan_type:{entity:'staff_loan_type',fields:['name','description','active','version'],allowed:staffLoanConfigure},
 per_diem_rate:{entity:'per_diem_rate',fields:['travelType','destination','dailyRateMinor','currencyCode','description','active','version'],allowed:perDiemConfigure},
 per_diem_report:{entity:'report',fields:['report','format','rowCount','analytics'],allowed:user=>perDiemAuditAllowed(user)||perDiemConfigure(user)},
 per_diem_request:{entity:'per_diem_request',fields:['rateId','rateVersion','travelType','destination','departureDate','returnDate','eligibleDays','configuredRateMinor','dailyRateMinor','totalMinor','status','version','advanceMinor','paidOn','paymentMethod','actualDepartureDate','actualReturnDate','actualEligibleDays','actualTotalMinor','balanceMinor','settlementStatus','settlementDirection','settlementDate'],allowed:perDiemAuditAllowed},
 letter_document:extra('employee_letter','letters.read',['audit.hr'],['kind','status','reference','version']),
 letter_template:{entity:'letter_template',fields:['name','kind','active','version'],allowed:letterConfigure},
 letter_settings:{entity:'letter_settings',fields:['companyName','referencePrefix','version'],allowed:letterConfigure},
 training_call:record('training_call'),training_record:record('training_record'),
 appraisal_template:{entity:'appraisal_template',fields:['name','scope','targetId','version','categoryCount','criterionCount','totalWeight','weightsReady','bracketCount','ratingsReady'],allowed:appraisalConfigure},
 appraisal_cycle:{entity:'appraisal_cycle',fields:['name','kind','startsOn','endsOn','dueOn','count'],allowed:appraisalConfigure},
 appraisal_review:{entity:'appraisal_review',fields:['cycleId','employeeId','version'],allowed:appraisalReview},
 attendance:record('attendance_record'),leave:record('leave_request'),leave_type:record('leave_type'),announcement:record('announcement'),
 payroll:record('payroll_period'),entry:record('payroll_period','payroll_entry'),access:record('access_employee'),
 settlement:record('settlement_period'),calculation:record('payroll_settings'),
 shift:extra('shift','organization.manage',['audit.hr'],['name','startTime','endTime','workDays','graceMinutes']),
 holiday:extra('holiday','organization.manage',['audit.hr'],['name','date']),
 balance:extra('leave_balance','leave.manage',['audit.hr'],['employeeId','leaveTypeId','year','entitledDays','adjustedDays','adjustDays','entitled','adjusted']),
 deduction:extra('deduction_item','deductions.manage',['audit.finance'],['employeeId','kind','name','amountMinor','recurring','enabled']),
 brackets:extra('income_tax_brackets','payroll_settings.read',['audit.hr','audit.finance'],[]),
 tax:extra('other_tax','payroll_settings.read',['audit.hr','audit.finance'],['name','rate','base','enabled']),
 request:extra('change_request','approvals.read',['audit.hr','audit.finance'],['department','requestedBy']),
};
export const AUDIT_AREAS={
 all:Object.keys(sources),requests:['department_request','department_request_type','department_request_report'],per_diem:['per_diem_rate','per_diem_request','per_diem_report'],staff_loans:['staff_loan_type','staff_loan'],letters:['letter_document','letter_template','letter_settings'],training:['training_call','training_record'],retirement:['retirement'],vacancies:['vacancy','application'],employees:['employee','salary','attachment'],departments:['department','position'],attendance:['attendance'],
 employees_progress:['employee'],appraisals:['appraisal_template','appraisal_cycle','appraisal_review'],leave:['leave','balance','leave_type'],announcements:['announcement'],payroll:['payroll','entry','deduction'],
 payroll_settings:['calculation','brackets','tax'],settlements:['settlement'],access:['access','custom_role','custom_grant'],settings:['shift','holiday'],approvals:['request'],
};
// Permission predicates use the same record capabilities as individual history.
// The area is only a filter: choosing another area can never widen access.
export async function loadAuditActivity(db,user,query,{includeSummary=true}={}){
 let selected=(AUDIT_AREAS[query.area]??[]).map(key=>sources[key]).filter(s=>s.allowed(user));
 // Pre-051 schemas cannot contain per diem request events. Keep older
 // migration fixtures and rolling deployments fail-closed without a new join.
 if(selected.some(s=>s.entity==='per_diem_request')){
  const {rows:[r]}=await db.query("SELECT to_regclass('per_diem_requests') IS NOT NULL available");
  if(!r.available)selected=selected.filter(s=>s.entity!=='per_diem_request');
 }
 if(selected.some(s=>s.entity==='department_request'||s.entity==='department_request_type')){
  const {rows:[r]}=await db.query("SELECT to_regclass('department_requests') IS NOT NULL available");
  if(!r.available)selected=selected.filter(s=>s.entity!=='department_request'&&s.entity!=='department_request_type'&&s!==sources.department_request_report);
 }
 if(!selected.length||(query.area==='employees_progress'&&!hasPermission(user,'employees.progress.read')))throw new HttpError(403,'You do not have access to this section audit history','forbidden');
 const roles=hasPermission(user,'access.manage')?['hr','finance']:(user.accessRoles??[]).filter(r=>['hr','finance'].includes(r));
 const args=[selected.map(s=>s.entity),user.id,roles,user.permissions??[]];
 const attendanceScope=scopeSql(user,'attendance.manage','se',args),auditScope=scopeSql(user,'audit.hr','se',args);
 const employeeAudit=employeeAuditSql(user,args),requests=(user.accessRoles??[]).some(r=>['admin','hr','finance'].includes(r))?'(c.requester_id=$2 OR (c.department=ANY($3::text[]) AND c.permission=ANY($4::text[])))':requestVisibilitySql(user,args);
 const areaCondition=query.area==='employees_progress'?`AND ${employeeProgressEventSql('a')}`:'';
 const appraisalCondition=selected.some(s=>s.entity==='appraisal_review')?`AND ${appraisalReviewScopeSql(user,args)}`:'';
 const letterCondition=selected.some(s=>s.entity==='employee_letter')?
  `AND (a.entity_type<>'employee_letter' OR EXISTS(SELECT 1 FROM employee_letters l JOIN employees le ON le.id=l.employee_id WHERE l.id::text=a.entity_id AND ${scopeSql(user,'letters.read','le',args)} AND ${scopeSql(user,'audit.hr','le',args)}))`:'';
 const loanCondition=selected.some(s=>s.entity==='staff_loan')?
  `AND (a.entity_type<>'staff_loan' OR EXISTS(SELECT 1 FROM staff_loans l JOIN employees le ON le.id=l.employee_id WHERE l.id::text=a.entity_id AND ${scopeSql(user,'staff_loans.read','le',args)} AND (${staffLoanAuditGrants(user).map(([p,a])=>`(${scopeSql(user,p,'le',args)} AND ${scopeSql(user,a,'le',args)})`).join(' OR ')})))`:'';
 const perDiemCondition=selected.some(s=>s.entity==='per_diem_request')?
  `AND (a.entity_type<>'per_diem_request' OR EXISTS(SELECT 1 FROM per_diem_requests pd JOIN employees pe ON pe.id=pd.employee_id WHERE pd.id::text=a.entity_id AND ${scopeSql(user,'per_diem.read','pe',args)} AND (${perDiemAuditGrants(user).map(ps=>`(${ps.map(p=>scopeSql(user,p,'pe',args)).join(' AND ')}${ps.includes('per_diem.pay')?" AND a.action='per_diem_request.pay'":ps.includes('per_diem.settle')?" AND a.action IN ('per_diem_request.reconcile','per_diem_request.settle')":''})`).join(' OR ')})))`:'';

 // Only the per diem exports are visible here; a scoped auditor can see
 // their own exports, not another actor's potentially broader report.
 const allPerDiemExports=hasPermission(user,'per_diem.read')&&permissionScope(user,'per_diem.read')===null&&
   ['audit.hr','audit.finance'].some(p=>hasPermission(user,p)&&permissionScope(user,p)===null);
 const requestConditions=['department_request','department_request_type'].filter(type=>selected.some(s=>s.entity===type)).map(type=>departmentRequestAuditSql(user,type,args));
 // The all-area view combines independently authorized report families. A
 // scoped auditor sees only their own exports; company-wide auditors can
 // see all exports for the corresponding report family.
 const exportConditions=[];
 if(selected.includes(sources.per_diem_report))exportConditions.push(`(a.entity_id IN ('per-diem-register','per-diem-activity','per-diem-portfolio','per-diem-expenditure') AND ${allPerDiemExports?'true':'a.actor_user_id=$2'})`);
 if(selected.includes(sources.department_request_report))exportConditions.push(`(a.entity_id IN (${requestReportIds.map(id=>"'"+id+"'").join(',')}) AND ${departmentRequestAuditScope(user,'department_request')===null?'true':'a.actor_user_id=$2'})`);
 const reportCondition=selected.some(s=>s.entity==='report')?
  `AND (a.entity_type<>'report' OR (a.action='report.export' AND (${exportConditions.join(' OR ')||'FALSE'})))`:'';
 const requestCondition=requestConditions.map(p=>' AND '+p).join('');
 const dateConditions=[];
 if(query.from){args.push(query.from);dateConditions.push(`AND a.occurred_at >= ($${args.length}::date::timestamp AT TIME ZONE 'UTC')`);}
 if(query.to){args.push(query.to);dateConditions.push(`AND a.occurred_at < (($${args.length}::date+1)::timestamp AT TIME ZONE 'UTC')`);}
 const cte=`WITH events AS (SELECT a.id,a.action,a.entity_type,a.entity_id,a.occurred_at AS at,u.full_name AS actor,u.username,a.actor_user_id,a.reason,a.details,
 EXISTS(SELECT 1 FROM access_grants g WHERE g.user_id=a.actor_user_id AND g.access_role='admin'
   AND g.granted_at<=a.occurred_at AND (g.revoked_at IS NULL OR g.revoked_at>a.occurred_at)) AS was_admin
 FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id
 WHERE $2::bigint IS NOT NULL AND $3::text[] IS NOT NULL AND $4::text[] IS NOT NULL AND ${employeeAudit} AND a.entity_type=ANY($1::text[]) AND a.action<>'attendance.photo_view' ${areaCondition} ${appraisalCondition} ${letterCondition} ${loanCondition} ${perDiemCondition} ${requestCondition} ${reportCondition} ${dateConditions.join(' ')}
 AND (a.entity_type<>'attendance_record' OR EXISTS(SELECT 1 FROM attendance_records sr JOIN employees se ON se.id=sr.employee_id WHERE sr.id::text=a.entity_id AND ${attendanceScope} AND ${auditScope}))
 AND (a.entity_type<>'change_request' OR EXISTS(SELECT 1 FROM change_requests c WHERE c.id::text=a.entity_id
   AND (${requests}))))`;
 const {rows}=await db.query(`${cte} SELECT * FROM events ORDER BY at DESC,id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,query.pageSize,pageOffset(query)]);
 const items=rows.map(r=>({id:Number(r.id),type:r.entity_type,recordId:r.entity_id,action:r.action,actor:r.actor||'System / not recorded',at:r.at,reason:r.reason,
 // Older balance adjustments stored the numeric before/after pairs at the
 // top level. Present them as field changes without exposing unlisted details.
 changes:auditChanges(r.entity_type==='leave_balance'?{...r.details,changes:{...r.details?.changes,entitled:r.details?.entitled,adjusted:r.details?.adjusted}}:r.details,selected.find(s=>s.entity===r.entity_type).fields)}));
 if(!includeSummary){
  const {rows:[count]}=await db.query(`${cte} SELECT count(*)::int AS total FROM events`,args);
  return pageResult(items,query,count.total);
 }
 const summaryFilter=query.area==='approvals'?'true':"entity_type<>'change_request' AND action<>'vacancy.apply'";
 const {rows:[metadata]}=await db.query(`${cte}, latest_modified AS (
 SELECT * FROM events WHERE ${summaryFilter} AND action !~ '(^|\\.)(approve|pay)$' AND action NOT IN ('staff_loan.disburse','staff_loan.payroll_repayment','staff_loan.direct_repayment','report.export') ORDER BY at DESC,id DESC LIMIT 1
 ) SELECT (SELECT count(*)::int FROM events) AS total,
 (SELECT row_to_json(x) FROM (SELECT CASE WHEN was_admin THEN COALESCE(username,actor) ELSE actor END AS actor,at,entity_type AS type,entity_id AS id FROM latest_modified)x) AS modified,
 COALESCE((SELECT row_to_json(x) FROM (SELECT CASE WHEN e.was_admin THEN COALESCE(e.username,e.actor) ELSE e.actor END AS actor,e.at,e.entity_type AS type,e.entity_id AS id FROM events e JOIN latest_modified m
   ON e.entity_type=m.entity_type AND e.entity_id IS NOT DISTINCT FROM m.entity_id
   WHERE e.action ~ '(^|\\.)approve$' AND (e.at>m.at OR (e.at=m.at AND e.id>m.id))
   ORDER BY e.at DESC,e.id DESC LIMIT 1)x),
 (SELECT row_to_json(x) FROM (SELECT COALESCE(username,actor) AS actor,at,entity_type AS type,entity_id AS id
   FROM latest_modified WHERE was_admin AND entity_type NOT IN ('change_request','appraisal_review','employee_letter','staff_loan','per_diem_request','department_request','department_request_type','report'))x)) AS approved`,args);
 return {...pageResult(items,query,metadata.total),summary:{modified:metadata.modified,approved:metadata.approved}};
}
