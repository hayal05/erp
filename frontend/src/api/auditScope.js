import {allowed} from './workspaces.js';
const companyHrAudit=user=>allowed(user,'audit.hr')&&(
 (user.accessRoles??[]).some(role=>role==='admin'||role==='hr') ||
 (user.customGrants??[]).some(grant=>grant.scopeType==='all'&&grant.permissions?.includes('audit.hr'))
);
// Keep the Requests footer on the same receiving-department intersection as
// the server. Employee-scoped audit grants do not cover a whole department.
function receivingScope(user,permission){
 if(!allowed(user,permission))return [];
 const builtIn={'audit.hr':['admin','hr'],'audit.finance':['admin','finance'],'requests.inbox.read':['admin'],'requests.types.manage':['admin']};
 if((user.accessRoles??[]).some(role=>builtIn[permission]?.includes(role)))return null;
 const grants=(user.customGrants??[]).filter(g=>g.permissions?.includes(permission));
 if(grants.some(g=>g.scopeType==='all'))return null;
 return [...new Set(grants.filter(g=>g.scopeType==='departments').flatMap(g=>g.departmentIds??[]).map(Number))];
}
function requestsAudit(user){
 const hr=receivingScope(user,'audit.hr'),finance=receivingScope(user,'audit.finance');
 const audit=hr===null||finance===null?null:[...hr,...finance];
 return ['requests.inbox.read','requests.types.manage'].some(permission=>{
   const read=receivingScope(user,permission);
   return read===null?(audit===null||audit.length>0):audit===null?read.length>0:read.some(id=>audit.includes(id));
 });
}
export function auditScope(pathname,user){
 const path=pathname.replace(/^\/(hr|finance)(?=\/|$)/,'').replace(/\/+$/,'');
 // Reports and workflow-only screens do not have an editable-record footer.
 if(path==='/payroll/company-costs'||path.startsWith('/payroll/company-costs/'))return null;
 if(path==='/requests'||path.startsWith('/requests/'))return requestsAudit(user)?{area:'requests',label:'Requests'}:null;
 // Recent sections have independent activity and audit permissions.
 if(path==='/per-diem'||path.startsWith('/per-diem/')){
  const registrar=allowed(user,'per_diem.manage')&&allowed(user,'employees.read');
  const rates=allowed(user,'per_diem.rates.manage')&&companyHrAudit(user);
  const hr=allowed(user,'audit.hr')&&(registrar||rates||allowed(user,'per_diem.approve'));
  const finance=allowed(user,'audit.finance')&&(allowed(user,'per_diem.pay')||allowed(user,'per_diem.settle'));
  return allowed(user,'per_diem.read')&&(hr||finance)?{area:'per_diem',label:'Per Diem Management'}:null;
 }
 if(path==='/staff-loans'||path.startsWith('/staff-loans/')){
  const hr=allowed(user,'audit.hr')&&(allowed(user,'staff_loans.manage')||allowed(user,'staff_loans.approve')||allowed(user,'staff_loans.adjust')||(allowed(user,'staff_loans.types.manage')&&companyHrAudit(user)));
  const finance=(allowed(user,'staff_loans.disburse')||allowed(user,'staff_loans.repay')||allowed(user,'payroll.pay'))&&allowed(user,'audit.finance');
  return allowed(user,'staff_loans.read')&&(hr||finance)?{area:'staff_loans',label:'Staff Loans'}:null;
 }
 const recent=[
  ['/letters','letters','Letters',['letters.manage','letters.approve','letters.templates.manage']],
  ['/employees-progress','employees_progress','Employees Progress',['employees.progress.manage']],
  ['/leave','leave','Leave',['leave.manage','leave.types.manage']],
  ['/training','training','Training and HCD',['training.calls.manage','training.records.manage']],
  ['/appraisals','appraisals','Performance Appraisal',['appraisals.configure','appraisals.review','appraisals.approve']],
 ];
 const match=recent.find(([prefix])=>path===prefix||path.startsWith(prefix+'/'));
 if(match)return allowed(user,'audit.hr')&&match[3].some(p=>allowed(user,p)&&(!['appraisals.configure','letters.templates.manage'].includes(p)||companyHrAudit(user)))?{area:match[1],label:match[2]}:null;
 const scopes=[['/retirement','retirement','Retirement',['employees.manage']],['/vacancies','vacancies','Internal vacancies',['vacancies.manage','vacancies.review']],['/settings/payroll','payroll_settings','Payroll settings',['payroll_settings.manage']],
 ['/employees','employees','Employees',['employees.manage','employees.photos.manage','employees.status.manage','salary_profiles.manage']],['/departments','departments','Departments',['organization.manage']],
 ['/attendance','attendance','Attendance',['attendance.manage']],['/announcements','announcements','Announcements',['announcements.manage']],
 ['/settlements','settlements','Settlements',['settlements.manage']],['/access-management','access','Access Management',['access.manage']],
 ['/payroll','payroll','Payroll',['payroll.prepare','payroll.approve','payroll.pay']],['/settings','settings','Settings',['organization.manage']]];
 const scope=scopes.find(([prefix])=>path===prefix||path.startsWith(prefix+'/'));
 return scope&&scope[3].some(permission=>allowed(user,permission))?{area:scope[1],label:scope[2]}:null;
}
export const auditLabel=s=>String(s??'').replaceAll('_',' ').replaceAll('.',' ').replace(/([a-z])([A-Z])/g,'$1 $2');
