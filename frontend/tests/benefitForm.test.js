import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileForm, profilePayload } from '../src/pages/salaryProfileForm.js';
import { positionForm, validatePosition, buildPosition, positionChanged, sameSalary, salarySummary, monthlyTotal } from '../src/pages/positionForm.js';
import { composePositionSalary } from '../../shared/allowances.mjs';
const position={name:'Engineer',basicMinor:100000,allowanceMinor:20000,allowanceTaxable:false,allowancePensionable:true,pensionApplies:true,
 allowances:[{type:'Meal',amountMinor:20000,taxable:false}],benefits:[{type:'Meal',amountMinor:10000,taxable:true},{type:'Medical',amountMinor:5000,taxable:false}]};
test('benefits round trip independently of allowances and contribute to the salary preview',()=>{
 const form=positionForm(position);
 assert.equal(monthlyTotal(form),'1,350.00');
 assert.deepEqual(buildPosition(form),position);
 assert.deepEqual(profilePayload(profileForm(position)).value.benefits,position.benefits);
 assert.equal(positionChanged(form,position),false);
 const next={...form,benefits:form.benefits.map((b,i)=>i===0?{...b,taxable:false}:b)};
 assert.equal(positionChanged(next,position),true);
 assert.equal(sameSalary(position,buildPosition(next)),false);
 assert.equal(salarySummary(position).total,'1,350.00');
 assert.equal(salarySummary(position).benefit,'150.00');
});
test('grade benefit types override position defaults without affecting same-named allowances',()=>{
 const grade={basicMinor:200000,allowanceMinor:0,allowances:[],benefits:[{type:'meal',amountMinor:30000,taxable:false}]};
 const packagePay=composePositionSalary(position,grade);
 assert.deepEqual(packagePay.benefits,[grade.benefits[0],position.benefits[1]]);
 assert.deepEqual(packagePay.allowances,position.allowances);
 assert.equal(packagePay.benefitMinor,35000);
});
test('invalid, duplicate and too many benefit types have their own validation error',()=>{
 const form=positionForm(position);
 assert.match(validatePosition({...form,benefits:[...form.benefits,{...form.benefits[0],type:' meal '}]}).benefits,/unique/);
 assert.match(validatePosition({...form,benefits:Array.from({length:31},(_,i)=>({type:`Type ${i}`,amount:'0',taxable:true}))}).benefits,/30 benefits/);
 assert.deepEqual(profilePayload({...profileForm(position),benefits:[]}).value.benefits,[]);
});
