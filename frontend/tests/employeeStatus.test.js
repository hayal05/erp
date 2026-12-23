import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPLOYEE_STATUS_ACTIONS, employeeStatusLabel, employeeStatusTone, employeeStatusQuery } from '../src/pages/employeeStatus.js';
test('status action menu labels and routes are distinct',()=>{
 assert.deepEqual(EMPLOYEE_STATUS_ACTIONS.map(({value,label})=>({value,label})),[
  {value:'suspend',label:'Suspend'},{value:'terminate',label:'Terminate'},{value:'resign',label:'Resign'}
 ]);
});
test('status labels preserve the legacy inactive state and reflect each classified action',()=>{
 assert.equal(employeeStatusLabel({status:'active'}),'Active');
 assert.equal(employeeStatusLabel({status:'inactive',inactiveKind:null}),'Inactive');
 assert.equal(employeeStatusLabel({status:'inactive',inactiveKind:'suspended'}),'Suspended');
 assert.equal(employeeStatusTone({status:'inactive',inactiveKind:'suspended'}),'danger');
 assert.equal(employeeStatusLabel({status:'inactive',inactiveKind:'terminated'}),'Terminated');
 assert.equal(employeeStatusTone({status:'inactive',inactiveKind:'terminated'}),'danger');
 assert.equal(employeeStatusLabel({status:'inactive',inactiveKind:'resigned'}),'Resigned');
});
test('classified filters retain the underlying inactive status and legacy filters remain unchanged',()=>{
 for(const inactiveKind of ['suspended','terminated','resigned'])assert.deepEqual(employeeStatusQuery(inactiveKind),{status:'inactive',inactiveKind});
 for(const status of ['','active','inactive'])assert.deepEqual(employeeStatusQuery(status),{status});
});
