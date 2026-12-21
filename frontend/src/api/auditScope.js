import {allowed} from './workspaces.js';
const companyHrAudit=user=>allowed(user,'audit.hr')&&(
 (user.accessRoles??[]).some(role=>role==='admin'||role==='hr') ||
 (user.customGrants??[]).some(grant=>grant.scopeType==='all'&&grant.permissions?.includes('audit.hr'))
);
export function auditScope(pathname,user){
 const path=pathname.replace(/^\/(hr|finance)(?=\/|$)/,'').replace(/\/+$/,'');
 // Reports and workflow-only screens do not have an editable-record footer.
 if(path==='/payroll/company-costs'||path.startsWith('/payroll/company-costs/'))return null;
 // Recent sections have independent activity and audit permissions.
 const recent=[
  ['/staff-loans','staff_loans','Staff Loans',['staff_loans.manage','staff_loans.types.manage']],
  ['/letters','letters','Letters',['letters.manage','letters.approve','letters.templates.manage']],
  ['/employees-progress','employees_progress','Employees Progress',['employees.progress.manage']],
  ['/leave','leave','Leave',['leave.manage','leave.types.manage']],
  ['/training','training','Training and HCD',['training.calls.manage','training.records.manage']],
  ['/appraisals','appraisals','Performance Appraisal',['appraisals.configure','appraisals.review','appraisals.approve']],
 ];
 const match=recent.find(([prefix])=>path===prefix||path.startsWith(prefix+'/'));
 if(match)return allowed(user,'audit.hr')&&match[3].some(p=>allowed(user,p)&&(!['appraisals.configure','letters.templates.manage','staff_loans.types.manage'].includes(p)||companyHrAudit(user)))?{area:match[1],label:match[2]}:null;
 const scopes=[['/retirement','retirement','Retirement',['employees.manage']],['/vacancies','vacancies','Internal vacancies',['vacancies.manage','vacancies.review']],['/settings/payroll','payroll_settings','Payroll settings',['payroll_settings.manage']],
 ['/employees','employees','Employees',['employees.manage','employees.status.manage','salary_profiles.manage']],['/departments','departments','Departments',['organization.manage']],
 ['/attendance','attendance','Attendance',['attendance.manage']],['/announcements','announcements','Announcements',['announcements.manage']],
 ['/settlements','settlements','Settlements',['settlements.manage']],['/access-management','access','Access Management',['access.manage']],
 ['/payroll','payroll','Payroll',['payroll.prepare','payroll.approve','payroll.pay']],['/settings','settings','Settings',['organization.manage']]];
 const scope=scopes.find(([prefix])=>path===prefix||path.startsWith(prefix+'/'));
 return scope&&scope[3].some(permission=>allowed(user,permission))?{area:scope[1],label:scope[2]}:null;
}
export const auditLabel=s=>String(s??'').replaceAll('_',' ').replaceAll('.',' ').replace(/([a-z])([A-Z])/g,'$1 $2');
