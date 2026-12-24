import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tripDays,perDiemQuote,perDiemReconciliationQuote} from '../../shared/perDiem.mjs';
import {draftForm,updateTripDate,parseDraft,rateForm,parseRateForm,formatPerDiemTotal,advanceForm,parseAdvance,reconciliationForm,parseReconciliation,settlementForm,parseSettlement,updateActualTripDate} from '../src/pages/perDiemForm.js';
import {canOpenPath} from '../src/api/workspaces.js';
import {auditScope} from '../src/api/auditScope.js';
const rate={id:1,version:2,dailyRateMinor:125025,destination:'Adama',travelType:'domestic'},employee={id:7,canOverride:true};
test('calendar arithmetic is inclusive and exact across leap days',()=>{
 assert.equal(tripDays('2028-02-28','2028-03-01'),3);
 for(const dates of [['2026-02-29','2026-03-01'],['0000-01-01','0000-01-02'],['2026-12-04','2026-12-03']])assert.equal(tripDays(...dates),null);
 assert.equal(perDiemQuote({departureDate:'2026-12-01',returnDate:'2026-12-05',eligibleDays:4,dailyRateMinor:125025}).totalMinor,500100);
 assert.throws(()=>perDiemQuote({departureDate:'2026-12-01',returnDate:'2026-12-05',eligibleDays:6,dailyRateMinor:1}));
 assert.throws(()=>perDiemQuote({departureDate:'2026-12-01',returnDate:'2026-12-05',eligibleDays:4,dailyRateMinor:9999999999999}));
 assert.equal(formatPerDiemTotal('999999999999999999'),'9,999,999,999,999,999.99');
});
test('draft dates default to inclusive days but preserve custom eligible days; overrides require scope and reason',()=>{
 let form=updateTripDate(draftForm(),'departureDate','2026-12-01');
 form=updateTripDate(form,'returnDate','2026-12-05');assert.equal(form.eligibleDays,'5');
 form={...form,eligibleDays:'4',purpose:'Field visit'};
 form=updateTripDate(form,'returnDate','2026-12-06');assert.equal(form.eligibleDays,'4');
 const parsed=parseDraft(form,employee,rate);assert.deepEqual(parsed.fields,{});assert.equal(parsed.quote.totalMinor,500100);
 assert.equal(parsed.body.rateVersion,2);assert.ok(!Object.hasOwn(parsed.body,'totalMinor'));assert.ok(!Object.hasOwn(parsed.body,'dailyRateMinor'));
 const overridden={...form,override:true,amount:'1,400.01',overrideReason:'Exception'};
 const result=parseDraft(overridden,employee,rate,3);assert.equal(result.quote.totalMinor,560004);assert.equal(result.body.version,3);assert.ok(!Object.hasOwn(result.body,'employeeId'));
 assert.ok(parseDraft(overridden,{...employee,canOverride:false},rate).fields.dailyRateMinor);
 assert.ok(parseDraft({...overridden,overrideReason:''},employee,rate).fields.overrideReason);
 assert.ok(parseDraft({...overridden,amount:'1,250.25'},employee,rate).fields.dailyRateMinor);
});
test('catalog editor uses exact money, supports deactivation and clears description explicitly',()=>{
 const parsed=parseRateForm({...rateForm(rate),amount:'1,400.01',active:false,description:''},rate);
 assert.deepEqual(parsed.fields,{});assert.equal(parsed.body.dailyRateMinor,140001);assert.equal(parsed.body.active,false);assert.equal(parsed.body.description,null);
 assert.ok(parseRateForm({...rateForm(),destination:'',amount:'0'},null).fields.destination);
 assert.ok(parseRateForm({...rateForm(),destination:'Adama',amount:'0'},null).fields.dailyRateMinor);
});
test('sidebar/deep links and scoped HR audit require independent permissions',()=>{
 const hr={role:'employee',permissions:['employees.read','per_diem.read','per_diem.manage','audit.hr'],customGrants:[{scopeType:'employees',permissions:['employees.read','per_diem.read','per_diem.manage','audit.hr']}]};
 const finance={role:'employee',permissions:['payroll.approve','per_diem.read']};
 assert.equal(canOpenPath(hr,'/hr/per-diem'),true);assert.equal(canOpenPath(finance,'/finance/per-diem'),true);
 assert.equal(canOpenPath({...hr,permissions:['employees.read']},'/hr/per-diem'),false);
 assert.deepEqual(auditScope('/hr/per-diem',hr),{area:'per_diem',label:'Per Diem Management'});
 assert.equal(auditScope('/finance/per-diem',finance),null);
});

test('confirmed advance form validates exact partial amount, date, evidence and confirmation',()=>{
 const request={totalMinor:500100,version:3,approvalDate:'2026-12-22',companyToday:'2026-12-24'};
 const defaultForm=advanceForm(request);
 assert.equal(defaultForm.amount,'5,001.00');assert.equal(defaultForm.confirmed,false);
 const form={...defaultForm,amount:'3,000.01',paymentMethod:'bank_transfer',paymentReference:' Confirmation-1 ',confirmed:true};
 const parsed=parseAdvance(form,request);
 assert.deepEqual(parsed.fields,{});assert.equal(parsed.body.amountMinor,300001);assert.equal(parsed.body.version,3);assert.equal(parsed.body.paymentReference,'Confirmation-1');
 for(const [changed,field] of [[{amount:'5,001.01'},'amountMinor'],[{amount:'0'},'amountMinor'],[{paidOn:'2026-12-21'},'paidOn'],[{paidOn:'2026-12-25'},'paidOn'],[{paymentReference:' '},'paymentReference'],[{paymentMethod:'bad'},'paymentMethod'],[{confirmed:false},'confirmed']]){
  assert.ok(parseAdvance({...form,...changed},request).fields[field]);
 }
});
test('finance payment and independent review both enable scoped per diem audit footer',()=>{
 for(const permissions of [['per_diem.read','per_diem.pay','audit.finance'],['per_diem.read','per_diem.approve','audit.hr']]){
  assert.deepEqual(auditScope('/finance/per-diem',{role:'employee',permissions}),{area:'per_diem',label:'Per Diem Management'});
 }
});

test('reconciliation quote handles partial advances, excess advances, no advance and zero balance exactly',()=>{
 const facts={actualDepartureDate:'2026-12-01',actualReturnDate:'2026-12-05',actualEligibleDays:4,dailyRateMinor:125025,advanceMinor:300001};
 const quote=perDiemReconciliationQuote(facts);
 assert.deepEqual(quote,{actualTotalMinor:500100,balanceMinor:200099,additionalMinor:200099,refundMinor:0,direction:'additional_payment'});
 assert.equal(perDiemReconciliationQuote({...facts,advanceMinor:500100}).direction,'no_transfer');
 assert.equal(perDiemReconciliationQuote({...facts,advanceMinor:0}).balanceMinor,500100);
 assert.deepEqual(perDiemReconciliationQuote({...facts,actualDepartureDate:null,actualReturnDate:null,actualEligibleDays:0}),
 {actualTotalMinor:0,balanceMinor:-300001,additionalMinor:0,refundMinor:300001,direction:'refund'});
 assert.throws(()=>perDiemReconciliationQuote({...facts,actualEligibleDays:6}));
 assert.throws(()=>perDiemReconciliationQuote({...facts,actualReturnDate:null}));
 assert.throws(()=>perDiemReconciliationQuote({...facts,dailyRateMinor:9999999999999}));
});
test('reconciliation form validates actual dates, verification reference and exact saved amounts',()=>{
 const request={version:5,departureDate:'2026-12-01',returnDate:'2026-12-05',eligibleDays:4,companyToday:'2026-12-24',dailyRateMinor:125025,advanceMinor:300001};
 const form={...reconciliationForm(request),reason:'Verified',evidenceReference:'Trip 1'};
 const parsed=parseReconciliation(form,request);
 assert.deepEqual(parsed.fields,{});assert.equal(parsed.quote.balanceMinor,200099);assert.equal(parsed.body.version,5);assert.ok(!Object.hasOwn(parsed.body,'balanceMinor'));
 assert.equal(parseReconciliation({...form,noTravel:true},request).quote.refundMinor,300001);
 assert.equal(parseReconciliation({...form,noTravel:true},request).body.actualReturnDate,null);
 assert.ok(parseReconciliation({...form,actualReturnDate:'2027-01-01'},request).fields.actualReturnDate);
 assert.ok(parseReconciliation({...form,evidenceReference:''},request).fields.evidenceReference);
 assert.ok(parseReconciliation({...form,actualEligibleDays:'6'},request).fields.actualEligibleDays);
 assert.equal(updateActualTripDate({...form,actualEligibleDays:'5'},'actualReturnDate','2026-12-06').actualEligibleDays,'6');
});
test('final confirmation requires exact direction, recorded date/reference and explicit independent confirmation; zero balance has no transfer',()=>{
 const request={version:6,companyToday:'2026-12-24',settlementEarliest:'2026-12-10',reconciliation:{balanceMinor:-300001}};
 const form={...settlementForm(request),paymentMethod:'cash',paymentReference:'Refund receipt',confirmed:true};
 const parsed=parseSettlement(form,request);assert.deepEqual(parsed.fields,{});assert.equal(parsed.body.amountMinor,300001);assert.equal(parsed.body.direction,'refund');
 assert.ok(parseSettlement({...form,confirmed:false},request).fields.confirmed);
 assert.ok(parseSettlement({...form,settlementDate:'2026-12-09'},request).fields.settlementDate);
 assert.ok(parseSettlement({...form,paymentReference:''},request).fields.paymentReference);
 const zero=parseSettlement({...settlementForm(request),confirmed:true},{...request,reconciliation:{balanceMinor:0}});
 assert.deepEqual(zero.fields,{});assert.equal(zero.body.direction,'no_transfer');assert.equal(zero.body.amountMinor,0);assert.ok(!Object.hasOwn(zero.body,'paymentReference'));
 assert.deepEqual(auditScope('/finance/per-diem',{role:'employee',permissions:['per_diem.read','per_diem.settle','audit.finance']}),{area:'per_diem',label:'Per Diem Management'});
});

test('a per diem reader can access Reports without unrelated HR or payroll permissions',()=>{
 const user={role:'employee',permissions:['per_diem.read'],customGrants:[{scopeType:'employees',permissions:['per_diem.read']}]};
 assert.equal(canOpenPath(user,'/hr/reports'),true);
 assert.equal(canOpenPath(user,'/hr/payroll'),false);
});
