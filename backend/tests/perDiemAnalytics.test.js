import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildPerDiemExpenditure} from '../src/services/perDiemAnalytics.js';

test('per diem expenditure handles refund-only periods, exact large minor units and zero months',()=>{
 const rows=[
  {month:'2026-01',department_id:1,department_name:'Operations',destination:'Bahir Dar',travel_type:'domestic',advanceMinor:'9007199254740993',cash_event_count:1},
  {month:'2026-02',department_id:1,department_name:'Operations',destination:'Bahir Dar',travel_type:'domestic',refundReceivedMinor:'9007199254740994',cash_event_count:1,settled_count:1,settledEntitlementMinor:'0'}
 ];
 const data=buildPerDiemExpenditure(rows,{fromMonth:'2026-02',toMonth:'2026-03',comparison:'previous_period'},'2026-03-01').datasets[0];
 assert.equal(data.current.netCashMinor,'-9007199254740994');
 assert.equal(data.comparison.cashPaidMinor,'9007199254740993');
 assert.equal(data.trend[1].totals.netCashMinor,'0');
 assert.equal(data.destinations[0].netCashMinor,data.current.netCashMinor);
 assert.equal(data.current.settledCount,1);
});

test('overlapping previous-year comparisons do not duplicate grouped activity',()=>{
 const rows=[{month:'2025-06',department_id:1,department_name:'Operations',destination:'Bahir Dar',travel_type:'domestic',advanceMinor:'1001',cash_event_count:1}];
 const data=buildPerDiemExpenditure(rows,{fromMonth:'2025-01',toMonth:'2026-06',comparison:'previous_year'},'2026-06-01').datasets[0];
 assert.equal(data.current.cashPaidMinor,'1001');assert.equal(data.comparison.cashPaidMinor,'1001');
 assert.equal(data.departments[0].cashPaidMinor,'1001');assert.equal(data.departments[0].comparison.cashPaidMinor,'1001');
});
