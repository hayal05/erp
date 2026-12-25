import {test} from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {analyticsExportRows,renderAnalyticsExport} from '../src/services/analyticsExport.js';
import {analyticsRegistry,authorizedAnalysis,presetFilters} from '../src/services/analyticsRegistry.js';

test('export separates currencies and missing periods, preserves exact money and comparison cohorts',async()=>{
  const current={grossMinor:'1234567890123456789',employeeCount:2,netMinor:'1234'};
  const data={fromMonth:'2026-11',toMonth:'2026-12',datasets:[
    {key:'currency:ETB',currency:'ETB',latestMonth:'2026-12',comparisonMonth:'2026-11',current,comparison:{...current,grossMinor:'1000'},
      trend:[{month:'2026-11',totals:null},{month:'2026-12',totals:current}],
      departments:[{departmentName:'Operations',grossMinor:current.grossMinor,comparisonGrossMinor:'1000'}]},
    {key:'unknown:2026-11',currency:null,latestMonth:'2026-11',current:{grossMinor:'100',employeeCount:1},comparison:null},
  ]};
  const rows=analyticsExportRows('payroll-overview',data,'currency:ETB');
  assert.equal(rows.find(r=>r.metric==='Gross payroll'&&r.group==='Current').excel,'12345678901234567.89');
  assert.ok(rows.every(r=>r.currency==='ETB'));
  assert.ok(rows.some(r=>r.metric==='No data'&&r.period==='2026-11'));
  assert.ok(rows.some(r=>r.section==='Department comparison'&&r.period==='2026-11'&&r.excel===10));
  const all=analyticsExportRows('payroll-overview',data);
  assert.ok(all.some(r=>r.currency==='Unrecorded (2026-11)'));
  assert.throws(()=>analyticsExportRows('payroll-overview',data,'currency:USD'),{status:409});
  assert.throws(()=>analyticsExportRows('payroll-overview',data,null,{limit:1}),{status:422});
  const {buffer}=await renderAnalyticsExport({id:'payroll-overview',title:'Payroll overview',group:'Payroll'},data,{fromMonth:'2026-11',toMonth:'2026-12'},'currency:ETB','xlsx');
  const book=new ExcelJS.Workbook();await book.xlsx.load(buffer);
  const sheet=book.getWorksheet('Analytics data');
  const values=sheet.getSheetValues().slice(2);
  assert.ok(values.some(r=>r[6]==='12345678901234567.89'));
  assert.ok(values.some(r=>r[6]===12.34));
  assert.ok(values.some(r=>r[6]==='Not available'));
});
test('recruitment export identifies vacancy rather than treating its department as applicant scope',()=>{
  const data={fromMonth:'2026-10',toMonth:'2026-10',current:{total:3},items:[
    {vacancyId:1,vacancyTitle:'Analyst',departmentName:'Finance',total:2},
    {vacancyId:2,vacancyTitle:'Clerk',departmentName:'Finance',total:1}]};
  const rows=analyticsExportRows('workforce-recruitment',data);
  assert.deepEqual(rows.filter(r=>r.section==='Vacancy').map(r=>r.group),['Analyst · Finance','Clerk · Finance']);
});
test('one registered reader and schema per BI analysis; scoped settlement grants are not company-wide',()=>{
  assert.equal(analyticsRegistry.length,20);assert.equal(new Set(analyticsRegistry.map(x=>x.id)).size,20);
  assert.ok(analyticsRegistry.some(x=>x.id==='requests-intelligence'&&x.permissions.includes('requests.inbox.read')));
  const user={id:1,role:'employee',accessRoles:[],customGrants:[{scopeType:'departments',departmentIds:[1],permissions:['settlements.read','staff_loans.read']}]};
  assert.throws(()=>authorizedAnalysis(user,'settlement-liabilities'),{status:403});
  const def=authorizedAnalysis(user,'loan-portfolio');
  assert.deepEqual(presetFilters(def,{departmentId:'1',status:'active'}),{departmentId:1,status:'active'});
  assert.throws(()=>presetFilters(def,{fromMonth:'2026-01'}),{status:400});
  assert.throws(()=>authorizedAnalysis(user,'per-diem-portfolio'),{status:403});
  const reader={...user,customGrants:[{scopeType:'departments',departmentIds:[1],permissions:['per_diem.read']}]};
  const diem=authorizedAnalysis(reader,'per-diem-portfolio');
  assert.deepEqual(presetFilters(diem,{departmentId:'1',destination:'Bahir Dar',settlementStatus:'settled'}),{departmentId:1,destination:'Bahir Dar',settlementStatus:'settled'});
});
