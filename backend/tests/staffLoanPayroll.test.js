import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addStaffLoanDeductions} from '../src/services/staffLoanPayroll.js';
const entry=(net=200,manual=30)=>({netMinor:net,otherDeductionsMinor:manual,items:[{kind:'loan',amountMinor:manual}]});
const loan=(id,overrides={})=>({id,loan_type_name:'Education',currency_code:'ETB',outstanding_minor:'400',scheduled_minor:'300',repaid_minor:'100',reserved_minor:'50',...overrides});
test('allocates by ordered due loan, preserves manual deductions and limits by net',()=>{
  const computed=addStaffLoanDeductions(entry(),[loan(9),loan(10)],'ETB');
  assert.equal(computed.netMinor,0);assert.equal(computed.otherDeductionsMinor,230);
  assert.deepEqual(computed.items.map(i=>[i.kind,i.amountMinor,i.sourceId]),[['loan',30,undefined],['staff_loan_repayment',150,9],['staff_loan_repayment',50,10]]);
});
test('caps by remaining unreserved balance, excludes future or fully reserved principal',()=>{
  const computed=addStaffLoanDeductions(entry(1000),[loan(1,{outstanding_minor:70,reserved_minor:50}),loan(2,{scheduled_minor:80}),loan(3,{reserved_minor:200})],'ETB');
  assert.deepEqual(computed.items.slice(1).map(i=>i.amountMinor),[20]);
  assert.equal(computed.netMinor,980);
});
test('negative legacy net is unchanged, and currency mismatch blocks calculation',()=>{
  assert.deepEqual(addStaffLoanDeductions(entry(-10),[loan(1)],'ETB'),entry(-10));
  assert.throws(()=>addStaffLoanDeductions(entry(),[loan(1,{currency_code:'USD'})],'ETB'),{code:'loan_currency_mismatch'});
});
