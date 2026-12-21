import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loanForm,parseLoanForm,formatLoanTotal,previewRows,loanActions,loanActionPayload} from '../src/pages/staffLoanForm.js';
import {canOpenPath} from '../src/api/workspaces.js';
import {auditScope} from '../src/api/auditScope.js';

test('staff loan form supports arbitrary valid month terms and exact preview',()=>{
  const form={...loanForm(),loanTypeId:'1',amount:'60,000.01',repaymentMonths:'36',startMonth:'2026-12',purpose:'Study'};
  const result=parseLoanForm(form,1);
  assert.deepEqual(result.fields,{});
  assert.equal(result.body.principalMinor,6000001);
  assert.equal(result.body.repaymentMonths,36);
  assert.equal(result.quote.repaymentEndMonth,'2029-11-01');
  assert.equal(result.quote.monthlyMinor*35+result.quote.finalMinor,6000001);
  const rows=previewRows(result.quote);
  assert.equal(rows.length,7);
  assert.equal(rows.at(-1).installmentNo,36);
  assert.equal(rows.at(-1).amountMinor,result.quote.finalMinor);
  assert.equal(rows[1].dueMonth,'2027-01-01');
  assert.equal(formatLoanTotal('999999999999999999'),'9,999,999,999,999,999.99');
  assert.ok(!Object.hasOwn(parseLoanForm(form,1,2).body,'employeeId'));
});
test('loan form rejects invalid duration, amount, missing employee, type or dates',()=>{
  const parsed=parseLoanForm({...loanForm(),amount:'0',repaymentMonths:'1.5',startMonth:'2026-13'},null);
  for(const k of ['principalMinor','repaymentMonths','repaymentStartMonth','employeeId','loanTypeId','purpose'])assert.ok(parsed.fields[k],k);
  assert.equal(parsed.quote,null);
});
test('Staff Loans is permission-gated in both workspaces and shows a scoped audit footer for registrars',()=>{
  const registrar={role:'employee',permissions:['staff_loans.read','staff_loans.manage','audit.hr'],customGrants:[{scopeType:'departments',permissions:['staff_loans.read','staff_loans.manage','audit.hr']}]};
  const finance={role:'employee',permissions:['staff_loans.read','payroll.approve']};
  assert.equal(canOpenPath(registrar,'/hr/staff-loans'),true);
  assert.equal(canOpenPath(finance,'/finance/staff-loans'),true);
  assert.equal(canOpenPath({role:'employee',permissions:['self.profile']},'/hr/staff-loans'),false);
  assert.deepEqual(auditScope('/hr/staff-loans',registrar),{area:'staff_loans',label:'Staff Loans'});
  assert.equal(auditScope('/finance/staff-loans',finance),null);
});

test('workflow uses server-provided action capabilities and immutable versioned payloads',()=>{
  const loan={version:3,canDisburse:true,companyToday:'2026-12-21',approvalDate:'2026-12-20',repaymentStartMonth:'2027-01-01'};
  assert.deepEqual(loanActions(loan),['disburse']);
  assert.deepEqual(loanActions({canApprove:true,canReject:true}),['approve','reject']);
  assert.deepEqual(loanActions({}),[]);
  const form={note:'Confirmed',paidOn:'2026-12-21',paymentMethod:'bank_transfer',paymentReference:'V-123'};
  const parsed=loanActionPayload(loan,'disburse',form);
  assert.deepEqual(parsed.fields,{});
  assert.deepEqual(parsed.body,{version:3,...form});
  assert.ok(!Object.hasOwn(parsed.body,'amountMinor'));
  for(const [key,value] of [['paidOn','2026-12-19'],['paidOn','2026-12-22'],['paymentMethod',''],['paymentReference','']])
    assert.ok(loanActionPayload(loan,'disburse',{...form,[key]:value}).fields[key]);
  assert.ok(loanActionPayload(loan,'reject',{note:' '}).fields.note);
  assert.ok(loanActionPayload(loan,'cancel',{note:' '}).fields.note);
  const finance={role:'employee',permissions:['staff_loans.read','staff_loans.disburse','audit.finance','payroll.approve']};
  assert.deepEqual(auditScope('/finance/staff-loans',finance),{area:'staff_loans',label:'Staff Loans'});
});
