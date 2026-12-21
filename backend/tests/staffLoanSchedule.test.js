import {test} from 'node:test';
import assert from 'node:assert/strict';
import {staffLoanQuote,staffLoanInstallments} from '../src/services/staffLoanSchedule.js';
import {MAX_MINOR} from '../src/services/money.js';

test('custom whole-month terms are not restricted to one year',()=>{
  for(const months of [1,3,6,12,18,24,36,60,120,360]){
    const terms={principalMinor:1000001,repaymentMonths:months,repaymentStartMonth:'2026-12-01'};
    const quote=staffLoanQuote(terms), schedule=[...staffLoanInstallments(terms)];
    assert.equal(schedule.length,months);
    assert.equal(schedule.reduce((s,i)=>s+i.amountMinor,0),terms.principalMinor);
    assert.equal(schedule.at(-1).amountMinor,quote.finalMinor);
    assert.equal(schedule.at(-1).dueMonth,quote.repaymentEndMonth);
    assert.ok(schedule.every(i=>Number.isSafeInteger(i.amountMinor)&&i.amountMinor>0));
  }
});
test('date rollover and rounding are exact',()=>{
  const terms={principalMinor:10001,repaymentMonths:3,repaymentStartMonth:'2026-12-01'};
  assert.deepEqual([...staffLoanInstallments(terms)],[
    {installmentNo:1,dueMonth:'2026-12-01',amountMinor:3333},
    {installmentNo:2,dueMonth:'2027-01-01',amountMinor:3333},
    {installmentNo:3,dueMonth:'2027-02-01',amountMinor:3335},
  ]);
  const q=staffLoanQuote({principalMinor:MAX_MINOR,repaymentMonths:37,repaymentStartMonth:'2026-01-01'});
  assert.equal(q.monthlyMinor*36+q.finalMinor,MAX_MINOR);
});
test('invalid amounts, durations and dates fail before creating any schedule',()=>{
  const base={principalMinor:1000,repaymentMonths:18,repaymentStartMonth:'2026-01-01'};
  for(const changes of [{principalMinor:0},{principalMinor:MAX_MINOR+1},{principalMinor:1.5},{repaymentMonths:0},{repaymentMonths:-2},{repaymentMonths:1.5},{repaymentMonths:1001},{repaymentMonths:'18'},{repaymentStartMonth:'2026-02-02'},{repaymentStartMonth:'2026-13-01'},{repaymentStartMonth:'0000-01-01'},{repaymentStartMonth:'9999-12-01'}])
    assert.throws(()=>staffLoanQuote({...base,...changes}),RangeError);
});
