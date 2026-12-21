import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reportCatalog, reportFiltersChanged, formatReportMoney, formatReportCount} from '../src/pages/reportView.js';
const catalog=[
  {id:'attendance',group:'Attendance',title:'Monthly attendance'},
  {id:'payroll',group:'Payroll',title:'Payroll register'},
  {id:'loan',group:'Staff loans',title:'Loan balances by employee',description:'Funded balances only'},
];
test('report selectors respect the supplied catalog, category and global search',()=>{
  assert.deepEqual(reportCatalog(catalog,'','','').categories,['Attendance','Payroll','Staff loans']);
  assert.deepEqual(reportCatalog(catalog,'Payroll','','').matches.map(r=>r.id),['payroll']);
  assert.deepEqual(reportCatalog(catalog,'','  STAFF LOANS  ','').matches.map(r=>r.id),['loan']);
  assert.deepEqual(reportCatalog(catalog,'','funded','').matches.map(r=>r.id),['loan']);
  assert.equal(reportCatalog(catalog,'','','hidden-report').report,undefined);
});
test('searching for another report does not silently discard the open preview',()=>{
  const result=reportCatalog(catalog,'','attendance','loan');
  assert.equal(result.report.id,'loan');
  assert.deepEqual(result.matches.map(r=>r.id),['attendance']);
  assert.deepEqual(result.choices.map(r=>r.id),['loan','attendance']);
  assert.equal(reportCatalog(catalog,'Payroll','','loan').report,undefined);
});
test('stale report filters disable export and monetary columns retain grouping and cents',()=>{
  const fields=[{key:'departmentId'},{key:'status'}];
  assert.equal(reportFiltersChanged(fields,{departmentId:'1',status:'active'},{departmentId:1,status:'active'}),false);
  assert.equal(reportFiltersChanged(fields,{departmentId:'2',status:'active'},{departmentId:1,status:'active'}),true);
  assert.equal(reportFiltersChanged(fields,{},null),false);
  assert.equal(formatReportMoney(12345.6),'12,345.60');
  assert.equal(formatReportMoney(-10.5),'-10.50');
  assert.equal(formatReportMoney(null),'');
  assert.equal(formatReportCount(1000),'1,000');
});
