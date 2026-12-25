import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditScope} from '../src/api/auditScope.js';
const admin={role:'hr',permissions:['access.manage','employees.manage','organization.manage','attendance.manage','announcements.manage','settlements.manage','payroll_settings.manage','payroll.prepare','payroll.approve','payroll.pay','audit.hr','leave.manage','leave.types.manage','employees.progress.manage','appraisals.configure','training.calls.manage']};
test('the footer is hidden on dashboard, QR, reports and workflow-only screens',()=>{
 for(const prefix of ['/hr','/finance'])for(const suffix of ['', '/', '/qr','/qr/','/payroll/company-costs','/payroll/company-costs/','/approvals','/not-a-page']){
  assert.equal(auditScope(prefix+suffix,admin),null,prefix+suffix);
 }
});
test('editable sections retain the footer in both management workspaces',()=>{
 for(const prefix of ['/hr','/finance']){
  assert.deepEqual(auditScope(prefix+'/settings/payroll',admin),{area:'payroll_settings',label:'Payroll settings'});
  assert.deepEqual(auditScope(prefix+'/settings',admin),{area:'settings',label:'Settings'});
  assert.equal(auditScope(prefix+'/employees/1/profile',admin).area,'employees');
  assert.equal(auditScope(prefix+'/retirement',admin).area,'retirement');
  assert.equal(auditScope(prefix+'/departments/12',admin).area,'departments');
  assert.equal(auditScope(prefix+'/access-management',admin).area,'access');
  assert.equal(auditScope(prefix+'/attendance/',admin).area,'attendance');
  assert.equal(auditScope(prefix+'/payroll',admin).area,'payroll');
 }
});
test('a page must be editable by the current user for its footer to appear',()=>{
 const hr={role:'employee',permissions:['payroll.read','payroll_settings.read','employees.manage','payroll.prepare']};
 const finance={role:'employee',permissions:['employees.read','attendance.read','payroll.read','payroll.approve','payroll_settings.manage']};
 assert.equal(auditScope('/hr/settings/payroll',hr),null);
 assert.equal(auditScope('/hr/employees',hr).area,'employees');
 assert.equal(auditScope('/hr/payroll',hr).area,'payroll');
 assert.equal(auditScope('/finance/retirement',finance),null);
 assert.equal(auditScope('/finance/employees',finance),null);
 assert.equal(auditScope('/finance/attendance',finance),null);
 assert.equal(auditScope('/finance/settings/payroll',finance).area,'payroll_settings');
 assert.equal(auditScope('/finance/payroll',finance).area,'payroll');
 assert.equal(auditScope('/hr/employees',{role:'employee',permissions:[]}),null);
 assert.equal(auditScope('/hr/employees',null),null);
});

test('Training and HCD retains its existing audit area and permissions',()=>{
 const manager={role:'employee',permissions:['training.calls.manage','audit.hr']};
 const viewer={role:'employee',permissions:['training.admin_read']};
 for(const prefix of ['/hr','/finance']){
  assert.deepEqual(auditScope(prefix+'/training',manager),{area:'training',label:'Training and HCD'});
  assert.equal(auditScope(prefix+'/training',viewer),null);
 }
});

test('recent feature audit bars appear in both management workspaces for independently authorized managers',()=>{
 const recent=[
  ['/employees-progress','employees_progress','Employees Progress','employees.progress.manage'],
  ['/leave','leave','Leave','leave.types.manage'],
  ['/leave','leave','Leave','leave.manage'],
  ['/appraisals','appraisals','Performance Appraisal','appraisals.configure'],
  ['/appraisals','appraisals','Performance Appraisal','appraisals.review'],
  ['/appraisals','appraisals','Performance Appraisal','appraisals.approve'],
  ['/training','training','Training and HCD','training.records.manage'],
 ];
 for(const [path,area,label,permission] of recent)for(const prefix of ['/hr','/finance']){
  const manager={role:'employee',permissions:[permission,'audit.hr'],customGrants:[{scopeType:'all',permissions:[permission,'audit.hr']}]};
  assert.deepEqual(auditScope(prefix+path,manager),{area,label});
  assert.equal(auditScope(prefix+path,{role:'employee',permissions:[permission]}),null);
  assert.equal(auditScope(prefix+path,{role:'employee',permissions:['audit.hr']}),null);
 }
 assert.equal(auditScope('/hr/appraisals',{role:'employee',permissions:['appraisals.configure','audit.hr'],customGrants:[{scopeType:'all',permissions:['appraisals.configure']},{scopeType:'departments',permissions:['audit.hr']}]}),null);
 for(const permission of ['employees.status.manage','salary_profiles.manage']){
  assert.equal(auditScope('/hr/employees',{role:'employee',permissions:[permission,'audit.hr']}).area,'employees');
 }
 for(const path of ['/leave','/training','/appraisals','/employees-progress']){
  assert.equal(auditScope('/portal'+path,admin),null);
 }
});

test('Requests footer intersects department-level inbox/type permissions with HR or Finance audit grants',()=>{
 const grant=(permissions,scopeType,departmentIds=[])=>({permissions,scopeType,departmentIds});
 const user=grants=>({role:'employee',customGrants:grants,permissions:[...new Set(grants.flatMap(g=>g.permissions))]});
 const read=grant(['requests.inbox.read'],'departments',[2]),hr=grant(['audit.hr'],'departments',[2]),fin=grant(['audit.finance'],'all');
 for(const u of [user([read,hr]),user([read,fin]),user([grant(['requests.types.manage'],'departments',[2]),hr])])
  for(const prefix of ['/hr','/finance'])assert.deepEqual(auditScope(prefix+'/requests',u),{area:'requests',label:'Requests'});
 for(const u of [user([read]),user([read,grant(['audit.hr'],'departments',[3])]),user([read,grant(['audit.hr'],'employees')]),user([grant(['requests.inbox.read'],'employees'),hr])])
  assert.equal(auditScope('/hr/requests',u),null);
 const a={role:'hr',accessRoles:['admin'],permissions:['requests.inbox.read','audit.hr']};
 assert.deepEqual(auditScope('/hr/requests',a),{area:'requests',label:'Requests'});
});
