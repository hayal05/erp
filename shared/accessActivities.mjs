// Fixed activity identifiers. Role names never imply powers; access.manage is never delegable.
export const ACTIVITY_GROUPS=[
 ['People',[['employees.read','View employee profiles, photo previews, incoming/outgoing attachments and retirement'],['employees.manage','Manage employee personal/family data, internship probation, profiles and attachments (retirement age with All employees scope)'],['employees.photos.manage','Upload or replace employee profile photos'],['employees.status.manage','Suspend, terminate, resign and reactivate employees'],['salary_profiles.manage','Manage salary profiles, allowances and benefits']]],
 ['Employees Progress',[['employees.progress.read','View employee progress history'],['employees.progress.manage','Record promotions, demotions and lateral transfers (including optional position salary)']]],
 ['Letters',[['letters.read','View employee letters and download issued documents'],['letters.manage','Generate, edit and submit employee letters'],['letters.approve','Review and officially issue letters'],['letters.templates.manage','Configure letter templates and letterhead (All employees scope)']]],
 ['Attendance',[['attendance.read','View attendance and selfies'],['attendance.manage','Correct attendance'],['attendance.qr.read','View QR attendance'],['attendance.qr','Generate QR codes'],['attendance.qr.lock','Lock and unlock own QR screen']]],
 ['Organization',[['organization.read','View scoped departments and shared schedules'],['organization.manage','Manage departments and codes, positions, job grades, allowances, benefits, holidays and schedules']]],
 ['Leave',[['leave.read','View leave'],['leave.manage','Review leave and adjust balances'],['leave.types.manage','Configure leave types and default days (All employees scope)']]],
 ['Staff Loans',[['staff_loans.read','View staff loans and repayment schedules'],['staff_loans.manage','Register, edit, submit and cancel unapproved staff loan drafts'],['staff_loans.approve','Independently approve, reject or cancel approved staff loans'],['staff_loans.disburse','Record confirmed staff loan disbursement'],['staff_loans.repay','Record confirmed direct staff loan repayments'],['staff_loans.adjust','Pause, resume and reschedule staff loans (HR review)'],['staff_loans.types.manage','Configure staff loan types (All employees scope)']]],
 ['Requests',[['requests.inbox.read','View incoming requests, reports and exports for the receiving departments'],['requests.inbox.manage','Handle incoming requests, comments and attachments for the receiving departments'],['requests.types.manage','Configure request types for the receiving departments']]],
 ['Per Diem Management',[['per_diem.read','View per diem records and configured rates'],['per_diem.manage','Register and manage employee travel requests'],['per_diem.approve','Independently review per diem requests'],['per_diem.rates.manage','Configure destination-based per diem rates (All employees scope)'],['per_diem.rates.override','Authorize an individual request rate override with a reason'],['per_diem.pay','Record confirmed per diem payments'],['per_diem.settle','Reconcile per diem advances and final settlements']]],
 ['Payroll',[['payroll.read','View payroll'],['payroll.prepare','Edit payroll entries (generate and regenerate with All employees scope)'],['payroll.approve','Submit payroll approval'],['payroll.pay','Record payroll payment'],['payroll_settings.read','View shared payroll settings'],['payroll_settings.manage','Change payroll settings'],['deductions.read','View deductions'],['deductions.manage','Manage deductions'],['company_costs.read','View company costs'],['settlements.read','View settlements'],['settlements.manage','Record settlements']]],
 ['Communication',[['announcements.admin_read','View shared company announcements'],['announcements.manage','Manage announcements']]],
 ['Internal Vacancies',[['vacancies.admin_read','View internal vacancies and application counts'],['vacancies.manage','Post and edit vacancies'],['vacancies.applications.read','View applications and candidate profiles (employee records and attachments require separate employee read access)'],['vacancies.review','Shortlist, select or reject applicants']]],
 ['Training and HCD',[['training.admin_read','View training calls and records'],['training.calls.manage','Manage targeted training calls and nominate selected employees (All employees scope)'],['training.records.manage','Manage employee training nominations and completion records']]],
 ['Performance Appraisal',[['appraisals.read','View appraisals'],['appraisals.configure','Configure appraisal templates and cycles'],['appraisals.review','Review appraisals'],['appraisals.approve','Approve appraisals']]],
 ['Review and reports',[['dashboard.read','View dashboard and Essential Issues for permitted employees and activities'],['approvals.read','View permitted approval requests'],['changes.hr.approve','Approve another person’s permitted HR changes'],['changes.finance.approve','Approve another person’s permitted Finance changes'],['audit.hr','View permitted HR audit records'],['audit.finance','View permitted Finance audit records'],['access.read','View access assignments']]]
];
export const ACTIVITY_IDS=ACTIVITY_GROUPS.flatMap(([,items])=>items.map(([id])=>id));
export const DEPARTMENT_ONLY_ACTIVITIES=['requests.inbox.read','requests.inbox.manage','requests.types.manage'];
export const SCOPED_ACTIVITIES=[...DEPARTMENT_ONLY_ACTIVITIES,'per_diem.read','per_diem.manage','per_diem.approve','per_diem.rates.override','per_diem.pay','per_diem.settle','staff_loans.read','staff_loans.manage','staff_loans.approve','staff_loans.disburse','staff_loans.repay','staff_loans.adjust','letters.read','letters.manage','letters.approve','employees.status.manage','employees.progress.read','employees.progress.manage','training.admin_read','training.records.manage','appraisals.read','appraisals.review','appraisals.approve','announcements.admin_read','salary_profiles.manage','leave.read','leave.manage','deductions.read','deductions.manage','payroll.read','payroll.prepare','company_costs.read','dashboard.read','access.read','organization.read','payroll_settings.read','vacancies.read','vacancies.admin_read','vacancies.applications.read','vacancies.review','changes.finance.approve','audit.finance','employees.manage','employees.photos.manage','employees.read','attendance.read','attendance.manage','attendance.qr.read','attendance.qr','attendance.qr.lock','approvals.read','changes.hr.approve','audit.hr'];
export const ACTIVITY_DEPENDENCIES={
 'requests.inbox.manage':['requests.inbox.read'],
 'per_diem.rates.manage':['per_diem.read','audit.hr','approvals.read'],
 'per_diem.manage':['per_diem.read','employees.read','audit.hr'],
 'per_diem.approve':['per_diem.read','audit.hr'],
 'per_diem.rates.override':['per_diem.manage','audit.hr'],
 'per_diem.pay':['per_diem.read','audit.finance'],
 'per_diem.settle':['per_diem.read','audit.finance'],
 'staff_loans.types.manage':['staff_loans.read','audit.hr','approvals.read'],
 'staff_loans.manage':['staff_loans.read','employees.read','audit.hr'],
 'staff_loans.approve':['staff_loans.read','audit.hr'],
 'staff_loans.disburse':['staff_loans.read','audit.finance'],
 'staff_loans.repay':['staff_loans.read','audit.finance'],
 'staff_loans.adjust':['staff_loans.read','audit.hr','approvals.read'],
 'letters.manage':['letters.read','employees.read','audit.hr'],
 'letters.approve':['letters.read','audit.hr'],
 'letters.templates.manage':['audit.hr'],
 'training.calls.manage':['training.admin_read','audit.hr','approvals.read'],
 'training.records.manage':['training.admin_read','employees.read','audit.hr','approvals.read'],
 'appraisals.configure':['appraisals.read'],
 'appraisals.review':['appraisals.read'],
 'appraisals.approve':['appraisals.read'],
 'leave.read':['employees.read','organization.read'],
 'deductions.read':['employees.read','payroll_settings.read'],
 'payroll.read':['employees.read'],
 'company_costs.read':['payroll.read'],
 'vacancies.admin_read':['vacancies.read'],
 'employees.manage':['employees.read','audit.hr','approvals.read'],
 'employees.photos.manage':['employees.read','audit.hr','approvals.read'],
 'employees.status.manage':['employees.read','audit.hr','approvals.read'],
 'employees.progress.read':['employees.read'],
 'employees.progress.manage':['employees.progress.read','audit.hr','approvals.read'],
 'leave.types.manage':['leave.read','audit.hr','approvals.read'],
 'salary_profiles.manage':['payroll.read','employees.read','payroll_settings.read','audit.hr','approvals.read'],
 'organization.manage':['organization.read','audit.hr','approvals.read'],
 'attendance.manage':['attendance.read','audit.hr','approvals.read'],
 'attendance.qr':['attendance.qr.read'],'attendance.qr.lock':['attendance.qr.read'],
 'leave.manage':['leave.read','employees.read','organization.read','audit.hr','approvals.read'],
 'payroll.prepare':['payroll.read','audit.hr','approvals.read'],
 'payroll.approve':['payroll.read','audit.finance','approvals.read'],
 'payroll.pay':['payroll.read','audit.finance','approvals.read'],
 'payroll_settings.manage':['payroll_settings.read','audit.finance','approvals.read'],
 'deductions.manage':['deductions.read','employees.read','audit.finance','approvals.read'],
 'settlements.manage':['settlements.read','audit.finance','approvals.read'],
 'vacancies.manage':['vacancies.admin_read','vacancies.read','organization.read','audit.hr','approvals.read'],
 'vacancies.applications.read':['vacancies.admin_read'],
 'vacancies.review':['vacancies.applications.read','audit.hr','approvals.read'],
 'announcements.manage':['announcements.admin_read','announcements.read','audit.hr','approvals.read'],
 'changes.hr.approve':['approvals.read'],'changes.finance.approve':['approvals.read']
};
export function expandActivities(ids){const out=new Set(ids);for(const id of out)for(const required of ACTIVITY_DEPENDENCIES[id]??[])out.add(required);return [...out].sort();}

// Scope applies to each selected activity. Unsupported company-wide operations never
// inherit a department grant, nor do their implicit dependencies survive on their own.
export function activityScopePlan(activities,scopeType='all'){
 const included=scopeType==='all'?activities:activities.filter(id=>expandActivities([id]).every(p=>SCOPED_ACTIVITIES.includes(p)&&(scopeType!=='employees'||!DEPARTMENT_ONLY_ACTIVITIES.includes(p))));
 return {permissions:expandActivities(included),excluded:activities.filter(id=>!included.includes(id))};
}
