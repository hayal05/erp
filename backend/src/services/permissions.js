// Access roles are additional server-loaded grants, not employee identities or request-body roles.
// Task 2 will populate user.accessRoles from persisted grants on every authenticated request.
export const ACCESS_ROLES = Object.freeze(['hr', 'finance', 'admin']);
export const PERMISSIONS = Object.freeze([
  'attendance.qr.lock','changes.hr.approve','changes.finance.approve',
  'vacancies.read','vacancies.admin_read','vacancies.manage','vacancies.applications.read','vacancies.review',
  'training.admin_read','training.calls.manage','training.records.manage',
  'letters.read','letters.manage','letters.approve','letters.templates.manage',
  'staff_loans.read','staff_loans.manage','staff_loans.approve','staff_loans.disburse','staff_loans.repay','staff_loans.adjust','staff_loans.types.manage',
  'per_diem.read','per_diem.manage','per_diem.approve','per_diem.rates.manage','per_diem.rates.override','per_diem.pay','per_diem.settle',
  'requests.inbox.read','requests.inbox.manage','requests.types.manage',
  'dashboard.read','organization.read','attendance.qr.read','announcements.admin_read','settlements.read','access.read',
  'self.profile', 'self.attendance', 'self.leave', 'self.payslips',
  'employees.read', 'employees.manage', 'employees.photos.manage', 'employees.status.manage', 'employees.progress.read', 'employees.progress.manage', 'organization.manage', 'salary_profiles.manage',
  'attendance.read', 'attendance.manage', 'attendance.qr', 'leave.read', 'leave.manage', 'leave.types.manage',
  'announcements.read', 'announcements.manage', 'payroll.read', 'payroll.prepare',
  'payroll.approve', 'payroll.pay', 'payroll_settings.read', 'payroll_settings.manage',
  'deductions.read', 'deductions.manage', 'company_costs.read', 'settlements.manage',
  'appraisals.read', 'appraisals.configure', 'appraisals.review', 'appraisals.approve',
  'approvals.read', 'access.manage', 'audit.hr', 'audit.finance', 'audit.access',
]);
const employeePermissions = Object.freeze(['self.profile', 'self.attendance', 'self.leave', 'self.payslips', 'announcements.read', 'vacancies.read']);
const sharedManagementReads=['vacancies.read','vacancies.admin_read','dashboard.read','organization.read','attendance.qr.read','announcements.admin_read','company_costs.read','settlements.read','access.read','appraisals.read'];
const hrPermissions = Object.freeze([
  'attendance.qr.lock','changes.hr.approve',...sharedManagementReads, 'vacancies.manage', 'vacancies.applications.read', 'vacancies.review', 'training.admin_read','training.calls.manage','training.records.manage',
  'letters.read','letters.manage','letters.approve','letters.templates.manage',
  'staff_loans.read','staff_loans.manage','staff_loans.approve','staff_loans.adjust','staff_loans.types.manage',
  'per_diem.read','per_diem.manage','per_diem.approve','per_diem.rates.manage','per_diem.rates.override',
  'employees.read', 'employees.manage', 'employees.photos.manage', 'employees.status.manage', 'employees.progress.read', 'employees.progress.manage', 'organization.manage', 'salary_profiles.manage',
  'attendance.read', 'attendance.manage', 'attendance.qr', 'leave.read', 'leave.manage', 'leave.types.manage',
  'announcements.read', 'announcements.manage', 'payroll.read', 'payroll.prepare',
  'payroll_settings.read', 'deductions.read', 'audit.hr', 'approvals.read',
  'appraisals.configure', 'appraisals.review', 'appraisals.approve',
]);
const financePermissions = Object.freeze([
  'changes.finance.approve',...sharedManagementReads,'staff_loans.read','staff_loans.disburse','staff_loans.repay',
  'per_diem.read','per_diem.pay','per_diem.settle',
  'employees.read', 'attendance.read', 'leave.read', 'announcements.read', 'payroll.read',
  'payroll.approve', 'payroll.pay', 'payroll_settings.read', 'payroll_settings.manage',
  'deductions.read', 'deductions.manage', 'company_costs.read', 'settlements.manage', 'audit.finance', 'approvals.read',
]);
export const ROLE_PERMISSIONS = Object.freeze({
  hr: hrPermissions, finance: financePermissions,
  // Admin may manage all business areas. Self-service still requires an employee identity.
  admin: Object.freeze(PERMISSIONS.filter(p => !p.startsWith('self.'))),
});
export function permissionsFor(user) {
  if (!user || !['employee', 'hr'].includes(user.role)) return [];
  const result = new Set(user.role === 'employee' ? employeePermissions : []);
  for (const role of Array.isArray(user.accessRoles) ? user.accessRoles : []) {
    if (!ACCESS_ROLES.includes(role)) continue;
    for (const permission of ROLE_PERMISSIONS[role]) result.add(permission);
  }
  for(const grant of user.customGrants??[])for(const permission of grant.permissions??[])if(PERMISSIONS.includes(permission)&&permission!=='access.manage'&&permission!=='audit.access'&&!permission.startsWith('self.'))result.add(permission);
  return [...result].sort();
}
export const hasPermission = (user, permission) => PERMISSIONS.includes(permission) && permissionsFor(user).includes(permission);
