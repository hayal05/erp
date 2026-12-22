import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildPortfolio,buildLoanLedger,buildSettlementLiabilities,buildSettlementTransfers} from '../src/services/loanSettlementAnalytics.js';

const today='2026-12-22',filters={fromMonth:'2026-10',toMonth:'2026-12',comparison:'previous_period'};
const loan={currency:'ETB',department_id:1,department_name:'Operations',loan_type_id:1,loan_type_name:'Education'};
test('loan portfolio totals are exact and currencies and historical type names are separate',()=>{
  const row={...loan,status:'active',loan_count:1,overdue_count:1,disbursedMinor:'9007199254740998',repaidMinor:'2',outstandingMinor:'9007199254740996',reservedMinor:'5',overdueMinor:'6',dueMinor:'7'};
  const result=buildPortfolio([row,{...row,loan_type_name:'Old name'},{...row,currency:'USD'}],{},today);
  const [etb,usd]=result.datasets;
  assert.equal(etb.current.outstandingMinor,'18014398509481992');
  assert.equal(etb.current.reservedMinor,'10');
  assert.equal(etb.current.overdueCount,2);
  assert.equal(etb.types.length,2);
  assert.equal(usd.current.fundedCount,1);
});
test('loan ledger carries opening and closing balances through months without transactions',()=>{
  const flow=(month,directMinor,disbursedMinor,payrollMinor)=>({...loan,month,directMinor,disbursedMinor,payrollMinor});
  const [d]=buildLoanLedger([flow(null,'3','100','0'),flow('2026-09','7','10','0'),flow('2026-10','4','20','3'),flow('2026-12','0','0','9')],filters,today).datasets;
  assert.deepEqual(d.current,{disbursedMinor:'20',directMinor:'4',payrollMinor:'12',repaidMinor:'16',netMinor:'4',openingMinor:'100',closingMinor:'104'});
  assert.equal(d.comparison.closingMinor,'100');
  assert.equal(d.trend[1].totals.disbursedMinor,'0');
  assert.equal(d.trend[1].totals.closingMinor,'113');
  assert.equal(d.departments[0].closingMinor,'104');
  assert.equal(d.types[0].comparison.closingMinor,'100');
});
const liability=(month,currency)=>({month,currency,paid_on:month+'-28',taxDueMinor:'12',taxSettledMinor:'9',pensionDueMinor:'30',pensionSettledMinor:'20',loanDueMinor:'25',loanSettledMinor:'10'});
test('settlement obligations use paid cohorts, preserve missing periods, and isolate unknown currency',()=>{
  const result=buildSettlementLiabilities([liability('2026-07','ETB'),liability('2026-10','ETB'),liability('2026-12','ETB'),liability('2026-11',null),liability('2026-12',null)],filters,today);
  const [etb,nov,dec]=result.datasets;
  assert.equal(etb.current.dueMinor,'134');
  assert.equal(etb.current.outstandingMinor,'56');
  assert.equal(etb.current.loanOutstandingMinor,'30');
  assert.equal(etb.comparison.dueMinor,'67');
  assert.equal(etb.trend[1].totals,null);
  assert.equal(etb.current.periodCount,2);
  assert.equal(nov.key,'unknown:2026-11');
  assert.equal(dec.key,'unknown:2026-12');
  assert.equal(nov.comparison,null);
  assert.equal(dec.comparisonRange,null);
});
const transfer=(month,origin_month,currency,loanFundMinor='10')=>({month,origin_month,currency,payment_count:1,taxMinor:'2',pensionMinor:'3',loanFundMinor});
test('transfers use actual payment month, keep origin cohorts and avoid mixing unidentified currencies',()=>{
  const result=buildSettlementTransfers([transfer('2026-07','2026-06','ETB'),transfer('2026-10','2026-08','ETB'),transfer('2026-10','2026-09','ETB'),transfer('2026-10','2026-08',null),transfer('2026-10','2026-09',null),transfer('2026-07','2026-06','USD')],filters,today);
  const [etb,usd,aug,sep]=result.datasets;
  assert.equal(etb.current.transferredMinor,'30');
  assert.equal(etb.current.paymentCount,2);
  assert.equal(etb.comparison.transferredMinor,'15');
  assert.deepEqual(etb.periods.map(r=>r.month),['2026-08','2026-09']);
  assert.equal(etb.trend[1].totals.transferredMinor,'0');
  assert.equal(usd.current.transferredMinor,'0');
  assert.equal(usd.comparison.transferredMinor,'15');
  assert.equal(aug.key,'unknown:2026-08');
  assert.equal(sep.key,'unknown:2026-09');
  assert.equal(aug.comparison,null);
});
