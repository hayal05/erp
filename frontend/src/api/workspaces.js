// Presentation checks mirror server-provided capabilities; the API remains authoritative.
export function allowed(user,permission){
 if(typeof permission!=='string')return false;
 if(!['hr','employee'].includes(user?.role))return false;
 if(Array.isArray(user?.permissions))return user.permissions.includes(permission);
 return user?.role==='hr'&&!permission.startsWith('self.'); // older session response during rollout
}
export const isAdmin=user=>allowed(user,'access.manage');
export const canUseWorkspace=(user,area)=>area==='portal'?user?.role==='employee'
 :area==='finance'?allowed(user,'payroll.approve'):area==='hr'?(isAdmin(user)||allowed(user,'employees.manage')||!!user?.customGrants?.some(g=>g.permissions?.length)):false;
export function workspaceOptions(user){
 return [canUseWorkspace(user,'portal')&&{key:'portal',label:'My employee portal',to:'/portal'},
  canUseWorkspace(user,'hr')&&{key:'hr',label:isAdmin(user)?'Admin workspace':user?.customGrants?.length?'Management workspace':'HR workspace',to:'/hr'},
  canUseWorkspace(user,'finance')&&{key:'finance',label:'Finance workspace',to:'/finance'}].filter(Boolean);
}
export const workspaceArea=pathname=>pathname==='/finance'||pathname.startsWith('/finance/')?'finance':'hr';
export const workspacePath=(path,pathname)=>workspaceArea(pathname)==='finance'?path.replace(/^\/hr(?=\/|$)/,'/finance'):path;
const HR_PATHS=[['/hr/per-diem','per_diem.read'],['/hr/staff-loans','staff_loans.read'],['/hr/training','training.admin_read'],['/hr/appraisals','appraisals.read'],['/hr/retirement','employees.read'],['/hr/vacancies','vacancies.admin_read'],['/hr/approvals','approvals.read'],['/hr/access-management','access.read'],['/hr/payroll/company-costs','company_costs.read'],['/hr/settings/payroll','payroll_settings.read'],
 ['/hr/employees','employees.read'],['/hr/departments','organization.read'],['/hr/attendance','attendance.read'],['/hr/qr','attendance.qr.read'],
 ['/hr/leave','leave.read'],['/hr/payroll','payroll.read'],['/hr/settlements','settlements.read'],['/hr/announcements','announcements.admin_read'],['/hr/settings','organization.read']];
export function canOpenPath(user,path){
 if(path==='/portal'||path.startsWith('/portal/'))return canUseWorkspace(user,'portal');
 const area=workspaceArea(path);if(!canUseWorkspace(user,area))return false;
 const normalized=path.replace(/^\/finance(?=\/|$)/,'/hr');
 if(normalized==='/hr'||normalized==='/hr/')return true;
 // Requests are shared self-service in every workspace the user can already use.
 if(normalized==='/hr/requests'||normalized.startsWith('/hr/requests/'))return true;
 if(normalized==='/hr/reports'||normalized.startsWith('/hr/reports/'))return ['requests.inbox.read','per_diem.read','attendance.read','employees.read','leave.read','payroll.read','company_costs.read','settlements.read','access.manage','approvals.read','audit.hr','audit.finance','audit.access','vacancies.admin_read','vacancies.review','announcements.admin_read','appraisals.read'].some(permission=>allowed(user,permission));
 if(normalized==='/hr/letters'||normalized.startsWith('/hr/letters/'))return allowed(user,'letters.read')||allowed(user,'letters.templates.manage');
 if(normalized==='/hr/employees-progress'||normalized.startsWith('/hr/employees-progress/'))return allowed(user,'employees.progress.read');
 const match=HR_PATHS.find(([prefix])=>normalized===prefix||normalized.startsWith(prefix+'/'));
 return !!match&&allowed(user,match[1]);
}
