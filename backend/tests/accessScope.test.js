import {test} from 'node:test';
import assert from 'node:assert/strict';
import {permissionsFor} from '../src/services/permissions.js';
import {permissionScope,scopeSql} from '../src/services/accessScope.js';
import {expandActivities,SCOPED_ACTIVITIES} from '../../shared/accessActivities.mjs';
test('scope unions are per activity, and a broader read grant does not broaden correction rights',()=>{
 const u={role:'employee',accessRoles:[],customGrants:[{scopeType:'all',permissions:['attendance.read']},{scopeType:'departments',departmentIds:[2],employeeIds:[],permissions:['attendance.manage']},{scopeType:'employees',departmentIds:[],employeeIds:[9],permissions:['attendance.manage']}]};
 assert.equal(permissionScope(u,'attendance.read'),null);assert.deepEqual(permissionScope(u,'attendance.manage'),{departmentIds:[2],employeeIds:[9]});
 const params=['initial'];assert.equal(scopeSql(u,'attendance.manage','e',params),'(e.department_id=ANY($2::bigint[]) OR e.id=ANY($3::bigint[]))');assert.deepEqual(params,['initial',[2],[9]]);
 assert.equal(permissionScope({...u,accessRoles:['hr']},'attendance.manage'),null);
});
test('required activities expand transitively while protected Admin rights cannot come from custom grants',()=>{
 assert.ok(expandActivities(['employees.manage']).every(p=>SCOPED_ACTIVITIES.includes(p)));
 const permissions=expandActivities(['attendance.manage']);for(const p of ['attendance.read','audit.hr','approvals.read'])assert.ok(permissions.includes(p));assert.ok(permissions.every(p=>SCOPED_ACTIVITIES.includes(p)));
 const u={role:'employee',customGrants:[{permissions:['access.manage','audit.access','attendance.read','*']}]};assert.ok(permissionsFor(u).includes('attendance.read'));assert.ok(!permissionsFor(u).includes('access.manage'));assert.ok(!permissionsFor(u).includes('audit.access'));assert.ok(!permissionsFor(u).includes('*'));
});

test('mixed roles preserve scoped activities without carrying company-wide rights or implicit dependencies',async()=>{
 const {activityScopePlan}=await import('../../shared/accessActivities.mjs');
 const selected=['employees.manage','payroll_settings.manage','payroll.pay'];
 const scoped=activityScopePlan(selected,'departments');assert.deepEqual(scoped.permissions,expandActivities(['employees.manage']));assert.deepEqual(scoped.excluded,['payroll_settings.manage','payroll.pay']);
 assert.deepEqual(activityScopePlan(selected,'all').permissions,expandActivities(selected));
 assert.deepEqual(activityScopePlan(['payroll.pay'],'employees').permissions,[]);
 assert.ok(activityScopePlan(['payroll.pay','payroll.read'],'departments').permissions.includes('payroll.read'));
 assert.ok(!activityScopePlan(['payroll.pay','payroll.read'],'departments').permissions.includes('payroll.pay'));
});


test('recent feature activities are independently grantable and scope-safe',async()=>{
 const {activityScopePlan,ACTIVITY_IDS}=await import('../../shared/accessActivities.mjs');
 const newIds=['employees.status.manage','employees.progress.read','employees.progress.manage','leave.types.manage','training.calls.manage','training.records.manage'];
 for(const id of newIds)assert.ok(ACTIVITY_IDS.includes(id),id);
 const old=expandActivities(['employees.manage','leave.manage']);
 for(const id of newIds)assert.ok(!old.includes(id),id);
 const progress=activityScopePlan(['employees.progress.manage'],'departments').permissions;
 for(const id of ['employees.read','employees.progress.read','employees.progress.manage','approvals.read','audit.hr'])assert.ok(progress.includes(id),id);
 assert.ok(!progress.includes('employees.manage'));assert.ok(!progress.includes('employees.status.manage'));
 const status=expandActivities(['employees.status.manage']);assert.ok(status.includes('employees.read'));assert.ok(!status.includes('employees.manage'));
 assert.ok(!expandActivities(['leave.types.manage']).includes('leave.manage'));
 assert.deepEqual(activityScopePlan(['leave.types.manage','training.calls.manage'],'departments').excluded,['leave.types.manage','training.calls.manage']);
 assert.deepEqual(activityScopePlan(['leave.types.manage','training.calls.manage'],'employees').permissions,[]);
});
