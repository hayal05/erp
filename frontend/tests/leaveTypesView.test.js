import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canConfigureLeaveTypes,typeForm,typePayload,validateTypeForm} from '../src/pages/leaveTypesView.js';
import {balanceView} from '../src/pages/portal/leaveView.js';
test('only company-wide leave managers see configuration',()=>{
 const base={role:'employee',permissions:['leave.read','leave.types.manage']};
 assert.ok(canConfigureLeaveTypes({...base,accessRoles:['hr']}));
 assert.ok(canConfigureLeaveTypes({...base,customGrants:[{scopeType:'all',permissions:['leave.types.manage']}]}));
 assert.equal(canConfigureLeaveTypes({...base,customGrants:[{scopeType:'departments',permissions:['leave.types.manage']}]}),false);
 assert.equal(canConfigureLeaveTypes({...base,accessRoles:['hr'],permissions:['leave.read']}),false);
});
test('trim names, validate whole days and preserve immutable classification on edit',()=>{
 const blank=typeForm(null);assert.ok(validateTypeForm(blank).name);
 const form={...blank,name:' Study leave ',defaultDays:'12',isPaid:false};
 assert.deepEqual(validateTypeForm(form),{});assert.deepEqual(typePayload(form,null),{name:'Study leave',defaultDays:12,isPaid:false,hasBalance:true});
 for(const days of ['','-1','1.5','367'])assert.ok(validateTypeForm({...form,defaultDays:days}).defaultDays);
 assert.deepEqual(typePayload({...form,active:false},{id:3}),{name:'Study leave',defaultDays:12,active:false});
 assert.deepEqual(typePayload({...form,hasBalance:false},null),{name:'Study leave',defaultDays:0,isPaid:false,hasBalance:false});
});
test('custom unlimited paid leave is not described as unpaid',()=>{
 assert.equal(balanceView({isPaid:true,hasBalance:false,used:1,pending:0}).detail,'Used 1 · pending 0 · paid');
});
