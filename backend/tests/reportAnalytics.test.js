import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPayrollAnalytics, buildFinancialAnalytics, financialAnalyticsDefinitions } from '../src/services/reportAnalytics.js';

const row=(month,currency,id,gross,net,tax='0',pension='0',loan='0')=>({month,currency,department_id:id,department_name:'Department '+id,employee_count:1,gross_minor:gross,net_minor:net,tax_minor:tax,pension_minor:pension,loan_minor:loan});
test('BI groups currencies, paid months and departments without mixing or rounding money',()=>{
  const rows=[
    row('2025-12','ETB',1,'9007199254740993','9007199254740000','400','100','200'),
    row('2026-01','ETB',1,'9007199254741993','9007199254740000','400','100','200'),
    row('2026-01','ETB',2,'1250','500','300','100','100'),
    row('2026-03','USD',1,'3000','2000','600','200','100'),
    row('2025-11',null,1,'500','400'),row('2026-02',null,1,'700','400'),
  ];
  const result=buildPayrollAnalytics(rows,{fromMonth:'2026-01',toMonth:'2026-03',comparison:'previous_month'});
  assert.deepEqual(result.datasets.map(d=>[d.key,d.latestMonth]),[['currency:USD','2026-03'],['unknown:2026-02','2026-02'],['currency:ETB','2026-01']]);
  const etb=result.datasets[2];
  assert.equal(etb.current.grossMinor,'9007199254743243');
  assert.equal(etb.current.netMinor,'9007199254740500');
  assert.equal(etb.current.deductionsMinor,'2743');
  assert.equal(etb.current.staffLoanMinor,'300');
  assert.equal(etb.current.otherMinor,'1543');
  assert.equal(etb.comparisonMonth,'2025-12');assert.equal(etb.comparison.grossMinor,'9007199254740993');
  assert.deepEqual(etb.trend.map(r=>r.totals?.grossMinor??null),['9007199254743243',null,null]);
  assert.equal(etb.departments[1].comparisonGrossMinor,null);
  assert.equal(result.datasets[0].comparison,null);
  assert.equal(result.datasets[1].comparisonMonth,null);
  assert.equal(result.datasets[1].comparison,null);
});
test('BI never substitutes another paid month for the requested comparison, and supports year comparison',()=>{
  const rows=[row('2025-03','ETB',1,'1000','900'),row('2026-01','ETB',1,'1400','1000'),row('2026-03','ETB',1,'2000','1500')];
  const filter={fromMonth:'2026-01',toMonth:'2026-03',comparison:'previous_month'};
  const previous=buildPayrollAnalytics(rows,filter).datasets[0];
  assert.equal(previous.comparisonMonth,'2026-02');assert.equal(previous.comparison,null);
  assert.equal(buildPayrollAnalytics(rows,{...filter,comparison:'previous_year'}).datasets[0].comparison.grossMinor,'1000');
  assert.equal(buildPayrollAnalytics(rows,{...filter,comparison:'none'}).datasets[0].comparisonMonth,null);
  assert.deepEqual(buildPayrollAnalytics(rows,{fromMonth:'2027-01',toMonth:'2027-01',comparison:'none'}).datasets,[]);
  assert.throws(()=>buildPayrollAnalytics(rows,{fromMonth:'2023-01',toMonth:'2026-01',comparison:'none'}),/range/);
});

test('financial workspaces reuse exact calendar comparisons, currency separation and scoped department totals',()=>{
  const def=financialAnalyticsDefinitions.find(item=>item.id==='employer-cost');
  const cost=(month,currency,department_id,gross,pension)=>({month,currency,department_id,department_name:'Dept '+department_id,
    employee_count:1,grossMinor:String(gross),employerPensionMinor:String(pension),employerCostMinor:String(gross+pension),netMinor:String(gross/2n)});
  const rows=[cost('2025-02','ETB',1,100n,10n),cost('2026-02','ETB',1,9007199254740993n,11n),
    cost('2026-02','ETB',2,300n,30n),cost('2026-03','USD',1,600n,60n),cost('2026-01',null,1,80n,8n)];
  const result=buildFinancialAnalytics(rows,{fromMonth:'2026-01',toMonth:'2026-03',comparison:'previous_year'},def);
  const etb=result.datasets.find(d=>d.currency==='ETB');
  assert.equal(etb.current.employerCostMinor,'9007199254741334');
  assert.equal(etb.comparison.employerCostMinor,'110');
  assert.deepEqual(etb.departments.map(d=>d.comparisonTotalMinor),['110',null]);
  assert.deepEqual(etb.trend.map(row=>row.totals?.employerCostMinor??null),[null,'9007199254741334',null]);
  assert.equal(result.datasets.find(d=>!d.currency).comparison,null);
  assert.equal(result.datasets.find(d=>d.currency==='USD').comparison,null);
  assert.ok(!('deductionsMinor' in etb.current));
});
