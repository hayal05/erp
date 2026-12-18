import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowanceFormRows,allowancePayload,editableAllowanceRows} from '../src/pages/allowanceForm.js';
import {buildDepartment,departmentChanged,departmentForm,validateDepartment} from '../src/pages/departmentView.js';
import {buildPosition,monthlyTotal,positionChanged,positionForm,salarySummary} from '../src/pages/positionForm.js';
import {profileForm,profilePayload} from '../src/pages/salaryProfileForm.js';
import {composePositionSalary,parseAllowances} from '../../shared/allowances.mjs';

const transport={type:'Transport',amountMinor:50050,taxable:false};
const meal={type:'Meal',amountMinor:10025,taxable:true};
const position={name:'Officer',basicMinor:100000,allowanceMinor:60075,allowanceTaxable:true,allowancePensionable:true,pensionApplies:true,allowances:[transport,meal]};
test('department, position and salary forms retain exact amounts and separate tax flags',()=>{
 const dept={id:1,name:'Operations',allowances:[transport,meal]};
 assert.deepEqual(buildDepartment(departmentForm(dept)),{name:dept.name,allowances:dept.allowances});
 assert.equal(departmentChanged(departmentForm(dept),dept),false);
 const form=positionForm(position);
 assert.deepEqual(buildPosition(form),position);
 assert.equal(monthlyTotal(form),'1,600.75');
 assert.deepEqual(profilePayload(profileForm(position)).value,{basicMinor:100000,allowanceMinor:60075,allowanceTaxable:true,allowancePensionable:true,pensionApplies:true,allowances:[transport,meal]});
 const changed={...form,allowances:form.allowances.map((x,i)=>i===0?{...x,taxable:true}:x)};
 assert.equal(positionChanged(changed,position),true);
 assert.deepEqual(buildPosition({...form,allowances:[]}).allowances,[]);
 assert.equal(buildPosition({...form,allowances:[]}).allowanceMinor,0);
});
test('rows reject duplicate, missing, oversized, fractional, negative or non-boolean entries',()=>{
 const rows=allowanceFormRows([transport,meal]);
 assert.deepEqual(allowancePayload(rows).value,[transport,meal]);
 assert.match(allowancePayload([...rows,{...rows[0],type:' TRANSPORT '}]).error,/unique/);
 for(const bad of ['','-1','1.005','100,000,000,000.00'])assert.ok(allowancePayload([{...rows[0],amount:bad}]).error);
 assert.ok(validateDepartment({name:'Ops',allowances:[{type:'',amount:'1',taxable:true}]}).allowances);
 assert.ok(parseAllowances([{...transport,taxable:'false'}]).error);
 assert.ok(parseAllowances(Array.from({length:31},(_,i)=>({type:String(i),amountMinor:1,taxable:false}))).error);
});
test('legacy single amounts display as one editable row without inventing persisted types',()=>{
 const legacy={...position,allowances:undefined,allowanceMinor:25000,allowanceTaxable:false};
 const f=positionForm(legacy);
 assert.deepEqual(editableAllowanceRows(f),[{type:'Allowance',amount:'250.00',taxable:false}]);
 assert.equal(buildPosition(f).allowances,undefined);
});
test('department / position / grade precedence is case-insensitive and salary summary shows mixed taxability',()=>{
 const result=composePositionSalary({...position,departmentAllowances:[{...transport,amountMinor:1000}, {type:'Phone',amountMinor:3000,taxable:false}]},{basicMinor:150000,allowanceMinor:0,allowances:[{type:' meal ',amountMinor:0,taxable:false}]});
 assert.equal(result.allowanceMinor,53050);
 assert.equal(result.allowanceTaxable,false);
 assert.equal(result.basicMinor,150000);
 assert.equal(salarySummary(position).allowanceNote,'Mixed taxability, pensionable');
});
