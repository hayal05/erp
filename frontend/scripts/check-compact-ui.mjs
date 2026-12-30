// Offline markup smoke checks. This does not replace browser layout/keyboard/camera/print QA.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {permissionsFor} from '../../backend/src/services/permissions.js';
import {dashboardIssueDefinitions} from '../../shared/dashboardIssues.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url);
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{StaticRouter}=require('react-router-dom/server');
const person={id:1,employeeCode:'E-1',fullName:'Example Employee',username:'example',departmentId:1,positionId:1,department:'Operations',position:'Officer',startDate:'2025-01-01',today:'2026-10-30',employmentType:'full_time',status:'active',active:true,shiftId:1,shift:'Day',accessRoles:[],email:null,phone:null,positionHistory:[]};
const period={id:1,month:'2026-10',status:'paid',paidOn:'2026-10-30',currencyCode:'ETB',currency:'ETB',today:'2026-10-30',employeeCount:1};
const entry={id:1,employeeCode:'E-1',employeeName:'Example Employee',basicMinor:100000,allowanceMinor:20000,grossMinor:120000,taxableIncomeMinor:120000,incomeTaxRate:10,incomeTaxFixedDeductionMinor:0,incomeTaxMinor:12000,otherTaxMinor:0,pensionableMinor:100000,employeePensionRate:7,employeePensionMinor:7000,employerPensionRate:11,employerPensionMinor:11000,otherDeductionsMinor:0,netMinor:101000,employerCostMinor:131000};
const salary={entry,period,items:[]},calc={employeePensionRate:7,companyPensionRate:11,taxBase:'basic_plus_taxable_allowance',pensionBase:'basic'};
const vacancy={id:1,title:'Internal officer',department:'Operations',position:'Officer',departmentId:1,positionId:1,closingOn:'2026-12-01',status:'open',acceptingApplications:true,unopened:true,applicationCount:0};
const fixtures={'/retirement':{settings:{retirementAge:60,version:1},today:'2026-11-04',items:[],total:0},'/dashboard':{retirement:{retirementAge:60,nearing:4,passed:2},employeeGender:{male:{count:1,percentage:100},female:{count:0,percentage:0},unspecified:{count:0,percentage:0}},date:'2026-10-30',stats:{totalEmployees:1,presentToday:1,lateToday:0,absentToday:0,onLeaveToday:0,pendingLeave:0},payroll:{...period,totalMinor:101000},recentAttendance:[],pendingLeave:[]},'/vacancies':{items:[vacancy],total:1,today:'2026-10-30'},'/employees':{items:[person],total:1},'/departments':{items:[{id:1,code:'000',name:'Operations'}],total:1},'/departments/1/positions':{items:[{id:1,name:'Officer'}],total:1},'/payroll-settings/calculation':calc,'/payroll-settings/brackets':{items:[],problems:[]},'/payroll-settings/other-taxes':{items:[],bases:['gross','basic']},'/payroll-settings/attendance-deductions':{absenceDeductionEnabled:true,unpaidLeaveDeductionEnabled:true},'/deductions':{items:[]},'/payslips':{items:[{...period,netMinor:101000}],total:1},'/payslips/1':salary};
const report={id:'monthly-attendance',title:'Monthly attendance summary',group:'Attendance',description:'Uses saved records.',
 filters:[{key:'month',label:'Attendance month',type:'month',required:true}],formats:['xlsx','pdf','docx'],columns:[]};
fixtures['/reports']={today:'2026-10-30',items:[report,{...report,id:'payroll-register',title:'Payroll register',group:'Payroll'}]};
fixtures['/dashboard/issues']={date:'2026-12-21',issues:dashboardIssueDefinitions.map((issue,i)=>({...issue,count:i}))};
fixtures['/dashboard/issues/pending_leave']={date:'2026-12-21',issue:dashboardIssueDefinitions.find(issue=>issue.key==='pending_leave'),total:1,page:1,pageSize:25,items:[{id:'1',recordId:1,name:person.fullName,employeeCode:person.employeeCode,employeeId:1,detail:'Annual leave',date:'2026-12-22'}]};

globalThis.__compactReview={user:null,fixtures};
globalThis.document={body:{},documentElement:{dataset:{theme:'dark'}}};
const extraExports={
 'Dashboard.jsx':['DashboardContent'],'Payroll.jsx':['SalaryEditDialog'],'Reports.jsx':['Preview','ReportResults','ReportTable'],'ReportAnalytics.jsx':['AnalyticsWorkspace'],
 'IncomeTaxTab.jsx':['TaxBase','BracketEditor','Preview'],'PensionTab.jsx':['PensionForm'],
 'OtherTaxesTab.jsx':['OtherTaxDialog'],'DeductionsTab.jsx':['DeductionDialog'],
 'Settlements.jsx':['PaymentForm','SettlementDetails'],'Vacancies.jsx':['VacancyEditor','Applications','ApplicantProfile','CandidateProfile'],
 'Announcements.jsx':['AnnouncementEditor'],'EmployeeProfilePhoto.jsx':['PhotoEditor'],'AccessManagement.jsx':['AccessDialog'],
 'Letters.jsx':['NewLetter'],
 'StaffLoans.jsx':['EmployeePicker'],
 'DepartmentRequests.jsx':['MyRequests','NewRequest','RequestDetail','DepartmentTypes','TypeEditor','TypePicker','DepartmentPicker','RequestHistory','RequestActionForm'],
 'PerDiem.jsx':['DraftEditor','RateEditor','Rates','Requests','RequestDetail','WorkflowDialog','SettlementDialog'],
};
const server=await createServer({root,configFile:root+'vite.config.js',server:{middlewareMode:true},appType:'custom',plugins:[{
 name:'offline-compact-markup-review',enforce:'pre',transform(code,id,options){
  if(!options?.ssr)return;
  const path=id.split('?')[0];
  if(path.endsWith('/api/auth.jsx'))return `export function useAuth(){return {user:globalThis.__compactReview.user,status:'ready',locked:false,logout(){},login(){},changePassword(){},setLocked(){}};} export const usePermission=p=>useAuth().user.permissions.includes(p); export const AuthProvider=({children})=>children;`;
  if(path.endsWith('/pages/payrollResource.jsx')){
   // Mock only the request hook, keeping real loading/error presentation available for testing.
   const start=code.indexOf('export function useResource('),end=code.indexOf('export function ResourceState(');
   assert.ok(start>=0&&end>start,'Resource hook shape changed');
   return code.slice(0,start)+`export function useResource(path,query){globalThis.__compactReview.calls?.push({path,query});const state=globalThis.__compactReview.resourceStates?.[path];return {data:path?(globalThis.__compactReview.fixtures[path]??{items:[],total:0}):null,loading:false,error:'',...state,reload(){}};}`+code.slice(end);
  }
  // React's server renderer cannot render portals; keep real Modal markup inline for this check.
  if(path.endsWith('/components/Modal.jsx'))return code.replace("import { createPortal } from 'react-dom';",'const createPortal=node=>node;');
  if(path.includes('/pages/')){const names=extraExports[path.split('/').pop()];if(names)return code+'\nexport { '+names.join(',')+' };';}
 }
}]});
// Check each value belongs to its own headed cell, not just that it appears
// somewhere in the markup. These fixtures deliberately have separate values.
function assertTableFields(html,caption,fields){
 const table=[...html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/g)].map(m=>m[0]).find(t=>t.includes('>'+caption+'</caption>'));
 assert.ok(table,caption+' table missing');
 const text=markup=>markup.replace(/<[^>]*>/g,'').trim();
 const headers=[...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(m=>text(m[1]));
 const body=table.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1]??'';
 const row=body.match(/<tr\b[^>]*>([\s\S]*?)<\/tr>/)?.[1]??'';
 const cells=[...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(m=>text(m[1]));
 for(const [field,expected] of Object.entries(fields)){
  assert.equal(headers.filter(h=>h===field).length,1,caption+' needs one '+field+' heading');
  assert.equal(cells[headers.indexOf(field)],expected,caption+' '+field+' must occupy a dedicated cell');
 }
}
let checks=0;
try{
 const {ToastProvider}=await server.ssrLoadModule('/src/components/Toast.jsx');
 async function render(file,name='default',props={},location='/hr'){
  const module=await server.ssrLoadModule('/src/'+file);
  assert.equal(typeof module[name],'function',`${file}: ${name}`);
  const html=renderToStaticMarkup(React.createElement(StaticRouter,{location},React.createElement(ToastProvider,null,React.createElement(module[name],props))));
  assert.ok(!html.includes('NaN'),`${file}: invalid displayed number`);checks++;return html;
 }
 const departmentDialog=await render('pages/DepartmentDialog.jsx','default',{department:{id:1,code:'000',name:'Operations'},onClose(){},onSaved(){}});
 assert.ok(departmentDialog.includes('Department code')&&departmentDialog.includes('value="000"')&&departmentDialog.includes('readonly=""'),'Rename shows existing read-only department code');
 const newDepartmentDialog=await render('pages/DepartmentDialog.jsx','default',{department:null,onClose(){},onSaved(){}});
 assert.ok(newDepartmentDialog.includes('Assigned automatically')&&newDepartmentDialog.includes('readonly=""'),'New department code is auto-assigned');
  for(const roles of [['admin'],['hr'],['finance'],[]]){
  const user={...person,role:'employee',accessRoles:roles};user.permissions=permissionsFor(user);globalThis.__compactReview.user=user;
  for(const file of ['Retirement','Dashboard','TrainingDevelopment','PerformanceAppraisal','WorkspaceHome','Employees','DepartmentDetail','Attendance','QrAttendance','Leave','Payroll','CompanyCosts','PayrollSettings','Settlements','Approvals','AccessManagement','Announcements','Vacancies','Settings','Login','ChangePassword'])await render(`pages/${file}.jsx`);
  const departmentsPage=await render('pages/Departments.jsx');
  assert.match(departmentsPage,/<thead><tr><th[^>]*>Department code<\/th><th[^>]*>Department<\/th>/,'Department code is the first table column');
  assert.ok(departmentsPage.includes('Department name or code'),'Department search includes code');
  for(const file of ['Profile','History','Leave','Payslips','Scan'])await render(`pages/portal/${file}.jsx`,'default',{},'/portal');
  await render('pages/Vacancies.jsx','default',{employee:true},'/portal/vacancies');
  const leaveMarkup=await render('pages/Leave.jsx');
  assert.equal(leaveMarkup.includes('Leave types'),roles.includes('admin')||roles.includes('hr'),'Company-wide leave configuration leaked or disappeared');
  await render('pages/TrainingDevelopment.jsx','default',{employee:true},'/portal/training');
  const postings=await render('pages/Vacancies.jsx');
  assert.equal(postings.includes('Post vacancy'),roles.includes('admin')||roles.includes('hr'),'Posting controls leaked or disappeared');
  const access=await render('pages/AccessManagement.jsx','AccessDialog',{employee:person});
  assert.equal(access.includes('Grant access'),roles.includes('admin'),'Grant controls leaked or disappeared');
  await render('components/HrLayout.jsx');await render('pages/portal/PortalLayout.jsx');await render('pages/portal/PortalLayout.jsx','PortalHome',{},'/portal');
 }
 const user={...person,role:'employee',accessRoles:['admin']};user.permissions=permissionsFor(user);globalThis.__compactReview.user=user;
 const trainingCall={id:1,title:'Skill development',provider:'Training Center',description:'HR nominations',startOn:'2026-11-04',endOn:'2026-11-06',nominationDeadline:'2026-11-04',durationDays:3,status:'open',canNominate:true,version:1,trainingType:'medium_term',selectedEmployees:[{id:1,fullName:person.fullName,employeeCode:person.employeeCode,status:'active'}]};
 const trainingRecord={...trainingCall,id:2,callId:1,employeeId:1,fullName:person.fullName,employeeCode:person.employeeCode,status:'completed',remarks:'Completed successfully'};
 fixtures['/training/calls']={items:[trainingCall],total:1,today:'2026-11-04'};
 fixtures['/training/my-calls']={items:[Object.fromEntries(Object.entries(trainingCall).filter(([key])=>key!=='selectedEmployees'))],total:1,today:'2026-11-04'};
 fixtures['/training/employee-options']={items:trainingCall.selectedEmployees,total:1};
 const trainingMarkup=await render('pages/TrainingDevelopment.jsx');
 assertTableFields(trainingMarkup,'Training calls',{'Training':'Skill development','Provider':'Training Center','Start date':'2026-11-04','End date':'2026-11-06','Duration (days)':'3'});
 assert.match(trainingMarkup, /class="section-tabs" role="group" aria-label="Training sections"/);
 assert.match(trainingMarkup, /aria-pressed="true">Training calls<\/button>/);
 assert.match(trainingMarkup,/aria-label="Actions for training call Skill development"[^>]*aria-haspopup="menu"/);
 assert.ok(trainingMarkup.includes('>Details</button>')&&!trainingMarkup.includes('>Participants</button>'));

 const sectionGroup=await render('components/PageLayout.jsx','SectionTabs',{label:'Sections',items:[['one','One'],false,['two','Two']],value:'two',onChange(){}});
 assert.match(sectionGroup,/aria-pressed="false">One<\/button>/);
 assert.match(sectionGroup,/aria-pressed="true">Two<\/button>/);
 assert.equal((sectionGroup.match(/<button/g)||[]).length,2);
 const sectionTablist=await render('components/PageLayout.jsx','SectionTabs',{label:'Panels',items:[['one','One'],['two','Two']],value:'two',onChange(){},idPrefix:'shared'});
 assert.match(sectionTablist,/role="tablist"/);
 assert.match(sectionTablist,/id="shared-tab-one" aria-controls="shared-panel-one" aria-selected="false" tabindex="-1"/i);
 assert.match(sectionTablist,/id="shared-tab-two" aria-controls="shared-panel-two" aria-selected="true" tabindex="0"/i);
 const loanRow={id:1,loanCode:'LN-000001',employeeName:'Loan employee',employeeCode:'SL-1',departmentName:'Operations',positionName:'Loan officer',jobTitle:'Old title',loanTypeName:'Emergency',principalMinor:100000,currencyCode:'ETB',repaymentMonths:12,repaymentStartMonth:'2026-12-01',outstandingMinor:0,status:'draft',disbursedOn:null};
 fixtures['/staff-loans']={items:[{...loanRow,disbursedOn:'2026-11-20',status:'active',outstandingMinor:100000},{...loanRow,id:2,loanCode:'LN-000002',positionName:null,jobTitle:'Legacy title'},{...loanRow,id:3,loanCode:'LN-000003',departmentName:null,positionName:null,jobTitle:null}],total:3};
 const employeeList=await render('pages/Employees.jsx','EmployeeDirectoryTable',{rows:[person]});
 assert.ok(employeeList.includes('<span class="employee-name">'+person.fullName+'</span>'),'Employee directory names are not emphasized');
 const loansLayout=await render('pages/StaffLoans.jsx');
 assertTableFields(loansLayout,'Staff loans',{'Employee ID':'SL-1','Employee':'Loan employee','Repayment period (months)':'12','Repayment start month':'2026-12','Reserved':'—','Overdue':'—','Currency':'ETB'});
 assert.match(loansLayout,/<div class="page-toolbar" role="group" aria-label="Staff loan filters and actions">[\s\S]*?type="search"[\s\S]*?All repayment states[\s\S]*?New loan<\/button><\/div>/);
 assert.match(loansLayout,/<th[^>]*>Employee ID<\/th><th[^>]*>Employee<\/th><th[^>]*>Department<\/th><th[^>]*>Position<\/th><th[^>]*>Loan type<\/th><th[^>]*>Principal<\/th><th[^>]*>Disbursed date<\/th>/);
 assert.match(loansLayout,/<td[^>]*>SL-1<\/td><td[^>]*><span class="employee-name">Loan employee<\/span><\/td><td[^>]*>Operations<\/td><td[^>]*>Loan officer<\/td>/);
 assert.match(loansLayout,/<td[^>]*>Emergency<\/td><td[^>]*>1,000\.00<\/td><td[^>]*>2026-11-20<\/td>/);
 assert.match(loansLayout,/<td[^>]*>Emergency<\/td><td[^>]*>1,000\.00<\/td><td[^>]*>—<\/td>/);
 assert.match(loansLayout,/<td[^>]*>Operations<\/td><td[^>]*>Legacy title<\/td>/);
 assert.match(loansLayout,/<td[^>]*>—<\/td><td[^>]*>—<\/td>/);
 fixtures['/staff-loans/1']={...loanRow,version:1,quote:{monthlyMinor:8333},purpose:'QA linked loan',disbursedMinor:0,repaidMinor:0,reservedMinor:0,history:[]};
 fixtures['/staff-loans/1/repayments']={items:[],total:0,reservedMinor:0};
 const linkedLoan=await render('pages/StaffLoans.jsx','default',{},'/finance/staff-loans?loanId=1');
 assert.ok(linkedLoan.includes('role="dialog"')&&linkedLoan.includes('QA linked loan'),'Dashboard loan record opens exact loan details');
 assert.ok(linkedLoan.includes('<h2><span class="employee-name">Loan employee</span></h2>'),'Loan detail names remain regular weight');
 const invalidLoan=await render('pages/StaffLoans.jsx','default',{},'/hr/staff-loans?loanId=-1');
 assert.ok(!invalidLoan.includes('role="dialog"'),'Invalid loan link must not open a record');
 delete fixtures['/staff-loans/1'];delete fixtures['/staff-loans/1/repayments'];delete fixtures['/staff-loans'];
 const diemRate={id:1,version:2,travelType:'domestic',destination:'Adama',dailyRateMinor:125025,currencyCode:'ETB',description:'Destination rate',active:true};
 const diemRequest={id:1,requestCode:'PD-000001',employeeId:person.id,employeeCode:'E-1',employeeName:'Example Employee',departmentName:'Operations',positionName:'Officer',rateId:1,rateVersion:2,travelType:'domestic',destination:'Adama',departureDate:'2026-12-01',returnDate:'2026-12-05',eligibleDays:4,dailyRateMinor:125025,configuredRateMinor:125025,totalMinor:500100,currencyCode:'ETB',purpose:'Field visit',status:'draft',version:1,canEdit:true,canCancel:true,canOverride:true,canSubmit:true,paymentStatus:'not_applicable',advanceMinor:0,companyToday:'2026-12-24',history:[]};
 fixtures['/per-diem']={items:[diemRequest],total:1,summary:{total:1,drafts:1,pending:0,requestedMinor:'500100',awaitingPayment:0,advancedMinor:'0'}};
 fixtures['/per-diem/1']=diemRequest;
 fixtures['/per-diem/rates']={items:[diemRate],total:1,canManage:true};
 const diemMarkup=await render('pages/PerDiem.jsx');
 assertTableFields(diemMarkup,'Per diem travel requests',{'Daily rate (ETB)':'1,250.25','Rate override':'No'});
 assert.match(diemMarkup,/<div class="page-toolbar" role="group" aria-label="Per diem request filters and actions">[\s\S]*?type="search"[\s\S]*?All statuses[\s\S]*?New request<\/button><\/div>/);
 assert.match(diemMarkup,/<th[^>]*>Employee ID<\/th><th[^>]*>Employee<\/th><th[^>]*>Department<\/th><th[^>]*>Position<\/th>/);
 assert.match(diemMarkup,/<td[^>]*>E-1<\/td><td[^>]*><span class="employee-name">Example Employee<\/span><\/td><td[^>]*>Operations<\/td><td[^>]*>Officer<\/td>/);
 assert.ok(diemMarkup.includes('5,001.00')&&diemMarkup.includes('Per diem rates'));
 const rateList=await render('pages/PerDiem.jsx','Rates');
 assert.ok(rateList.includes('Add rate')&&rateList.includes('1,250.25')&&rateList.includes('Adama'));
 const draftDialog=await render('pages/PerDiem.jsx','DraftEditor',{request:diemRequest,onClose(){},onSaved(){}});
 for(const label of ['Departure date','Return date','Eligible days','Travel purpose','Rate override','Save draft','ETB 5,001.00'])assert.ok(draftDialog.includes(label),label);
 const rateDialog=await render('pages/PerDiem.jsx','RateEditor',{rate:diemRate,onClose(){},onSaved(){}});
 assert.ok(rateDialog.includes('Destination')&&rateDialog.includes('Active rate')&&rateDialog.includes('1,250.25'));
 const detail=await render('pages/PerDiem.jsx','RequestDetail',{id:1,onClose(){},onEdit(){},onCancel(){}});
 assert.ok(detail.includes('Edit draft')&&detail.includes('Cancel draft')&&detail.includes('Submit for approval')&&!detail.includes('Record advance'));
 const pendingDiem={...diemRequest,status:'pending',canEdit:false,canCancel:false,canSubmit:false,canApprove:true,canReject:true,history:[{id:1,action:'submit',actorName:'Registrar',occurredAt:'2026-12-24T09:00:00Z',note:'For approval'}]};
 fixtures['/per-diem/1']=pendingDiem;
 const pendingDetail=await render('pages/PerDiem.jsx','RequestDetail',{id:1,onClose(){},onEdit(){},onAction(){}});
 assert.ok(pendingDetail.includes('Workflow history')&&pendingDetail.includes('Submitted')&&pendingDetail.includes('>Approve</button>')&&pendingDetail.includes('>Reject</button>')&&!pendingDetail.includes('Edit draft'));
 const approvalDialog=await render('pages/PerDiem.jsx','WorkflowDialog',{action:'approve',request:pendingDiem,onClose(){},onSaved(){}});
 assert.ok(approvalDialog.includes('Approve request')&&approvalDialog.includes('does not release funds'));
 const approvedDiem={...pendingDiem,status:'approved',canApprove:false,canReject:false,canPay:true,paymentStatus:'awaiting',approvalDate:'2026-12-24'};
 fixtures['/per-diem/1']=approvedDiem;
 const approvedDetail=await render('pages/PerDiem.jsx','RequestDetail',{id:1,onClose(){},onEdit(){},onAction(){}});
 assert.ok(approvedDetail.includes('Record advance')&&approvedDetail.includes('Awaiting advance')&&!approvedDetail.includes('>Reject</button>'));
 const advanceDialog=await render('pages/PerDiem.jsx','WorkflowDialog',{action:'pay',request:approvedDiem,onClose(){},onSaved(){}});
 for(const label of ['Advance amount (ETB)','Payment date','Payment method','Payment reference','actually been paid','5,001.00'])assert.ok(advanceDialog.includes(label),label);
 fixtures['/per-diem/1']={...approvedDiem,canPay:false,paymentStatus:'recorded',advance:{amountMinor:300001,paidOn:'2026-12-24',paymentMethod:'bank_transfer',paymentReference:'Reference-1',recordedBy:'Finance User'}};
 const paidDetail=await render('pages/PerDiem.jsx','RequestDetail',{id:1,onClose(){},onEdit(){},onAction(){}});
 assert.ok(paidDetail.includes('Advance recorded')&&paidDetail.includes('3,000.01')&&paidDetail.includes('Reference-1')&&!paidDetail.includes('Record advance'));
 const recRequest={...approvedDiem,advanceMinor:300001,canPay:false,canReconcile:true,settlementStatus:'unreconciled',paymentStatus:'recorded'};
 fixtures['/per-diem/1']=recRequest;
 const beforeRec=await render('pages/PerDiem.jsx','RequestDetail',{id:1,onClose(){},onEdit(){},onAction(){}});
 assert.ok(beforeRec.includes('Prepare reconciliation')&&beforeRec.includes('Unreconciled')&&!beforeRec.includes('Confirm settlement'));
 const reconDialog=await render('pages/PerDiem.jsx','SettlementDialog',{action:'reconcile',request:recRequest,onClose(){},onSaved(){}});
 for(const label of ['Actual departure','Actual return','Actual eligible days','No travel occurred','Supporting record reference','Actual entitlement','Additional payment','2,000.99','Save reconciliation'])assert.ok(reconDialog.includes(label),label);
 const recData={status:'pending',actualDepartureDate:'2026-12-01',actualReturnDate:'2026-12-05',actualEligibleDays:4,dailyRateMinor:125025,advanceMinor:300001,actualTotalMinor:500100,balanceMinor:200099,reason:'Verified',evidenceReference:'Trip order',preparedBy:'Finance user',lastPreparedBy:'Finance user'};
 const awaiting={...recRequest,canSettle:true,settlementStatus:'pending',actualEligibleDays:4,actualTotalMinor:500100,balanceMinor:200099,actualReturnDate:'2026-12-05',reconciliation:recData,settlementEarliest:'2026-12-24'};
 fixtures['/per-diem/1']=awaiting;
 fixtures['/per-diem']={items:[awaiting],total:1,summary:{unreconciled:0,pendingSettlement:1,settled:0,additionalDueMinor:'200099',refundDueMinor:'0',settledTotalMinor:'0'}};
 const settlements=await render('pages/PerDiem.jsx','Requests',{settlementView:true},'/finance/per-diem');
 for(const label of ['Per diem settlements','All settlement states','Actual (ETB)','Final balance (ETB)','Additional due (ETB)','2,000.99','Awaiting confirmation'])assert.ok(settlements.includes(label),label);
 assert.ok(!settlements.includes('New request'));
 const reconDetail=await render('pages/PerDiem.jsx','RequestDetail',{id:1,onClose(){},onEdit(){},onAction(){}});
 assert.ok(reconDetail.includes('Edit reconciliation')&&reconDetail.includes('Confirm settlement')&&reconDetail.includes('Trip order')&&reconDetail.includes('Awaiting confirmation'));
 const finalDialog=await render('pages/PerDiem.jsx','SettlementDialog',{action:'settle',request:awaiting,onClose(){},onSaved(){}});
 assert.ok(finalDialog.includes('Confirm final settlement')&&finalDialog.includes('Payment / refund reference')&&finalDialog.includes('exact additional payment'));
 const refundDialog=await render('pages/PerDiem.jsx','SettlementDialog',{action:'settle',request:{...awaiting,reconciliation:{...recData,balanceMinor:-300001,actualTotalMinor:0}},onClose(){},onSaved(){}});
 assert.ok(refundDialog.includes('Refund to company')&&refundDialog.includes('Refund received date')&&refundDialog.includes('exact refund'));
 const zeroDialog=await render('pages/PerDiem.jsx','SettlementDialog',{action:'settle',request:{...awaiting,reconciliation:{...recData,balanceMinor:0,actualTotalMinor:300001}},onClose(){},onSaved(){}});
 assert.ok(zeroDialog.includes('No transfer')&&zeroDialog.includes('no additional payment or refund')&&!zeroDialog.includes('Payment / refund reference'));
 fixtures['/per-diem/1']={...awaiting,canReconcile:false,canSettle:false,settlementStatus:'settled',settlementDate:'2026-12-24',reconciliation:{...recData,status:'settled',confirmedBy:'Reviewer',paymentMethod:'bank_transfer',paymentReference:'Final reference'}};
 const closedDetail=await render('pages/PerDiem.jsx','RequestDetail',{id:1,onClose(){},onEdit(){},onAction(){}});
 assert.ok(closedDetail.includes('Final reference')&&closedDetail.includes('Reviewer')&&!closedDetail.includes('Confirm settlement')&&!closedDetail.includes('Edit reconciliation'));
 const linkedDiem=await render('pages/PerDiem.jsx','default',{},'/finance/per-diem?perDiemId=1&view=settlements');
 assert.ok(linkedDiem.includes('role="dialog"')&&linkedDiem.includes('PD-000001')&&linkedDiem.includes('aria-pressed="true">Settlements'),'Dashboard per diem link opens the appropriate settlement record');
 const priorDiemUser=globalThis.__compactReview.user;
 const financeDiem={...person,role:'employee',accessRoles:['finance']};financeDiem.permissions=permissionsFor(financeDiem);globalThis.__compactReview.user=financeDiem;
 fixtures['/per-diem/rates']={...fixtures['/per-diem/rates'],canManage:false};
 assert.ok(!(await render('pages/PerDiem.jsx','default',{},'/finance/per-diem')).includes('New request'));
 assert.ok(!(await render('pages/PerDiem.jsx','Rates',{},'/finance/per-diem')).includes('Add rate'));
 globalThis.__compactReview.user=priorDiemUser;
 for(const key of ['/per-diem','/per-diem/1','/per-diem/rates'])delete fixtures[key];
 {
 const prevRequestUser=globalThis.__compactReview.user;
 const requestDept={id:1,code:'000',name:'Operations',canReadInbox:false,canManageInbox:false,canManageTypes:false};
 const requestType={id:1,departmentId:1,name:'Stationery',description:'Office supplies',active:true,version:1};
 const sampleRequest={id:1,unread:true,requestCode:'REQ-000001',requesterName:'Example Employee',requesterEmployeeCode:'E-1',requesterDepartmentName:'Operations',
   departmentId:1,departmentName:'Operations',departmentCode:'000',requestTypeName:'Stationery',subject:'Request office supplies',description:'Synthetic details',
   priority:'high',status:'pending',submittedOn:'2026-12-25',requiredBy:'2026-12-30',version:1,canCancel:true};
 fixtures['/requests']={items:[sampleRequest],total:1,companyToday:'2026-12-25',summary:{total:1,pending:1,inProgress:0,completed:0},departments:[requestDept]};
 fixtures['/requests/1']=sampleRequest;fixtures['/requests/departments']={items:[requestDept],total:1};
 fixtures['/requests/types']={items:[requestType],total:1,canManage:false,generalRequestAvailable:true};
 for(const [roles,location] of [[[],'/portal/requests'],[['hr'],'/hr/requests'],[['finance'],'/finance/requests'],[['admin'],'/hr/requests']]){
   const u={...person,role:'employee',accessRoles:roles};u.permissions=permissionsFor(u);globalThis.__compactReview.user=u;
   const markup=await render('pages/DepartmentRequests.jsx','default',{},location);
   for(const label of ['Requests','REQ-000001','Request office supplies','Receiving department','Request type','Required by','New request','Pending'])assert.ok(markup.includes(label),location+' '+label);
   assert.match(markup,/<div class="page-toolbar" role="group" aria-label="My requests filters and actions">[\s\S]*?type="search"[\s\S]*?All departments[\s\S]*?All statuses[\s\S]*?All priorities[\s\S]*?New request<\/button><\/div>/);
   assert.equal(markup.includes('Request types'),roles.includes('admin'));
 }
 const form=await render('pages/DepartmentRequests.jsx','NewRequest',{today:'2026-12-25',onClose(){},onSaved(){}},'/portal/requests');
 for(const label of ['Example Employee','Receiving department','Find department by code or name','Subject','Priority','Required-by date','Details','Submit request'])assert.ok(form.includes(label),label);
 const detail=await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,onClose(){},onChanged(){}},'/portal/requests');
 assert.ok(detail.includes('Synthetic details')&&detail.includes('Withdraw request')&&detail.includes('E-1'));
 const communicated={...sampleRequest,canCommunicate:true,latestActivityId:3,comments:[{id:2,actorName:'Example Employee',comment:'Private document requested',occurredAt:'2026-12-25T09:00:00Z',occurredOn:'2026-12-25',occurredTime:'12:00'}],attachments:[{id:3,actorName:'Example Employee',fileName:'Example.pdf',byteSize:2048,occurredOn:'2026-12-25'}]};
 fixtures['/requests/1']=communicated;
 const ownCommunication=await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,onClose(){},onChanged(){}},'/portal/requests');
 for(const label of ['Private document requested','Add comment','Post comment','Example.pdf','Download Example.pdf','Choose attachment','Maximum 5 MB','Upload'])assert.ok(ownCommunication.includes(label),label);
 assert.ok(!ownCommunication.includes('storage_id'));
 const unreadRows=await render('pages/DepartmentRequests.jsx','MyRequests',{},'/portal/requests');
 assert.ok(unreadRows.includes('Unread only')&&unreadRows.includes('>Unread</span>'));
 fixtures['/requests/1']={...sampleRequest,status:'completed',canCancel:false};
 assert.ok(!(await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,onClose(){},onChanged(){}})).includes('Withdraw request'));
 const chooser=await render('pages/DepartmentRequests.jsx','TypePicker',{department:requestDept,type:null,onChoose(){}});
 assert.ok(chooser.includes('General request')&&chooser.includes('Stationery'));
 fixtures['/requests/types']={...fixtures['/requests/types'],canManage:true};
 const types=await render('pages/DepartmentRequests.jsx','DepartmentTypes',{department:{...requestDept,canManageTypes:true}});
 assert.ok(types.includes('Add type')&&types.includes('Stationery')&&types.includes('Active'));
 const editor=await render('pages/DepartmentRequests.jsx','TypeEditor',{department:requestDept,type:requestType,onClose(){},onSaved(){}});
 assert.ok(editor.includes('Active request type')&&editor.includes('Save')&&editor.includes('Stationery'));
 const history=[{id:1,version:1,fromStatus:null,toStatus:'pending',actorName:'Example Employee',note:'',occurredAt:'2026-12-25T09:00:00Z',occurredOn:'2026-12-25',occurredTime:'12:00'},
  {id:2,version:2,fromStatus:'pending',toStatus:'accepted',actorName:'Authorized Officer',note:'Prepared for processing',occurredAt:'2026-12-25T10:00:00Z',occurredOn:'2026-12-25',occurredTime:'13:00'}];
 const incoming={...sampleRequest,canCancel:false,isOwnRequest:false,actions:['accept','reject'],history:[history[0]]};
 fixtures['/requests/inbox']={...fixtures['/requests'],items:[incoming]};
 fixtures['/requests/inbox/1']=incoming;
 const incomingUser={...person,role:'employee',accessRoles:[],customGrants:[{scopeType:'departments',departmentIds:[1],permissions:['requests.inbox.read','requests.inbox.manage']}]};
 incomingUser.permissions=permissionsFor(incomingUser);globalThis.__compactReview.user=incomingUser;
 const tabs=await render('pages/DepartmentRequests.jsx','default',{},'/hr/requests');
 assert.ok(tabs.includes('Incoming requests')&&!tabs.includes('Request types'));
 const incomingPage=await render('pages/DepartmentRequests.jsx','MyRequests',{inbox:true},'/hr/requests');
 for(const label of ['Incoming requests filters','REQ-000001','Employee ID','Requester','Example Employee','E-1','Receiving department','Request office supplies'])assert.ok(incomingPage.includes(label),label);
 assert.ok(!incomingPage.includes('New request'));
 const linkedInbox=await render('pages/DepartmentRequests.jsx','default',{},'/hr/requests?requestId=1&view=inbox');
 assert.ok(linkedInbox.includes('role="dialog"')&&linkedInbox.includes('>Accept</button>')&&linkedInbox.includes('>Reject</button>'),'Dashboard request link opens the authorized inbox record');
 const pendingInbox=await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,inbox:true,onClose(){},onChanged(){}});
 assert.ok(pendingInbox.includes('>Accept</button>')&&pendingInbox.includes('>Reject</button>')&&pendingInbox.includes('Request history')&&pendingInbox.includes('Submitted')&&!pendingInbox.includes('Withdraw request'));
 const rejectedForm=await render('pages/DepartmentRequests.jsx','RequestActionForm',{action:'reject',note:'',onChange(){},onSubmit(){}});
 assert.ok(rejectedForm.includes('Rejection reason')&&rejectedForm.includes('required')&&rejectedForm.includes('visible to the requester'));
 fixtures['/requests/inbox/1']={...incoming,...communicated,canCommunicate:false,actions:[],history:[history[0]]};
 const readOnly=await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,inbox:true,onClose(){},onChanged(){}});
 assert.ok(!readOnly.includes('>Accept</button>')&&!readOnly.includes('>Reject</button>')&&readOnly.includes('Request history'));
 assert.ok(readOnly.includes('Private document requested')&&readOnly.includes('Download Example.pdf')&&!readOnly.includes('Post comment')&&!readOnly.includes('Choose attachment'));
 fixtures['/requests/inbox/1']={...incoming,isOwnRequest:true};
 const selfInbox=await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,inbox:true,onClose(){},onChanged(){}});
 assert.ok(selfInbox.includes('Another authorized officer must handle it')&&!selfInbox.includes('>Accept</button>'));
 fixtures['/requests/inbox/1']={...incoming,status:'accepted',version:2,actions:['start'],history};
 const acceptedInbox=await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,inbox:true,onClose(){},onChanged(){}});
 assert.ok(acceptedInbox.includes('Start processing')&&acceptedInbox.includes('Authorized Officer')&&acceptedInbox.includes('Prepared for processing'));
 fixtures['/requests/inbox/1']={...incoming,status:'in_progress',version:3,actions:['complete'],history};
 assert.ok((await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,inbox:true,onClose(){},onChanged(){}})).includes('Complete request'));
 fixtures['/requests/1']={...sampleRequest,status:'accepted',canCancel:false,history};
 const ownHistory=await render('pages/DepartmentRequests.jsx','RequestDetail',{id:1,onClose(){},onChanged(){}},'/portal/requests');
 assert.ok(ownHistory.includes('Authorized Officer')&&ownHistory.includes('Prepared for processing')&&!ownHistory.includes('Start processing')&&!ownHistory.includes('Withdraw request'));
 delete fixtures['/requests/inbox'];delete fixtures['/requests/inbox/1'];

 globalThis.__compactReview.user=prevRequestUser;
 for(const key of ['/requests','/requests/1','/requests/departments','/requests/types'])delete fixtures[key];
 }


 assert.match(trainingMarkup,/<div class="page-toolbar" role="group" aria-label="Training call filters and actions">[\s\S]*?type="search"[\s\S]*?All statuses[\s\S]*?All training types[\s\S]*?Post training call<\/button><\/div>/,'Post training call must occupy the same four-control toolbar');
 const oldTrainingUser=globalThis.__compactReview.user;
 const trainingViewer={...person,role:'employee',accessRoles:[],customGrants:[{scopeType:'all',permissions:['training.admin_read']}]};
 trainingViewer.permissions=permissionsFor(trainingViewer);globalThis.__compactReview.user=trainingViewer;
 const trainingViewerMarkup=await render('pages/TrainingDevelopment.jsx');
 assert.ok(trainingViewerMarkup.includes('aria-label="Training call filters and actions"')&&!trainingViewerMarkup.includes('Post training call'),'Read-only training viewers retain the three-filter toolbar');
 globalThis.__compactReview.user=oldTrainingUser;
 for(const value of ['Training and HCD','Training calls','Training records','Skill development','Training Center','Training type','Medium term','Selected employees','Post training call'])assert.ok(trainingMarkup.includes(value),`Missing training page: ${value}`);
 const portalTraining=await render('pages/TrainingDevelopment.jsx','default',{employee:true},'/portal/training');
 assert.ok(portalTraining.includes('Training and HCD')&&portalTraining.includes('Skill development')&&portalTraining.includes('My training records')&&!portalTraining.includes('Post training call')&&!portalTraining.includes('Nominate</button>'));
 for(const [name,props,labels] of [
  ['TrainingCallDialog',{call:trainingCall,today:'2026-11-04',onClose(){},onSaved(){}},['Training title','Provider','Training type','Short term','Medium term','Long term','Selected employees','Choose employees for the training call','Nomination deadline','Description / eligibility']],
  ['TrainingRecordDialog',{employee:person,call:trainingCall,today:'2026-11-04',onClose(){},onSaved(){}},['Nominate participant','Nominate','Training status','Remarks']],
  ['TrainingRecordDialog',{record:trainingRecord,today:'2026-11-06',onClose(){},onSaved(){}},['Edit training record','Completed','Completed successfully']],
  ['TrainingDetail',{record:trainingRecord,onClose(){}},['Participant','Completed successfully','3 days']],
 ]){const markup=await render('pages/TrainingDevelopment.jsx',name,props);for(const value of labels)assert.ok(markup.includes(value),`Missing training ${name}: ${value}`);}
 fixtures['/letters']={items:[{id:1,employeeName:person.fullName,employeeCode:person.employeeCode,kind:'promotion',subject:'Promotion notice',status:'pending',canApprove:true}],total:1};
 const letterMarkup=await render('pages/Letters.jsx');
 assertTableFields(letterMarkup,'Employee letters',{'Employee ID':'E-1','Employee':'Example Employee','Letter type':'Promotion','Subject':'Promotion notice'});
 for(const value of ['Letters','Templates','Letterhead','New letter','Promotion notice','Pending approval','Review'])assert.ok(letterMarkup.includes(value),`Missing letters page: ${value}`);
 assert.match(letterMarkup, /class="badge warn">Pending approval<\/span>/, 'Pending letters must use the warning palette');
 const issuedFixture=fixtures['/letters'].items[0];
 fixtures['/letters']={items:[{...issuedFixture,status:'issued',canApprove:false}],total:1};
 const issuedMarkup=await render('pages/Letters.jsx');
 assert.match(issuedMarkup, /class="badge ok">Issued<\/span>/);
 fixtures['/letters']={items:[issuedFixture],total:1};
 const legacyBadge=await render('components/Table.jsx','Badge',{tone:'success',children:'Legacy'});
 assert.match(legacyBadge, /class="badge ok">Legacy<\/span>/);
 const unknownBadge=await render('components/Table.jsx','Badge',{tone:'not-defined',children:'Unknown'});
 assert.match(unknownBadge, /class="badge neutral">Unknown<\/span>/);

 const letterTemplates={data:{items:[{id:1,kind:'promotion',name:'Promotion notice',active:true},{id:2,kind:'promotion',name:'Management promotion',active:true},{id:3,kind:'custom',name:'General correspondence',active:true},{id:4,kind:'termination',name:'Retired template',active:false}]},loading:false,error:'',reload(){}};
 fixtures['/letters/employees']={items:[{id:person.id,employeeName:person.fullName,employeeCode:person.employeeCode,department:person.department,position:person.position}],total:1};
 fixtures['/staff-loans/employees']={items:[{id:person.id,employeeName:person.fullName,employeeCode:person.employeeCode,departmentName:person.department}],total:1};
 fixtures['/per-diem/employees']={items:[{id:person.id,employeeName:person.fullName,employeeCode:person.employeeCode,departmentName:person.department,positionName:person.position,canOverride:true}],total:1};
 globalThis.__compactReview.calls=[];
 const newLetter=await render('pages/Letters.jsx','NewLetter',{templates:letterTemplates,onClose(){},onSaved(){}});
 assert.match(newLetter,/<optgroup label="Promotion">[\s\S]*?<option value="1">Promotion notice<\/option>[\s\S]*?<option value="2">Management promotion<\/option>/);
 assert.match(newLetter,/<optgroup label="Custom letter"><option value="3">General correspondence<\/option>/);
 assert.ok(!newLetter.includes('Retired template')&&!newLetter.includes('aria-label="Letter type"'));
 assert.ok(newLetter.includes('Search by Employee ID or name')&&!newLetter.includes(person.fullName)&&!newLetter.includes('Matching employees')&&!newLetter.includes('Choose employee'));
 assert.ok(!globalThis.__compactReview.calls.some(c=>c.path==='/letters/employees'),'Opening New letter must not request the employee directory');

 assert.match(newLetter,/role="combobox" aria-haspopup="dialog" aria-expanded="false"/);
 const loanPicker=await render('pages/StaffLoans.jsx','EmployeePicker',{employee:null,onChoose(){}});
 assert.ok(loanPicker.includes('Search by Employee ID or name')&&loanPicker.includes('role="combobox"')&&!loanPicker.includes('<select'));
 const selectedLoan=await render('pages/StaffLoans.jsx','EmployeePicker',{employee:fixtures['/staff-loans/employees'].items[0],onChoose(){}});
 assert.ok(selectedLoan.includes(person.fullName)&&selectedLoan.includes('Change')&&!selectedLoan.includes('role="combobox"'));
 const newDiem=await render('pages/PerDiem.jsx','DraftEditor',{request:null,onClose(){},onSaved(){}});
 assert.ok(newDiem.includes('Search employee ID or name')&&newDiem.includes('role="combobox"')&&newDiem.includes('Search destination rates'));
 const deductionsPicker=await render('pages/DeductionsTab.jsx','default',{},'/hr/payroll-settings?tab=other-deductions');
 assert.ok(deductionsPicker.includes('role="combobox"')&&!deductionsPicker.includes('<select'));
 const bookmarkedDeductions=await render('pages/DeductionsTab.jsx','default',{},'/hr/payroll-settings?tab=other-deductions&employee=1');
 assert.ok(bookmarkedDeductions.includes(person.fullName)&&bookmarkedDeductions.includes('Change')&&!bookmarkedDeductions.includes('role="combobox"'));
 assert.ok(globalThis.__compactReview.calls.some(c=>c.path==='/employees'&&c.query.scope==='deductions.read'),'Bookmarked deductions retain scoped employee lookup');
 const directoryMatches=await render('components/EmployeeSearchOverlay.jsx','EmployeeSearchResults',{search:'Example',page:1,pageSize:20,path:'/employees',query:{scope:'deductions.read'},onChoose(){},onPage(){}});
 assert.ok(directoryMatches.includes('employee-match-row')&&directoryMatches.includes(person.fullName)&&!directoryMatches.includes('<select'));
 assert.ok(directoryMatches.includes('<span class="employee-name">'+person.fullName+'</span>'),'Directory employee names should use regular weight');
 assert.ok(globalThis.__compactReview.calls.some(c=>c.path==='/employees'&&c.query.search==='Example'&&c.query.scope==='deductions.read'),'Deductions overlay retains scoped employee lookup');
 const paths=['/letters/employees','/staff-loans/employees','/per-diem/employees'];
 assert.ok(!globalThis.__compactReview.calls.some(c=>paths.includes(c.path)),'Do not request the employee directory until the user searches');
 const resultProps={search:'E-1',page:1,pageSize:20,onPage(){},onChoose(){}};
 for(const path of paths){
  const matches=await render('components/EmployeeSearchOverlay.jsx','EmployeeSearchResults',{...resultProps,path});
  assert.match(matches,/aria-label="Matching employees"/);
  for(const value of ['employee-match-row','type="button"','E-1','Example Employee','Operations'])assert.ok(matches.includes(value),path+' missing '+value);
  if(path!=='/staff-loans/employees')assert.ok(matches.includes('Officer'));
  assert.ok(!matches.includes('<select')&&!matches.includes('class="table"'));
  assert.ok(globalThis.__compactReview.calls.some(c=>c.path===path&&c.query.search==='E-1'&&c.query.page===1),'Lookup must retain feature-specific API: '+path);
 }
 fixtures['/letters/employees']={items:[fixtures['/letters/employees'].items[0]],total:42};
 const paginated=await render('components/EmployeeSearchOverlay.jsx','EmployeeSearchResults',{...resultProps,path:'/letters/employees',page:2});
 assert.ok(paginated.includes('employee-search-pagination')&&paginated.includes('42 employees'));
 assert.ok(globalThis.__compactReview.calls.some(c=>c.path==='/letters/employees'&&c.query.page===2&&c.query.pageSize===20));
 fixtures['/letters/employees']={items:[],total:0};
 const noMatch=await render('components/EmployeeSearchOverlay.jsx','EmployeeSearchResults',{...resultProps,path:'/letters/employees',search:'missing',emptyMessage:'No employees match your search.'});
 assert.ok(noMatch.includes('No employees match your search.')&&!noMatch.includes('employee-match-row'));
 globalThis.__compactReview.resourceStates={'/letters/employees':{loading:true}};
 const loadingMatches=await render('components/EmployeeSearchOverlay.jsx','EmployeeSearchResults',{...resultProps,path:'/letters/employees'});
 assert.ok(loadingMatches.includes('Searching employees')&&!loadingMatches.includes('employee-match-row'));
 globalThis.__compactReview.resourceStates={'/letters/employees':{error:'Could not load employees'}};
 const errorMatches=await render('components/EmployeeSearchOverlay.jsx','EmployeeSearchResults',{...resultProps,path:'/letters/employees'});
 assert.ok(errorMatches.includes('Could not load employees')&&errorMatches.includes('Try again'));
 delete globalThis.__compactReview.resourceStates;
 for(const path of paths)delete fixtures[path];
 delete globalThis.__compactReview.calls;
 const move={id:1,employeeId:1,employeeCode:'E-1',fullName:'Example Employee',kind:'promotion',fromAssignment:{departmentName:'Operations',positionName:'Officer',jobGradeName:'Grade I'},toAssignment:{departmentName:'Operations',positionName:'Officer',jobGradeName:'Grade II'},salaryApplied:true,recordedOn:'2026-12-18',reason:'Annual review',recordedBy:'HR',approvedBy:'Administrator'};
 fixtures['/employees/progress']={items:[move],total:1};
 const progressMarkup=await render('pages/EmployeesProgress.jsx');
 assertTableFields(progressMarkup,'Employee progress history',{'Employee ID':'E-1','Employee':'Example Employee','Previous department':'Operations','Previous position':'Officer','Previous job grade':'Grade I','New department':'Operations','New position':'Officer','New job grade':'Grade II'});
 assert.match(progressMarkup, /<div class="page-toolbar" role="group" aria-label="Employee progress filters and actions">[\s\S]*?type="search"[\s\S]*?All progress types[\s\S]*?Record progress<\/button><\/div>/);

 for(const label of ['Employees Progress','Record progress','Promotion','Grade I','Grade II','New package','Lateral transfer','Demotion'])assert.ok(progressMarkup.includes(label),`Missing progress page: ${label}`);
 const progressDetail=await render('pages/EmployeesProgress.jsx','ProgressDetail',{record:move,onClose(){}});
 for(const label of ['Annual review','Approved by','New position/job-grade package applied','Administrator'])assert.ok(progressDetail.includes(label),`Missing progress detail: ${label}`);
 fixtures['/employees/lookups']={writeDepartments:[{id:1,name:'Operations'}]};
 fixtures['/employees/positions']={items:[{id:1,name:'Officer',departmentId:1,basicMinor:100000,allowanceMinor:0,requiresJobGrade:true}],total:1};
 fixtures['/positions/1/grades']={items:[{id:1,name:'Grade I',basicMinor:100000,allowanceMinor:0}],total:1};
 const progressFormMarkup=await render('pages/EmployeesProgress.jsx','ProgressDialog',{employee:{...person,departmentName:'Operations',positionName:'Officer',jobGradeId:1,jobGradeName:'Grade I'},onClose(){},onSaved(){}});
 for(const label of ['Progress type','New department','New position','Job grade','Reason','current salary will be kept'])assert.ok(progressFormMarkup.includes(label),`Missing progress form: ${label}`);
 assert.ok((await render('components/HrLayout.jsx','default',{},'/hr/employees-progress')).includes('Employees Progress'));
 for(const roles of [['finance'],[]]){
  const u={...person,role:'employee',accessRoles:roles};u.permissions=permissionsFor(u);globalThis.__compactReview.user=u;
  assert.ok(!(await render('components/HrLayout.jsx','default',{},roles.length?'/finance':'/hr')).includes('Employees Progress'));
 }
 const progressViewer={...person,role:'employee',accessRoles:[],customGrants:[{scopeType:'departments',departmentIds:[1],permissions:['employees.read','employees.progress.read']}]};
 progressViewer.permissions=permissionsFor(progressViewer);globalThis.__compactReview.user=progressViewer;
 const readOnlyProgress=await render('pages/EmployeesProgress.jsx');
 assert.ok(readOnlyProgress.includes('Promotion')&&!readOnlyProgress.includes('Record progress'),'Progress viewer must not see the write action');
 globalThis.__compactReview.user=user;

 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;
  await render('components/HrLayout.jsx');await render('components/Skeleton.jsx','default',{variant:'dashboard'});
  for(const route of ['employees-progress','letters','leave','training','appraisals']){
   for(const workspace of ['hr','finance']){
    const shell=await render('components/HrLayout.jsx','default',{},`/${workspace}/${route}`);
    assert.ok(shell.includes('aria-label="Audit bottom bar"')&&shell.includes('has-audit-footer'),`Missing audit bar: ${workspace}/${route} (${theme})`);
   }
  }
  const metricMarkup=await render('pages/Dashboard.jsx','DashboardContent',{data:fixtures['/dashboard']});
  const incompleteMarkup=await render('pages/Dashboard.jsx','DashboardContent',{data:{...fixtures['/dashboard'],
    recentAttendance:[{id:1,employeeName:'Example Employee',employeeCode:'E-1',date:'2026-10-30',status:'incomplete'}]}});
  assert.match(incompleteMarkup, /class="badge warn">Incomplete<\/span>/, 'Dashboard and attendance must use the same warning palette');

  assert.equal((metricMarkup.match(/<span hidden="" aria-hidden="true" class="day-metric-icon day-metric-/g)||[]).length,7,'All dashboard metric icons must be decorative and hidden by default');
  const fullDashboard=await render('pages/Dashboard.jsx');
  assert.match(fullDashboard, /aria-controls="dashboard-essential-issues" aria-expanded="true">Hide essential issues<\/button>/);
  for(const issue of dashboardIssueDefinitions){
   assert.ok(fullDashboard.includes(issue.label)&&fullDashboard.includes('/hr/'+issue.module+'?dashboardIssue='+issue.key),'Missing issue shortcut: '+issue.key);
  }
  const fullIssues=fullDashboard.slice(fullDashboard.indexOf('<aside id="dashboard-essential-issues"'));
  assert.equal((fullIssues.match(/class="card dashboard-issue-summary"/g)||[]).length,1,'All priority groups belong to one card');
  assert.equal((fullIssues.match(/class="dashboard-issue-group dashboard-issue-(urgent|pending|upcoming)"/g)||[]).length,3);
  assert.equal((fullIssues.match(/class="dashboard-issue-row"/g)||[]).length,dashboardIssueDefinitions.length,'Retain every accessible issue row');
  assert.equal((fullIssues.match(/class="dashboard-issue-link"/g)||[]).length,dashboardIssueDefinitions.length,'Every known issue count, including zero, remains clickable');
  const clusters=[...fullIssues.matchAll(/<details class="dashboard-issue-cluster"([^>]*)>([\s\S]*?)<\/details>/g)];
  assert.equal(clusters.length,4,'Four related issue categories should collapse within existing priority groups');
  assert.equal(dashboardIssueDefinitions.length-clusters.reduce((n,cluster)=>n+(cluster[2].match(/class="dashboard-issue-row"/g)||[]).length-1,0),21,'21 main rows with every issue still available');
  for(const [i,[label,keys]] of [['Employee records &amp; probation',['missing_salary','probation_ended']],['Payroll &amp; settlements',['unpaid_payroll','payroll_approvals','loan_fund_transfer']],['Staff loans',['loan_approval','loan_disbursement']],['Per diem',['per_diem_approval','per_diem_advance','per_diem_settlement']]].entries()){
   const [,detailsAttrs,body]=clusters[i],header=body.slice(0,body.indexOf('</summary>'));
   const total=keys.reduce((sum,key)=>sum+fixtures['/dashboard/issues'].issues.find(issue=>issue.key===key).count,0);
   assert.ok(!detailsAttrs.includes('open'),'Groups start collapsed for a compact panel');
   assert.ok(header.includes(`${label}: ${total} alerts`)&&header.includes(`<span class="dashboard-issue-count dashboard-issue-count-${total>0?'positive':'neutral'}">${total}</span>`),'Combined counter is always visible in the disclosure summary');
   for(const key of keys)assert.ok(body.includes(`?dashboardIssue=${key}`),`${key} retains its individual link`);
   assert.ok(!header.includes('<a ')&&!header.includes('<button'),'Native summary is the only header control');
  }
  assert.equal((fullIssues.match(/class="[^"]*dashboard-issue-chevron[^"]*"/g)||[]).length,dashboardIssueDefinitions.length+4);
  assert.match(fullIssues,/<span class="dashboard-issue-count dashboard-issue-count-neutral">0<\/span>/,'Zero count must be neutral');
  assert.match(fullIssues,/<span class="dashboard-issue-count dashboard-issue-count-positive">1<\/span>/,'Positive count should use its priority tone');
  assert.match(fullIssues,/aria-label="Incomplete attendance: 0"/,'Preserve accessible count in issue link');
  const scopedIssues=await render('pages/Dashboard.jsx','DashboardContent',{
   data:fixtures['/dashboard'],
   issues:{data:{issues:[{key:'pending_leave',count:4},{key:'retirement_reached',count:null},{key:'unknown_issue',count:5}]}}
  },'/finance');
  const scoped= scopedIssues.slice(scopedIssues.indexOf('<aside id="dashboard-essential-issues"'));
  assert.equal((scoped.match(/class="dashboard-issue-row"/g)||[]).length,2,'Do not introduce unreturned or unrecognized categories');
  assert.equal((scoped.match(/class="dashboard-issue-link"/g)||[]).length,1,'An unconfigured count should not navigate');
  assert.equal((scoped.match(/class="[^"]*dashboard-issue-chevron[^"]*"/g)||[]).length,1,'Do not display a navigation affordance for an unavailable count');
  assert.ok(scoped.includes('/finance/leave?dashboardIssue=pending_leave')&&scoped.includes('Not set')&&scoped.includes('No accessible issue categories'));
  assert.ok(!scoped.includes('missing_salary')&&!scoped.includes('retirement_reached?dashboardIssue')&&!scoped.includes('?dashboardIssue=retirement_reached')&&!scoped.includes('unknown_issue'),'Unavailable or unauthorized issue links must not render');
  const limitedGroups=await render('pages/Dashboard.jsx','DashboardContent',{data:fixtures['/dashboard'],issues:{data:{issues:[{key:'loan_disbursement',count:2},{key:'per_diem_approval',count:0},{key:'per_diem_settlement',count:0}]}}},'/finance');
  assert.equal((limitedGroups.match(/<details class="dashboard-issue-cluster"/g)||[]).length,1,'A single authorized member should not become a disclosure');
  assert.match(limitedGroups,/<summary[^>]*aria-label="Per diem: 0 alerts"[^>]*>[\s\S]*?<span class="dashboard-issue-count dashboard-issue-count-neutral">0<\/span>/,'Collapsed zero counts remain visible and neutral');
  assert.ok(limitedGroups.includes('/finance/staff-loans?dashboardIssue=loan_disbursement')&&limitedGroups.includes('/finance/per-diem?dashboardIssue=per_diem_settlement')&&!limitedGroups.includes('dashboardIssue=loan_approval')&&!limitedGroups.includes('dashboardIssue=per_diem_advance'),'Grouped rows retain authorized links and omit unreturned members');
  const failedIssues=await render('pages/Dashboard.jsx','DashboardContent',{data:fixtures['/dashboard'],issues:{error:'Endpoint unavailable',reload(){}}});
  assert.ok(failedIssues.includes('Additional issue totals unavailable.')&&failedIssues.includes('Try again')&&failedIssues.includes('Retirement age reached'),'Preserve issue-load fallback and retry');

  const issueRecords=await render('App.jsx','default',{},'/finance/leave?dashboardIssue=pending_leave');
  assert.ok(issueRecords.includes('1 matching record')&&issueRecords.includes('Annual leave')&&issueRecords.includes('/finance/leave?employeeId=1&amp;status=pending'),'Issue records must stay in their module and workspace');
  assert.ok(!issueRecords.includes('dashboard-panes'),'Issue record list must not mount the dashboard');
  // The counter leads to the correct application, with dedicated candidate/vacancy/status columns.
  const issueKey='pending_vacancy_applications',issuePath='/dashboard/issues/'+issueKey;
  fixtures[issuePath]={date:'2026-12-21',total:1,items:[{id:'73',employeeCode:'E-1',employeeId:1,name:'Example Employee',detail:'Target vacancy',status:'shortlisted',date:'2026-12-21',recordId:73,vacancyId:42}]};
  fixtures['/vacancies/42/applications']={items:[],total:1,vacancy:{id:42,title:'Target vacancy'}};
  fixtures['/vacancies/42/applications/73']={id:73,employeeProfileId:null,canReview:true,status:'shortlisted',version:2,appliedAt:'2026-12-20T22:00:00Z',profile:{...person,positionHistory:[]}};
  const vacancyIssues=await render('App.jsx','default',{},'/hr/vacancies?dashboardIssue='+issueKey);
  assertTableFields(vacancyIssues,'Vacancy applications awaiting decision',{'Employee ID':'E-1','Candidate':'Example Employee','Vacancy':'Target vacancy','Status':'Shortlisted','Applied on':'2026-12-21'});
  assert.ok(vacancyIssues.includes('/hr/vacancies?vacancyId=42&amp;applicationId=73'));
  const linkedCandidate=await render('App.jsx','default',{},'/hr/vacancies?vacancyId=42&applicationId=73');
  for(const text of ['Applications · Target vacancy','Profile at application','Example Employee','Save review'])assert.ok(linkedCandidate.includes(text),'Linked application review missing '+text);
  assert.match(linkedCandidate,/<option value="shortlisted" selected="">Shortlisted<\/option>/,'Opening a shortlisted application must preserve its initial status');
  assert.match(fullIssues,/aria-label="Vacancy applications awaiting decision: \d+"/,'Vacancy counter remains immediately visible');
  delete fixtures[issuePath];delete fixtures['/vacancies/42/applications'];delete fixtures['/vacancies/42/applications/73'];


  try{
   globalThis.__compactReview.resourceStates={'/dashboard':{data:null,loading:true,error:''}};
   const loading=await render('pages/Dashboard.jsx');
   assert.match(loading,/<span class="sr-only" role="status">Loading dashboard…<\/span><div class="dashboard-panes" aria-busy="true">/);
   assert.ok(loading.includes('Loading dashboard…')&&loading.includes('dashboard-workforce" aria-hidden="true"')&&loading.includes('dashboard-issues" aria-hidden="true"'),'Both loading panes should mirror the responsive loaded layout');
   for(const label of ['Workforce overview','Gender share','Employees by department','Recent attendance','Essential issues','Urgent','Pending','Upcoming','Pending leave requests'])assert.ok(loading.includes(label),`Missing loading section: ${label}`);
   assert.equal((loading.match(/class="card dashboard-stat(?: |")/g)||[]).length,3);
   assert.equal((loading.match(/class="card dashboard-mini"/g)||[]).length,4);
   assert.equal((loading.match(/class="card dashboard-chart"/g)||[]).length,2);
   assert.equal((loading.match(/class="card dashboard-issue-summary"/g)||[]).length,1);
   assert.equal((loading.match(/class="dashboard-issue-group dashboard-issue-(urgent|pending|upcoming)"/g)||[]).length,3);
   assert.ok(!/class="dashboard-number"|<button|<a\s|<svg|tabindex=/i.test(loading),'Skeleton must not show fake values, interactive controls or actual charts');
   globalThis.__compactReview.resourceStates={'/dashboard':{data:null,loading:false,error:'Dashboard unavailable'}};
   const failed=await render('pages/Dashboard.jsx');
   assert.ok(failed.includes('role="alert"')&&failed.includes('Dashboard unavailable')&&failed.includes('Try again')&&!failed.includes('dashboard-panes'),'Preserve the existing error and retry state');
   globalThis.__compactReview.resourceStates={'/dashboard':{loading:true}};
   const refreshing=await render('pages/Dashboard.jsx');
   assert.ok(refreshing.includes('dashboard-number')&&refreshing.includes('dashboard-essential-issues')&&!refreshing.includes('Loading dashboard…'),'Refreshing existing data should keep the loaded dashboard visible');
  }finally{delete globalThis.__compactReview.resourceStates;}

  const issueIndex=metricMarkup.indexOf('<aside id="dashboard-essential-issues"');
  assert.ok(issueIndex>0,'Essential issues must be a separate pane');
  const workforce=metricMarkup.slice(0,issueIndex),issues=metricMarkup.slice(issueIndex);
  for(const label of ['Workforce overview','Gender share','Employees by department','Recent attendance'])assert.ok(workforce.includes(label),`Missing workforce content: ${label}`);
  assert.ok(workforce.includes('class="dashboard-charts"')&&!workforce.includes('Pending leave requests'));
  const workforceSections=['class="dashboard-main-stats"','class="dashboard-small-stats"','class="dashboard-charts"','Recent attendance'];
  const sectionStarts=workforceSections.map(value=>workforce.indexOf(value));
  assert.ok(sectionStarts.every((start,i)=>start>=0&&(i===0||start>sectionStarts[i-1])),'Workforce should show primary KPIs, secondary KPIs, the chart pair, then attendance');
  assert.equal((workforce.match(/class="card dashboard-stat(?: |")/g)||[]).length,3,'Keep the three existing primary KPI cards');
  assert.equal((workforce.match(/class="card dashboard-mini"/g)||[]).length,4,'Keep all four existing secondary KPI cards');
  const workforceCardLinks=[
   ['Employees','/employees','employees.read'],['Present today','/attendance','attendance.read'],['Retirement','/retirement','employees.read'],
   ['Late today','/attendance?status=late','attendance.read'],['Absent today','/attendance?status=absent','attendance.read'],
   ['On leave today','/attendance?status=on_leave','attendance.read'],['Pending leave','/leave','leave.read'],
  ];
  const cardLinks=markup=>[...markup.matchAll(/<a class="card dashboard-(?:stat(?: dashboard-retirement)?|mini)"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
  for(const workspace of ['/hr','/finance']){
   const markup=workspace==='/hr'?metricMarkup:await render('pages/Dashboard.jsx','DashboardContent',{data:fixtures['/dashboard']},workspace);
   const links=cardLinks(markup);
   assert.equal(links.length,7,'Every authorized workforce KPI should be one native clickable card');
   for(const [i,[label,destination]] of workforceCardLinks.entries()){
    assert.equal(links[i][1],workspace+destination,`${label} must open the relevant page in its workspace`);
    assert.ok(links[i][2].includes(label)&&links[i][2].includes('dashboard-number'),'Card label and value must both belong to the link');
    assert.ok(!links[i][2].includes('<a ')&&!links[i][2].includes('<button'),'Cards must not contain nested interactive controls');
   }
   assert.ok(!/aria-label="View (?:employees|attendance|retirement)"|>View<\/a>/.test(markup),'Separate View links must be removed');
   assert.ok(markup.includes(`href="${workspace}/attendance">All attendance</a>`),'Existing attendance table navigation remains unchanged');
  }
  for(const [status,label] of [['late','Late'],['absent','Absent'],['on_leave','On approved leave'],['incomplete','Incomplete']]){
   const markup=await render('pages/Attendance.jsx','default',{},`/hr/attendance?status=${status}`);
   assert.ok(markup.includes(`<option value="${status}" selected="">${label}</option>`),'Attendance shortcut must select the requested status');
  }
  const invalidStatus=await render('pages/Attendance.jsx','default',{},'/hr/attendance?status=invalid');
  assert.ok(invalidStatus.includes('<option value="" selected="">All statuses</option>'),'Unknown status must be ignored');

  assert.match(workforce,/<div class="dashboard-charts"><section class="card dashboard-chart">[\s\S]*?Gender share[\s\S]*?<section class="card dashboard-chart">[\s\S]*?Employees by department/);
  assert.equal((workforce.match(/class="card dashboard-chart"/g)||[]).length,2,'Do not add or remove charts');

  assert.ok(issues.includes('Essential issues')&&issues.includes('Pending leave requests')&&!issues.includes('Recent attendance'));
  const prioritySections=['dashboard-urgent-title','dashboard-pending-title','dashboard-upcoming-title','Pending leave requests'];
  const priorityStarts=prioritySections.map(id=>issues.indexOf(id));
  assert.ok(priorityStarts.every((start,i)=>start>=0&&(i===0||start>priorityStarts[i-1])),'Essential issues should show urgent, pending and upcoming summaries before existing leave records');
  assert.match(issues,/<dt>Retirement age reached<\/dt><dd><span class="dashboard-issue-count dashboard-issue-count-positive">2<\/span><\/dd>/);
  assert.match(issues,/<dt>Leave requests<\/dt><dd><span class="dashboard-issue-count dashboard-issue-count-neutral">0<\/span><\/dd>/);
  assert.match(issues,/<dt>Retirement within 3 months<\/dt><dd><span class="dashboard-issue-count dashboard-issue-count-positive">4<\/span><\/dd>/);
  const issueData={...fixtures['/dashboard'],stats:{...fixtures['/dashboard'].stats,pendingLeave:17},retirement:{retirementAge:60,passed:0,nearing:0},pendingLeave:[{id:1,employeeName:'Example Employee',leaveType:'Annual leave',start:'2026-12-21',end:'2026-12-23',days:3}]};
  const populated=await render('pages/Dashboard.jsx','DashboardContent',{data:issueData},'/finance');
  const summary=populated.slice(populated.indexOf('<aside id="dashboard-essential-issues"'));
  assert.match(summary,/<dt>Leave requests<\/dt><dd><span class="dashboard-issue-count dashboard-issue-count-positive">17<\/span><\/dd>/,'Use the existing total, not the limited table row count');
  assert.match(summary,/<dt>Retirement age reached<\/dt><dd><span class="dashboard-issue-count dashboard-issue-count-neutral">0<\/span><\/dd>/);
  assert.match(summary,/<dt>Retirement within 3 months<\/dt><dd><span class="dashboard-issue-count dashboard-issue-count-neutral">0<\/span><\/dd>/);
  assert.ok(summary.includes('Example Employee')&&summary.includes('Annual leave')&&summary.includes('2026-12-21')&&summary.includes('2026-12-23')&&summary.includes('href="/finance/leave"'),'Preserve existing request rows and workspace link');
  const unavailable=await render('pages/Dashboard.jsx','DashboardContent',{data:{...issueData,retirement:{retirementAge:null,passed:null,nearing:null}}});
  const unavailableIssues=unavailable.slice(unavailable.indexOf('<aside id="dashboard-essential-issues"'));
  assert.equal((unavailableIssues.match(/Retirement age not set/g)||[]).length,2);
  assert.ok(!unavailableIssues.includes('Retirement age reached')&&!unavailableIssues.includes('Retirement within 3 months'),'Do not imply known retirement counts when no retirement age is configured');

  const collapsed=await render('pages/Dashboard.jsx','DashboardContent',{data:fixtures['/dashboard'],issuesOpen:false});
  assert.ok(collapsed.includes('dashboard-panes-collapsed')&&/<aside id="dashboard-essential-issues"[^>]* hidden=""/.test(collapsed),'Collapsing must hide only the essential issues pane');
  assert.ok(collapsed.includes('class="dashboard-charts"')&&collapsed.includes('Recent attendance'));

 }
 // Render the real workspace routes to ensure the dashboard presentation uses the existing permission gate.
 const routeCases=[
  {roles:['admin'],path:'/hr',showDashboard:true},
  {roles:['hr'],path:'/hr',showDashboard:true},
  {roles:['finance'],path:'/finance',showDashboard:true},
  {roles:[],path:'/hr',customGrants:[{name:'Scoped dashboard',scopeType:'departments',departmentIds:[1],permissions:['dashboard.read','employees.read']}],showDashboard:true},
  {roles:[],path:'/hr',customGrants:[{name:'Employee viewer',scopeType:'departments',departmentIds:[1],permissions:['employees.read']}],showDashboard:false},
  {roles:['admin'],path:'/hr/employees',showDashboard:false},
  {roles:[],path:'/portal',showDashboard:false},
 ];
 const savedRouteUser=globalThis.__compactReview.user,savedRouteCalls=globalThis.__compactReview.calls;
 try{
  for(const routeCase of routeCases){
   const routeUser={...person,role:'employee',accessRoles:routeCase.roles,customGrants:routeCase.customGrants??[]};
   routeUser.permissions=permissionsFor(routeUser);
   globalThis.__compactReview.user=routeUser;globalThis.__compactReview.calls=[];
   const routeMarkup=await render('App.jsx','default',{},routeCase.path);
   const dashboardCalls=globalThis.__compactReview.calls.filter(call=>call.path?.startsWith('/dashboard'));
   const description=routeCase.path+' '+(routeCase.customGrants?.[0]?.name??routeCase.roles.join(','));
   assert.equal(routeMarkup.includes('class="dashboard-panes"'),routeCase.showDashboard,description+' dashboard visibility');
   assert.equal(routeMarkup.includes('id="dashboard-essential-issues"'),routeCase.showDashboard,description+' issues visibility');
   assert.equal(dashboardCalls.length,routeCase.showDashboard?2:0,description+' must request only the dashboard and issue summary');
   if(routeCase.showDashboard){
    assert.deepEqual(dashboardCalls,[{path:'/dashboard',query:undefined},{path:'/dashboard/issues',query:undefined}]);
    assert.match(routeMarkup,/<main[^>]*class="content"[^>]*><section class="stack dashboard">/,'Dashboard-scoped layout must target the real direct child of management content');
    const workspace=routeCase.path;
    const linkedCards=[...routeMarkup.matchAll(/<a class="card dashboard-(?:stat(?: dashboard-retirement)?|mini)"[^>]*href="([^"]+)"/g)].map(m=>m[1]);
    const expectedCards=[['employees.read','/employees'],['attendance.read','/attendance'],['employees.read','/retirement'],['attendance.read','/attendance?status=late'],['attendance.read','/attendance?status=absent'],['attendance.read','/attendance?status=on_leave'],['leave.read','/leave']].filter(([permission])=>routeUser.permissions.includes(permission)).map(([,path])=>workspace+path);
    assert.deepEqual(linkedCards,expectedCards,description+' must only link to authorized module pages within the current workspace');
    assert.equal((routeMarkup.match(/<article class="card dashboard-(?:stat(?: dashboard-retirement)?|mini)"/g)||[]).length,7-expectedCards.length,description+' must keep unauthorized metrics as non-interactive cards');
   }else{
    assert.ok(!routeMarkup.includes('dashboard-issues-title')&&!routeMarkup.includes('dashboard-workforce-title'),description+' must not expose dashboard-only panes');
   }
  }
 }finally{globalThis.__compactReview.user=savedRouteUser;globalThis.__compactReview.calls=savedRouteCalls;}
 assert.match(await render('pages/AppraisalTemplates.jsx'), />New template</);
 assert.match(await render('pages/AppraisalCycles.jsx'), />New cycle</);
 assert.match(await render('pages/AppraisalApprovals.jsx'), /Awaiting approval/);
 assert.match(await render('pages/portal/MyAppraisals.jsx','default',{},'/portal/appraisals'), /Approved appraisal results/);
 assert.match(await render('pages/AppraisalCycles.jsx','MyAppraisalAssignments'), /My appraisal assignments/);
 fixtures['/appraisals/templates/1/structure']={version:1,categories:[
  {id:'category-1',name:'Service',weight:10000,criteria:[{id:'criterion-1',name:'Quality',weight:5000}]},
 ]};
 const appraisalWeights=await render('pages/AppraisalWeights.jsx','default',{template:{id:1,name:'Sample template'},onClose(){},onSaved(){}});
 const scoringMarkup=await render('pages/AppraisalScoringRule.jsx','default',{scoring:{
  method:'lookup',cap:100,missing:'required',allowNotApplicable:false,belowScore:0,thresholds:[{minimum:0,score:75}],
 },onChange(){}});
 for(const label of ['Custom scoring table','Score cap','Missing input','Allow not applicable','Add threshold']) assert.ok(scoringMarkup.includes(label));
 const publication=await render('pages/AppraisalPublications.jsx','default',{template:{id:1,name:'Sample template'},onClose(){},onSaved(){}});
 assert.match(publication, /Publish draft/);
 const completeCategories=[{id:'category-1',name:'Service',weight:10000,criteria:[{id:'criterion-1',name:'Quality',weight:10000}]}];
 const scorePreview=await render('pages/AppraisalScorePreview.jsx','default',{categories:completeCategories,brackets:[{label:'Standard',min:0,max:10000}]});
 for(const label of ['Score preview','Category score','Quality','Input required']) assert.ok(scorePreview.includes(label));
 fixtures['/appraisals/reviews/1/1']={employee:'Example Employee',cycle:'Q4',dueOn:'2027-01-15',
  template:{name:'Sample template',version:2,categories:completeCategories,brackets:[{label:'Standard',min:0,max:10000}]},
  review:{version:0,inputs:{},comment:'',submittedAt:null,result:null},
 };
 const reviewerForm=await render('pages/AppraisalReview.jsx','default',{assignment:{cycleId:1,employeeId:1},onClose(){},onChanged(){}});
 for(const label of ['Save draft','Submit appraisal','Overall comment','Quality','Input required']) assert.ok(reviewerForm.includes(label));

 for(const label of ['Add category','Add criterion','Weights incomplete','50.00%','Save draft','Add bracket','Mandatory criterion']) assert.ok(appraisalWeights.includes(label));

 const reportPicker=await render('pages/Reports.jsx');
 assert.match(reportPicker, /<option value="Attendance">Attendance<\/option>/);
 assert.match(reportPicker, /<option value="Payroll">Payroll<\/option>/);
 assert.match(reportPicker, /Choose a report/);
 fixtures['/reports'].analytics=[{id:'payroll-overview',group:'Payroll',title:'Payroll overview'},{id:'payroll-earnings',group:'Payroll',title:'Earnings, allowances & benefits'},{id:'payroll-deductions',group:'Payroll',title:'Taxes, pension & deductions'},{id:'employer-cost',group:'Finance',title:'Employer cost analysis'},{id:'workforce-overview',group:'Workforce',title:'Workforce overview'},{id:'attendance-intelligence',group:'Attendance',title:'Attendance & punctuality'}];
 fixtures['/reports/analytics/payroll-overview/lookups']={latestMonth:'2026-10',departments:[{id:1,name:'Operations'}]};
 fixtures['/reports/analytics/views']={limit:30,items:[
   {id:42,name:'Executive payroll',available:true,analysisId:'payroll-overview',filters:{fromMonth:'2026-08',toMonth:'2026-10',comparison:'previous_month'},currencyKey:'currency:ETB'},
   {id:43,name:'Unavailable preset',available:false,analysisId:'removed'}]};
 const biTabs=await render('pages/Reports.jsx');
 for(const label of ['Analytics','Report table','Payroll overview','Earnings, allowances &amp; benefits','Taxes, pension &amp; deductions','Finance','Workforce','Last 6 months','All departments','Previous month','Apply'])assert.ok(biTabs.includes(label),label);
 assert.match(biTabs,/role="tab"[^>]*aria-selected="true"/);
 assert.match(biTabs,/class="section-tabs" role="tablist" aria-label="Reports views"/);
 const payrollTabs=await render('pages/PayrollSettings.jsx');
 assert.match(payrollTabs,/class="section-tabs" role="tablist" aria-label="Payroll settings"/);
 assert.match(payrollTabs,/role="tabpanel" id="payroll-settings-panel-income-tax"/);
 assert.match(payrollTabs,/role="tabpanel" id="payroll-settings-panel-pension"[^>]*hidden=""/);

 assert.match(biTabs,/role="tabpanel"[^>]*hidden=""/);
 for(const label of ['Saved view','Executive payroll · Payroll overview','Manage views','Save view','Export format','Export analytics'])assert.ok(biTabs.includes(label),label);
 assert.ok(!biTabs.includes('Unavailable preset'));
 const preset=fixtures['/reports/analytics/views'].items[0];
 const restored=await render('pages/ReportAnalytics.jsx','AnalyticsWorkspace',{analysis:fixtures['/reports'].analytics[0],picker:null,controls:null,
   lookups:fixtures['/reports/analytics/payroll-overview/lookups'],today:'2026-12-22',preset:{...preset,filters:{...preset.filters,departmentId:99}},onSaved(){},onReport(){}});
 assert.match(restored,/value="2026-08"/);assert.match(restored,/value="2026-10"/);
 assert.match(restored,/Unavailable saved selection \(ID 99\)/);assert.match(restored,/results have not been broadened/);
 const saveDialog=await render('pages/AnalyticsAdvanced.jsx','SaveAnalyticsDialog',{analysis:fixtures['/reports'].analytics[0],filters:preset.filters,datasetKey:preset.currencyKey,existing:preset,onClose(){},onSaved(){}});
 for(const label of ['Save analytics view','Executive payroll','Update selected saved view','Create a new view','Dates stay fixed'])assert.ok(saveDialog.includes(label),label);
 const exportControl=await render('pages/AnalyticsAdvanced.jsx','AnalyticsExportControl',{analysisId:preset.analysisId,filters:preset.filters,datasetKey:preset.currencyKey,disabled:true,today:'2026-12-22'});
 assert.match(exportControl,/disabled=""[^>]*>Export analytics/);
 assert.ok(exportControl.includes('Excel')&&exportControl.includes('PDF'));
 const advanced=await server.ssrLoadModule('/src/pages/AnalyticsAdvanced.jsx');
 const providers=[{can:()=>true,open(){}},{can:()=>false,open(){}}];
 for(const [index,value] of providers.entries()){
   const markup=renderToStaticMarkup(React.createElement(advanced.AnalyticsDrillContext.Provider,{value},React.createElement(advanced.DrillLabel,{kind:'department',value:1},'Operations')));
   if(index===0)assert.match(markup,/<button[^>]*aria-label="Drill down: Operations"/);
   else assert.ok(!markup.includes('<button'));
   checks++;
 }

 delete fixtures['/reports'].analytics;
 const totals={employeeCount:1000,grossMinor:'1850000000',netMinor:'1430000000',deductionsMinor:'420000000',incomeTaxMinor:'280000000',pensionMinor:'100000000',staffLoanMinor:'30000000',otherMinor:'10000000'};
 const prior={...totals,employeeCount:984,grossMinor:'1800000000',netMinor:'1400000000',deductionsMinor:'400000000'};
 const dataset={key:'currency:ETB',currency:'ETB',latestMonth:'2026-10',comparisonMonth:'2026-09',current:totals,comparison:prior,
  trend:[{month:'2026-08',totals:null},{month:'2026-09',totals:prior},{month:'2026-10',totals}],
  departments:[{id:1,departmentId:1,departmentName:'Operations',employeeCount:1000,grossMinor:totals.grossMinor,comparisonGrossMinor:prior.grossMinor}]};
 const biResults=await render('pages/ReportAnalytics.jsx','PayrollAnalyticsResults',{dataset,datasets:[dataset],fromMonth:'2026-08',toMonth:'2026-10',comparisonMode:'previous_month',dirty:true,onCurrency(){},onReport(){}});
 for(const label of ['Employees paid','ETB 18.50M','ETB 14.30M','Payroll trend','Gross payroll by department','Deduction breakdown','Staff loan repayments','Department analysis','View employee details','Monthly values','No data'])assert.ok(biResults.includes(label),label);
 assert.match(biResults,/disabled=""[^>]*>View employee details/);
 const financialFixtures=[
  {id:'payroll-earnings',current:{employeeCount:1000,grossMinor:'1850000000',basicMinor:'1500000000',allowanceMinor:'300000000',benefitMinor:'50000000'},labels:['Monthly earnings composition','Earnings composition','Allowance types','Benefit types','Non-taxable','Not recorded']},
  {id:'payroll-deductions',current:{employeeCount:1000,deductionsMinor:'420000000',incomeTaxMinor:'280000000',pensionMinor:'100000000',staffLoanMinor:'30000000',otherTaxMinor:'5000000',otherDeductionMinor:'5000000'},labels:['Monthly deduction composition','Deductions by department','Other taxes','Other deductions','Staff loan repayments']},
  {id:'employer-cost',current:{employeeCount:1000,grossMinor:'1850000000',netMinor:'1430000000',employerPensionMinor:'165000000',employerCostMinor:'2015000000'},labels:['Monthly employer cost','Employer cost by department','Employer pension','Net pay disbursed','Employer cost composition']},
 ];
 for(const {id,current,labels} of financialFixtures){
  const financialDataset={...dataset,current,comparison:current,trend:[{month:'2026-08',totals:null},{month:'2026-10',totals:current}],
   departments:[{id:1,departmentName:'Operations',...current,comparisonTotalMinor:null}],
   earningsTypes:[{kind:'allowance',label:'Transport',taxable:false,amountMinor:'1000'},{kind:'allowance',label:'Legacy / unclassified',taxable:null,amountMinor:'1000'},{kind:'benefit',label:'Meals',taxable:true,amountMinor:'1000'}]};
  const markup=await render('pages/ReportAnalytics.jsx','FinancialAnalyticsResults',{analysisId:id,dataset:financialDataset,datasets:[financialDataset],fromMonth:'2026-08',toMonth:'2026-10',comparisonMode:'previous_month',dirty:false,onCurrency(){},onReport(){}});
  for(const label of [...labels,'Department analysis','View employee details','Monthly values','No data'])assert.ok(markup.includes(label),id+' '+label);
  assert.match(markup,/conic-gradient/);
 }
 const workforceAnalyses=[{id:'workforce-overview',group:'Workforce',title:'Workforce overview'},
  {id:'workforce-turnover',group:'Workforce',title:'Hiring & recorded departures'},
  {id:'workforce-progress',group:'Workforce',title:'Career progression'},
  {id:'workforce-recruitment',group:'Workforce',title:'Internal recruitment'}];
 for(const item of workforceAnalyses)fixtures['/reports/analytics/'+item.id+'/lookups']={latestMonth:'2026-12',departments:[{id:1,name:'Operations'}]};
 const snapshotToolbar=await render('pages/ReportAnalytics.jsx','default',{items:workforceAnalyses,today:'2026-12-22',onReport(){}});
 for(const label of ['Workforce overview','Hiring &amp; recorded departures','Career progression','Internal recruitment','Department','Apply'])assert.ok(snapshotToolbar.includes(label),label);
 assert.ok(!snapshotToolbar.includes('Last 6 months'));
 assert.ok(!snapshotToolbar.includes('Previous period'));
 const periodToolbar=await render('pages/ReportAnalytics.jsx','default',{items:[workforceAnalyses[3]],today:'2026-12-22',onReport(){}});
 for(const label of ['Current month','Last 6 months','Applicant department','Previous period','Same period last year'])assert.ok(periodToolbar.includes(label),label);
 const snapshot={asOf:'2026-12-22',departmentId:1,
  current:{registered:1000,active:900,suspended:10,terminated:20,resigned:60,unclassified:10},
  gender:{male:450,female:445,unrecorded:5},employment:{full_time:700,part_time:50,contract:100,intern:50},
  age:{under_25:100,'25_34':350,'35_44':300,'45_54':100,'55_plus':50,unrecorded:0},
  tenure:{under_1:90,'1_4':400,'5_9':300,'10_plus':110,not_started:0},departments:[]};
 snapshot.departments=Array.from({length:13},(_,i)=>({id:i+1,departmentId:i+1,departmentName:'Operations '+(i+1),...snapshot.current}));
 const snapshotMarkup=await render('pages/WorkforceAnalytics.jsx','WorkforceSnapshotResults',{data:snapshot,dirty:true,onReport(){}});
 for(const label of ['Registered employees','1,000','Active employees','Active headcount by department','Gender distribution','Age distribution','Tenure','Employment status','Department headcount','View employee directory','1–12 of 13'])assert.ok(snapshotMarkup.includes(label),label);
 assert.match(snapshotMarkup,/disabled=""[^>]*>View employee directory/);
 const workforceFixtures=[
  {id:'workforce-turnover',current:{hires:30,departures:8,terminated:2,resigned:6,total:38},labels:['Monthly starts and departures','Recorded starts','Recorded departures','historical turnover rate']},
  {id:'workforce-progress',current:{promotion:15,demotion:3,lateral_transfer:10,total:28},labels:['Monthly career movements','Promotions','Demotions','Lateral transfers','Movement composition']},
  {id:'workforce-recruitment',current:{applied:10,shortlisted:15,selected:5,rejected:2,total:32,vacancies:2},labels:['Application cohorts by month','Applications received','Vacancies with applications','Currently selected','Current application outcomes','All applications']},
 ];
 for(const {id,current,labels} of workforceFixtures){
  const data={asOf:'2026-12-22',fromMonth:'2026-10',toMonth:'2026-12',current,comparison:current,comparisonRange:{fromMonth:'2026-07',toMonth:'2026-09'},
   trend:[{month:'2026-10',totals:current},{month:'2026-11',totals:Object.fromEntries(Object.keys(current).map(k=>[k,0]))},{month:'2026-12',totals:current}],
   items:[{id:1,departmentName:'Operations',vacancyId:1,vacancyTitle:'Analyst',...current,comparison:current}]};
  const markup=await render('pages/WorkforceAnalytics.jsx','WorkforcePeriodResults',{analysisId:id,data,dirty:false,onReport(){}});
  for(const label of [...labels,'Monthly values','Selected period','Current month may be incomplete','Comparison uses complete calendar months'])assert.ok(markup.includes(label),id+' '+label);
  assert.match(markup,/conic-gradient/);
 }
 const employeeSeed={...report,id:'employee-directory',group:'Employees',title:'Employee directory',filters:[
   {key:'departmentId',label:'Department',type:'select',placeholder:'All departments',lookup:'departments'},
   {key:'status',label:'Employment status',type:'select',placeholder:'All statuses',options:[{value:'active',label:'Active'}]}]};
 fixtures['/attendance-records/lookups']={departments:[{id:1,name:'Operations'}]};
 const workforceSeed=await render('pages/Reports.jsx','ReportTable',{reports:[employeeSeed],today:'2026-12-22',initialReportId:employeeSeed.id,initialFilters:{departmentId:1,status:''},search:''});
 assert.match(workforceSeed,/<option value="employee-directory" selected="">Employee directory<\/option>/);
 assert.match(workforceSeed,/<option value="1" selected="">Operations<\/option>/);
 const operationalAnalyses=[{id:'attendance-intelligence',group:'Attendance',title:'Attendance & punctuality'},
  {id:'leave-intelligence',group:'Leave',title:'Leave activity & utilization'},
  {id:'leave-balance-intelligence',group:'Leave',title:'Annual leave balances'},
  {id:'appraisal-intelligence',group:'Performance',title:'Performance appraisal'},
  {id:'training-intelligence',group:'Training & HCD',title:'Training & HCD outcomes'}];
 for(const item of operationalAnalyses)fixtures['/reports/analytics/'+item.id+'/lookups']={latestMonth:'2026-12',departments:[{id:1,name:'Operations'}],cycles:[{id:1,name:'Annual review'}]};
 const operationalToolbar=await render('pages/ReportAnalytics.jsx','default',{items:operationalAnalyses,today:'2026-12-22',onReport(){}});
 for(const label of ['Attendance &amp; punctuality','Training &amp; HCD','Leave','Performance','Previous period','Current month'])assert.ok(operationalToolbar.includes(label),label);
 const annualToolbar=await render('pages/ReportAnalytics.jsx','default',{items:[operationalAnalyses[2]],today:'2026-12-22',onReport(){}});
 assert.ok(annualToolbar.includes('Leave year'));assert.ok(!annualToolbar.includes('Previous period'));assert.match(annualToolbar,/value="2026"/);
 const appraisalToolbar=await render('pages/ReportAnalytics.jsx','default',{items:[operationalAnalyses[3]],today:'2026-12-22',onReport(){}});
 assert.ok(appraisalToolbar.includes('Annual review'));assert.ok(appraisalToolbar.includes('All opened cycles'));
 const operationsFixtures=[
  {id:'attendance-intelligence',current:{present:800,late:100,absent:50,on_leave:35,incomplete:15,total:1000,worked:900,lateMinutes:2000,punctuality:88.89,absenceShare:5.18,averageLateMinutes:20},labels:['Saved attendance days','On-time share','Monthly attendance records','Absences by department','Attendance status','No saved records','View monthly report']},
  {id:'leave-intelligence',current:{approved:12,pending:4,rejected:2,cancelled:1,total:19,approvedDays:60,pendingDays:16,requestedDays:76},labels:['Approved working days','Pending working days','Monthly approved and pending leave days','Current request outcomes','Leave types','View full-year requests']},
  {id:'appraisal-intelligence',current:{not_started:10,draft:12,returned:5,submitted:20,approved:53,total:100,scored:53,averageScore:89.25,approvalRate:53},labels:['Assigned reviews','Average approved score','Opened appraisal cycle cohorts','Approved rating distribution','Appraisal cycles','View cycle results','View results']},
  {id:'training-intelligence',current:{nominated:12,in_progress:8,completed:25,not_completed:5,cancelled:2,total:52,completedDays:125,completionRate:50,publishedCalls:3},labels:['Published targeted calls','Completed records','Completion share','Training start cohorts by month','Training types','Not recorded','Completed participant-days']},
 ];
 for(const {id,current,labels} of operationsFixtures){
  const zero=Object.fromEntries(Object.keys(current).map(k=>[k,0]));
  const data={asOf:'2026-12-22',fromMonth:'2026-12',toMonth:'2026-12',departmentId:1,cycleId:1,current,comparison:current,comparisonRange:{fromMonth:'2026-11',toMonth:'2026-11'},
   trend:[{month:'2026-11',totals:zero},{month:'2026-12',totals:current}],
   departments:[{id:1,departmentName:'Operations',...current,comparison:current}],
   types:[{id:'unrecorded',label:'Custom leave',...current,comparison:current}],
   cycles:[{id:1,cycleId:1,label:'Annual review',...current,comparison:current}],
   ratings:[{id:'excellent',label:'Excellent',value:53}]};
  const markup=await render('pages/OperationsAnalytics.jsx','OperationalResults',{analysisId:id,data,dirty:false,onReport(){}});
  for(const label of [...labels,'Department analysis','Monthly values','Selected period'])assert.ok(markup.includes(label),id+' '+label);
  assert.match(markup,/conic-gradient/);
 }
 const annualTotal={entitled:400,adjusted:-10,total:390,used:200,pending:50,remaining:140,utilization:51.28};
 const annualMarkup=await render('pages/OperationsAnalytics.jsx','LeaveBalanceResults',{data:{asOf:'2026-12-22',year:2026,departmentId:1,current:annualTotal,
   types:[{id:1,label:'Custom leave',...annualTotal}],departments:[{id:1,departmentName:'Operations',...annualTotal}]},dirty:true,onReport(){}});
 for(const label of ['Adjusted entitlement','Remaining days','51.28%','Leave type balances','Department balances','Custom leave','View employee balances'])assert.ok(annualMarkup.includes(label),label);
 assert.match(annualMarkup,/disabled=""[^>]*>View employee balances/);
 const loanAnalyses=[
  {id:'loan-portfolio',group:'Staff loans',title:'Loan portfolio & repayment monitoring'},
  {id:'loan-ledger',group:'Staff loans',title:'Disbursements & repayments'},
  {id:'settlement-liabilities',group:'Settlements',title:'Payroll settlement obligations'},
  {id:'settlement-transfers',group:'Settlements',title:'Actual settlement transfers'}];
 for(const item of loanAnalyses)fixtures['/reports/analytics/'+item.id+'/lookups']={latestMonth:'2026-12',departments:[{id:1,name:'Operations'}],loanTypes:[{id:1,name:'Education'}]};
 const portfolioToolbar=await render('pages/ReportAnalytics.jsx','default',{items:loanAnalyses,today:'2026-12-22',onReport(){}});
 for(const label of ['Loan portfolio &amp; repayment monitoring','Loan type','All funded statuses','Education','Settlements'])assert.ok(portfolioToolbar.includes(label),label);
 assert.ok(!portfolioToolbar.includes('Previous period'));
 const ledgerToolbar=await render('pages/ReportAnalytics.jsx','default',{items:[loanAnalyses[1]],today:'2026-12-22',onReport(){}});
 for(const label of ['Previous period','Loan type','Department'])assert.ok(ledgerToolbar.includes(label),label);
 const settlementToolbar=await render('pages/ReportAnalytics.jsx','default',{items:[loanAnalyses[2]],today:'2026-12-22',onReport(){}});
 assert.ok(settlementToolbar.includes('Previous period'));assert.ok(!settlementToolbar.includes('Department'));assert.ok(!settlementToolbar.includes('Loan type'));
 const loanTotals={disbursedMinor:'100000',repaidMinor:'40000',outstandingMinor:'60000',reservedMinor:'5000',overdueMinor:'10000',dueMinor:'20000',fundedCount:10,activeCount:6,pausedCount:2,repaidCount:2,overdueCount:3};
 const loanFlow={openingMinor:'50000',disbursedMinor:'20000',directMinor:'5000',payrollMinor:'10000',repaidMinor:'15000',netMinor:'5000',closingMinor:'55000'};
 const obligations={taxDueMinor:'10000',taxSettledMinor:'5000',taxOutstandingMinor:'5000',pensionDueMinor:'20000',pensionSettledMinor:'15000',pensionOutstandingMinor:'5000',loanDueMinor:'10000',loanSettledMinor:'5000',loanOutstandingMinor:'5000',dueMinor:'40000',settledMinor:'25000',outstandingMinor:'15000',periodCount:1};
 const transfer={taxMinor:'1000',pensionMinor:'2000',loanFundMinor:'3000',transferredMinor:'6000',paymentCount:3};
 const loanCases=[
  {id:'loan-portfolio',current:loanTotals,labels:['Repayment monitoring','Department loan portfolio','View funded loan report','Reserved','Funded principal']},
  {id:'loan-ledger',current:loanFlow,labels:['Monthly disbursements and repayments','Closing principal by month','Opening principal','Loan type movement','Repayment channels']},
  {id:'settlement-liabilities',current:obligations,labels:['Settlement status by payroll month','Loan fund outstanding','View balance','No paid payroll','Outstanding by liability']},
  {id:'settlement-transfers',current:transfer,labels:['Transfers by actual payment month','All month payments','Transfer composition','Transfers by original payroll month']}];
 for(const {id,current,labels} of loanCases){
  const comparisonRange={fromMonth:'2026-08',toMonth:'2026-09'};
  const dataset={key:'currency:ETB',currency:'ETB',current,comparison:current,comparisonRange,
   departments:[{id:1,departmentName:'Operations',...current,comparison:current}],types:[{id:1,label:'Education',...current,comparison:current}],statuses:[{id:'active',label:'active',...current}],
   trend:[{month:'2026-10',totals:current},{month:'2026-11',totals:id==='settlement-liabilities'?null:current}],
   periods:[{id:'2026-10',month:'2026-10',paidOn:'2026-11-01',...current}]};
  const data={asOf:'2026-12-22',...(id==='loan-portfolio'?{}:{fromMonth:'2026-10',toMonth:'2026-11',comparisonRange}),datasets:[dataset]};
  const markup=await render('pages/LoanSettlementAnalytics.jsx','LoanSettlementResults',{analysisId:id,data,dataset,dirty:true,onCurrency(){},onReport(){}});
  for(const label of [...labels,'ETB','As of 2026-12-22'])assert.ok(markup.includes(label),id+' '+label);
  assert.match(markup,/conic-gradient/);
 }
 const diemAnalyses=[
  {id:'per-diem-portfolio',group:'Per diem',title:'Travel & settlement monitoring'},
  {id:'per-diem-expenditure',group:'Per diem',title:'Per diem expenditure & cash flow'}];
 for(const item of diemAnalyses)fixtures['/reports/analytics/'+item.id+'/lookups']={latestMonth:'2026-12',departments:[{id:1,name:'Operations'}],destinations:[{id:'Bahir Dar',name:'Bahir Dar'}]};
 const diemToolbar=await render('pages/ReportAnalytics.jsx','default',{items:diemAnalyses,today:'2026-12-22',onReport(){}});
 for(const label of ['Travel &amp; settlement monitoring','Travel type','Destination','Settlement status','Bahir Dar'])assert.ok(diemToolbar.includes(label),label);
 assert.ok(!diemToolbar.includes('Previous period'));
 const flowToolbar=await render('pages/ReportAnalytics.jsx','default',{items:[diemAnalyses[1]],today:'2026-12-22',onReport(){}});
 assert.ok(flowToolbar.includes('Previous period'));assert.ok(!flowToolbar.includes('Settlement status'));
 const diemTotals={approvedCount:3,unreconciledCount:1,pendingSettlementCount:1,settledCount:1,approvedMinor:'600000',advanceMinor:'300000',openAdvanceMinor:'100000',unreconciledAdvanceMinor:'50000',additionalDueMinor:'20000',refundDueMinor:'10000',settledEntitlementMinor:'200000',additionalPaidMinor:'100000',refundReceivedMinor:'20000',cashPaidMinor:'400000',netCashMinor:'380000'};
 const diemDataset={key:'currency:ETB',currency:'ETB',current:diemTotals,departments:[{id:1,departmentId:1,departmentName:'Operations',...diemTotals}],destinations:[{id:'Bahir Dar',label:'Bahir Dar',...diemTotals}],types:[{id:'domestic',label:'Domestic',...diemTotals}],statuses:[{id:'pending',label:'Awaiting confirmation',...diemTotals}],trend:[{month:'2026-12',totals:diemTotals}]};
 for(const analysis of diemAnalyses){
  const markup=await render('pages/PerDiemAnalytics.jsx','PerDiemAnalyticsResults',{analysisId:analysis.id,data:{asOf:'2026-12-22',fromMonth:'2026-12',toMonth:'2026-12'},dataset:diemDataset,dirty:true,onReport(){}});
  for(const label of ['ETB','Confirmed entitlement','Bahir Dar','Operations',analysis.id==='per-diem-portfolio'?'View travel register':'View activity report'])assert.ok(markup.includes(label),analysis.id+' '+label);
  assert.match(markup,/disabled=""[^>]*>View (travel register|activity report)/);
 }
 const reqAnalysis={id:'requests-intelligence',group:'Requests',title:'Department request performance'};
 fixtures['/reports/analytics/requests-intelligence/lookups']={latestMonth:'2026-12',departments:[{id:1,name:'000 · Operations'}]};
 const requestsToolbar=await render('pages/ReportAnalytics.jsx','default',{items:[reqAnalysis],today:'2026-12-22',onReport(){}});
 for(const label of ['Department request performance','Receiving department','000 · Operations','All priorities','All statuses','Previous period'])assert.ok(requestsToolbar.includes(label),label);
 const requestTotals={total:5,open:2,overdue:1,completed:1,pending:1,accepted:1,in_progress:0,rejected:1,cancelled:1,completionRate:20,averageResponseHours:4,averageCompletionHours:10,decisions:2,completions:1};
 const reqData={asOf:'2026-12-22',fromMonth:'2026-12',toMonth:'2026-12',current:requestTotals,comparison:requestTotals,comparisonRange:{fromMonth:'2026-11',toMonth:'2026-11'},
   trend:[{month:'2026-12',totals:requestTotals}],departments:[{id:'1',departmentId:1,departmentName:'Operations',...requestTotals,comparison:requestTotals}],
   types:[{id:'1',label:'Operations · General request',departmentName:'Operations',requestTypeName:'General request',...requestTotals}],priorities:[{id:'urgent',label:'Urgent',...requestTotals}]};
 const reqResults=await render('pages/RequestAnalytics.jsx','RequestAnalyticsResults',{data:reqData,dirty:true,onReport(){}});
 assertTableFields(reqResults,'Request type breakdown',{'Receiving department':'Operations','Request type':'General request'});
 for(const label of ['Requests received','Overdue requests','Avg. time to first decision','4 h','10 h','Current request outcomes','Receiving department performance','View request register','Request type breakdown','Urgent','General request'])assert.ok(reqResults.includes(label),label);
 assert.match(reqResults,/disabled=""[^>]*>View request register/);
 const emptyRequests=await render('pages/RequestAnalytics.jsx','RequestAnalyticsResults',{data:{...reqData,current:{...Object.fromEntries(Object.keys(requestTotals).map(k=>[k,0])),completionRate:null,averageResponseHours:null,averageCompletionHours:null},comparison:null,comparisonRange:null,departments:[],types:[],priorities:[]},dirty:false,onReport(){}});
 assert.ok(emptyRequests.includes('No matching records'));
 const seededRegister={...report,id:'payroll-register',group:'Payroll',title:'Payroll register',filters:[
   {key:'month',label:'Month',type:'month',required:true},{key:'departmentId',label:'Department',type:'select',placeholder:'All departments',lookup:'departments'}]};
 fixtures['/attendance-records/lookups']={departments:[{id:1,name:'Operations'}]};
 const seededReport=await render('pages/Reports.jsx','ReportTable',{reports:[seededRegister],today:'2026-12-21',initialFilters:{month:'2026-10',departmentId:1},search:''});
 assert.match(seededReport,/value="2026-10"/);
 assert.match(seededReport,/<option value="1" selected="">Operations<\/option>/);
 const costSeed={...seededRegister,id:'employer-cost-detail',title:'Employer cost by employee'};
 const seededCost=await render('pages/Reports.jsx','ReportTable',{reports:[seededRegister,costSeed],today:'2026-12-21',
  initialReportId:costSeed.id,initialFilters:{month:'2026-09',departmentId:1},search:''});
 assert.match(seededCost,/<option value="employer-cost-detail" selected="">Employer cost by employee<\/option>/);
 assert.match(seededCost,/value="2026-09"/);


 const reportPreview=await render('pages/Reports.jsx','Preview',{report,today:fixtures['/reports'].today});
 assert.match(reportPreview, /<summary>Notes<\/summary>/);
 assert.match(reportPreview, /<button[^>]*disabled=""[^>]*aria-expanded="false"[^>]*>Export/);
 assert.ok(!reportPreview.includes('Export Excel'));
 assert.ok(!reportPreview.includes('Date period'));
 fixtures['/reports/appraisal-lookups']={cycles:[{id:1,name:'Q4 review'}],ratings:[{id:'Standard',name:'Standard'}]};
 const appraisalReport={...report,title:'Appraisal results',lookupPath:'/reports/appraisal-lookups',filters:[
  {key:'cycleId',label:'Cycle',type:'select',lookup:'cycles',placeholder:'All cycles'},
  {key:'rating',label:'Rating',type:'select',lookup:'ratings',placeholder:'All ratings'},
 ]};
 const appraisalReportPreview=await render('pages/Reports.jsx','Preview',{report:appraisalReport,today:fixtures['/reports'].today});
 assert.match(appraisalReportPreview, /Q4 review/);
 assert.match(appraisalReportPreview, /Standard/);

 const portfolio={...report,id:'staff-loan-balances',title:'Loan balances by employee',columns:[
  {key:'employeeCode',header:'Employee ID'},{key:'principal',header:'Principal',type:'money'},{key:'status',header:'Status'}]};
 const resultMarkup=await render('pages/Reports.jsx','ReportResults',{report:portfolio,data:{total:86,items:[{id:1,employeeCode:'E-1',principal:12345.6,status:'active'}],summaryMetrics:[{label:'Active loans',value:'86'},{label:'Principal (ETB)',value:'6,450,000.00'}]},page:1,filtersChanged:true,onPage(){}});
 for(const label of ['86 matching records','Active loans','6,450,000.00','12,345.60','Active','Filters changed','Page 2','Showing 1–20 of 86 records'])assert.ok(resultMarkup.includes(label),label);
 assert.match(resultMarkup, /class="badge ok">Active<\/span>/);
 const repaidReport=await render('pages/Reports.jsx','ReportResults',{report:portfolio,data:{total:1,items:[{id:1,employeeCode:'E-1',principal:1234,status:'repaid'}]},page:1,onPage(){}});
 assert.match(repaidReport, /class="badge ok">Repaid<\/span>/, 'Report and staff-loan status must agree');


 const rangedReport={...report,filters:[
  {key:'from',label:'From date',type:'date',required:true},
  {key:'to',label:'To date',type:'date',required:true},
 ]};
 const rangePreview=await render('pages/Reports.jsx','Preview',{report:rangedReport,today:fixtures['/reports'].today});
 for(const label of ['Weekly','Monthly','Custom range','From date','To date']) assert.ok(rangePreview.includes(label));

 const actionTrigger=await render('pages/EmployeeActionsMenu.jsx','default',{employee:person,onSelect(){}});
 const menuActions=[{label:'Rename',ariaLabel:'Rename Operations',onClick(){}},{label:'Delete',ariaLabel:'Delete Operations',danger:true,onClick(){}}];
 const rowMenu=await render('components/RowActions.jsx','default',{label:'Actions for Operations',actions:menuActions});
 assert.equal((rowMenu.match(/<button/g)||[]).length,1,'Secondary actions must share a single menu trigger');
 assert.match(rowMenu,/aria-label="Actions for Operations"[^>]*aria-haspopup="menu"/);
 const menuItems=await render('components/RowActions.jsx','RowActionItems',{actions:menuActions,onClose(){}});
 assert.match(menuItems,/role="menuitem"[^>]*aria-label="Rename Operations"[^>]*>Rename<\/button>/);
 assert.match(menuItems,/class="row-action-danger"[^>]*aria-label="Delete Operations"[^>]*>Delete<\/button>/);
 const primaryAndMenu=await render('components/RowActions.jsx','default',{label:'Actions for Officer',primary:{label:'Job grades',onClick(){}},actions:menuActions});
 assert.match(primaryAndMenu,/>Job grades<\/button>/);
 assert.equal((primaryAndMenu.match(/aria-haspopup="menu"/g)||[]).length,1);
 const sole=await render('components/RowActions.jsx','default',{label:'Actions for Officer',actions:[{label:'View',onClick(){}}]});
 assert.ok(sole.includes('>View</button>')&&!sole.includes('aria-haspopup="menu"'));
 const readOnlyMenu=await render('components/RowActions.jsx','default',{label:'Read-only actions',actions:menuActions.map(action=>({...action,disabled:true}))});
 assert.match(readOnlyMenu,/aria-haspopup="menu"[^>]*disabled=""/);
 const compactTable=await render('components/Table.jsx','default',{caption:'Example records',rows:[{id:'001',amount:10}],columns:[{key:'id',header:'ID'},{key:'amount',header:'Amount',align:'num',className:'nowrap'},{key:'actions',header:'Actions',align:'action',render:()=>null}]});
 assert.match(compactTable,/data-density="compact"/);
 assert.match(compactTable,/class="nowrap num">10<\/td>/);
 assert.match(compactTable,/class="table-action-cell">Actions<\/th>/);

 assert.ok(actionTrigger.includes('Actions for Example Employee')&&actionTrigger.includes('aria-haspopup="menu"')&&actionTrigger.includes('aria-expanded="false"'));
 const actionItems=await render('pages/EmployeeActionsMenu.jsx','EmployeeStatusMenuItems',{employee:person,onSelect(){}});
 for(const label of ['Suspend','Terminate','Resign'])assert.ok(actionItems.includes(`>${label}</button>`));
 assert.ok(!actionItems.includes('Deactivate')&&!actionItems.includes('Activate'),'Active employee should not offer activation');
 const suspendedItems=await render('pages/EmployeeActionsMenu.jsx','EmployeeStatusMenuItems',{employee:{...person,status:'inactive',inactiveKind:'suspended'},onSelect(){}});
 assert.ok(/disabled=""[^>]*>Suspend<\/button>/.test(suspendedItems),'Current status is not disabled');
 assert.ok(suspendedItems.includes('>Activate</button>'),'Inactive employee must retain activation');
 const menuCallbacks={onClose(){},onEdit(){},onSalary(){},onSelect(){}};
 for(const [canManage,canReadSalary,canManageStatus] of [[true,true,true],[false,true,false],[true,false,false],[false,false,true],[false,false,false]]){
  const menuProps={canManage,canReadSalary,canManageStatus,...menuCallbacks};
  for(const scoped of [false,true]){
   const employee=scoped?{...person,canManage:false,canReadSalary:false,canManageStatus:false}:person;
   const menu=await render('pages/EmployeeActionsMenu.jsx','EmployeeActionsMenuItems',{employee,...menuProps});
   assert.ok(menu.includes('View profile'),'Profile must remain available to employee directory readers');
   assert.equal(menu.includes('>Edit employee</button>'),canManage&&!scoped,'Edit permission lost or leaked');
   assert.equal(menu.includes('>Salary</button>'),canReadSalary&&!scoped,'Salary permission lost or leaked');
   assert.equal(menu.includes('>Suspend</button>'),canManageStatus&&!scoped,'Status permission lost or leaked');
   assert.equal(menu.includes('role="separator"'),canManageStatus&&!scoped);
  }
 }
 const directory=await render('pages/Employees.jsx','EmployeeDirectoryTable',{
  rows:[{...person,departmentName:'Operations',jobTitle:'Officer',shiftName:'Hidden day shift'},
   {...person,id:2,employeeCode:'E-2',fullName:'Inactive Employee',status:'inactive',inactiveKind:'suspended'}],
  canManage:true,canReadSalary:true,canManageStatus:true,...menuCallbacks,
 });
 const headings=[...directory.matchAll(/<th[^>]* scope="col"[^>]*>([\s\S]*?)<\/th>/g)].map(m=>m[1].replace(/<[^>]*>/g,''));
 assert.deepEqual(headings,['Employee ID','Name','Department','Position','Employment type','Status','Actions'],'Directory columns/order changed');
 assert.ok(!directory.includes('Hidden day shift')&&!directory.includes('>Shift</th>'),'Shift should be hidden only from directory');
 assert.equal((directory.match(/aria-haspopup="menu"/g)||[]).length,2,'Exactly one action trigger per employee');
 assert.equal((directory.match(/<button/g)||[]).length,2,'Legacy standalone row action buttons remain');
 assert.ok(directory.includes('>Suspended</span>')&&directory.includes('>Active</span>'),'Status display lost');
 const directoryPager=await render('components/Table.jsx','Pager',{page:1,pageSize:20,total:1000,numbered:true,itemLabel:'employees',onPage(){}});
 assert.ok(directoryPager.includes('Showing 1–20 of 1,000 employees')&&directoryPager.includes('aria-current="page"')&&directoryPager.includes('aria-label="Page 50"'),'Numbered employee pagination lost');
 const standardPager=await render('components/Table.jsx','Pager',{page:1,pageSize:20,total:1000,onPage(){}});
 assert.ok(standardPager.includes('aria-label="Page 50"')&&standardPager.includes('Showing 1–20 of 1,000 records')&&standardPager.includes('aria-current="page"'),'List pagination must use the common numbered layout');
 const directoryPage=await render('pages/Employees.jsx','default');
 assert.match(directoryPage,/<div class="page-toolbar" role="group" aria-label="Employee filters and actions">[\s\S]*?type="search"[\s\S]*?All departments[\s\S]*?All statuses[\s\S]*?Add employee<\/button><\/div>/,'Add employee must share the filter toolbar');
 const department={id:1,name:'Operations'},shift={id:1,name:'Day',startTime:'08:00',endTime:'17:00',workDays:[1,2,3,4,5],graceMinutes:10};
 const privateFacts={maritalStatus:'married',spouseName:'Example Spouse',childrenNames:['First Child','Second Child'],emergencyContactName:'Example Contact',emergencyContactRelationship:'Sibling',emergencyContactPhone:'+251900000000',emergencyContactAddress:'Emergency address',addressRegion:'Example region',addressCity:'Addis Ababa',addressSubCity:'Example sub-city',addressWoreda:'03',addressKebele:'04',addressHouseNumber:'005',addressDetails:'Additional address note',pensionNumber:'0000123',tinNumber:'0012345678'};
 for(const props of [{employee:null},{employee:{...person,...privateFacts}}]){
  const html=await render('pages/EmployeeDialog.jsx','default',{...props,departments:[department],shifts:[shift]});
  for(const label of ['Employee ID','Full name','Gender','Date of birth','Field of study','Username','Department','Position','Start date','Family information','Spouse full name','Add child','Emergency contact','Residential address','Pension registration number','Tax Identification Number'])assert.ok(html.includes(label),`Employee form lost ${label}`);
  if(props.employee)for(const value of ['Example Spouse','First Child','Second Child','Remove child 2','0012345678'])assert.ok(html.includes(value),`Employee edit lost ${value}`);
 }
 const internForm=await render('pages/EmployeeDialog.jsx','default',{employee:{...person,employmentType:'intern',probationDays:90},departments:[department],shifts:[shift]});
 assert.ok(internForm.includes('Probation period (days)')&&internForm.includes('value="90"'),'Intern form lost probation days');
 const regularForm=await render('pages/EmployeeDialog.jsx','default',{employee:person,departments:[department],shifts:[shift]});
 assert.ok(!regularForm.includes('Probation period (days)'),'Non-intern unexpectedly has a probation field');
 await render('pages/DepartmentDialog.jsx','default',{department});
 const allowanceItems=[{type:'Transport',amountMinor:50050,taxable:false},{type:'Meal',amountMinor:10025,taxable:true}];
 const plainDepartment=await render('pages/DepartmentDialog.jsx','default',{department});
 assert.ok(!plainDepartment.includes('Add benefit')&&!plainDepartment.includes('Add allowance'),'Departments must not have allowance settings');
 const positionTyped=await render('pages/PositionDialog.jsx','default',{departmentId:1,position:{id:1,name:'Officer',basicMinor:100000,allowanceMinor:60075,allowanceTaxable:true,allowancePensionable:true,pensionApplies:true,allowances:allowanceItems,benefits:[{type:'Medical',amountMinor:10000,taxable:false},{type:'Holiday',amountMinor:20000,taxable:true}]}});
 for(const label of ['Add allowance','Allowance type','Monthly amount','Taxable','Transport','Meal','500.50','100.25'])assert.ok(positionTyped.includes(label),`Position allowance form lost ${label}`);
 const allowanceMarkup=positionTyped.match(/<table[^>]*aria-label="Position allowances"[^>]*>[\s\S]*?<\/table>/)?.[0];
 assert.ok(allowanceMarkup,'Position allowances must render as a table');
 const allowanceHeader=allowanceMarkup.match(/<thead>[\s\S]*?<\/thead>/)?.[0];
 assert.ok(allowanceHeader?.includes('aria-label="Add allowance"')&&allowanceHeader.includes('aria-label="Remove selected allowance"'),'Both row actions must be in the allowance table header');
 assert.equal((allowanceMarkup.match(/aria-label="Select allowance row /g)||[]).length,2);
 assert.equal((allowanceMarkup.match(/aria-label="Taxable allowance row /g)||[]).length,2);
 assert.ok(allowanceMarkup.includes('<tfoot>')&&allowanceMarkup.includes('600.75'));
 const benefitMarkup=positionTyped.match(/<table[^>]*aria-label="Position benefits"[^>]*>[\s\S]*?<\/table>/)?.[0];
 assert.ok(benefitMarkup,'Position benefits must render as a separate table');
 const benefitHeader=benefitMarkup.match(/<thead>[\s\S]*?<\/thead>/)?.[0];
 assert.ok(benefitHeader?.includes('aria-label="Add benefit"')&&benefitHeader.includes('aria-label="Remove selected benefit"'));
 assert.equal((benefitMarkup.match(/aria-label="Select benefit row /g)||[]).length,2);
 assert.equal((benefitMarkup.match(/aria-label="Taxable benefit row /g)||[]).length,2);
 assert.ok(benefitMarkup.includes('Medical')&&benefitMarkup.includes('Holiday')&&benefitMarkup.includes('300.00'));
 assert.notEqual(benefitMarkup.match(/type="radio" name="([^"]+)"/)?.[1],allowanceMarkup.match(/type="radio" name="([^"]+)"/)?.[1]);
 const emptyAllowance=await render('pages/AllowanceEditor.jsx','default',{rows:[],onChange(){}});
 assert.ok(emptyAllowance.includes('No allowances. Use + to add one.')&&emptyAllowance.includes('Remove selected allowance'));
 const readonlyAllowance=await render('pages/AllowanceEditor.jsx','AllowanceList',{items:allowanceItems});
 assert.ok(readonlyAllowance.includes('<table')&&readonlyAllowance.includes('600.75')&&!readonlyAllowance.includes('Add allowance'));
 assert.match(positionTyped, /class="table-wrap allowance-table-wrap" role="region" aria-label="Position allowances" tabindex="0"/);
 assert.match(positionTyped, /class="table-wrap allowance-table-wrap" role="region" aria-label="Position benefits" tabindex="0"/);
 assert.match(readonlyAllowance, /class="table-wrap allowance-table-wrap" role="region" aria-label="Allowance breakdown" tabindex="0"/);

 assert.ok(!positionTyped.includes('Inherited department allowances'));
 const newPosition=await render('pages/PositionDialog.jsx','default',{departmentId:1,position:null});
 assert.match(newPosition, /<button type="button" class="btn sm">Add job grade<\/button>/);
 assert.match(newPosition, /No job grade needed/);
 assert.ok(!newPosition.includes('Monthly basic salary'));
 assert.match(await render('pages/PositionDialog.jsx','default',{departmentId:1,position:{id:1,name:'Officer',basicMinor:100000,allowanceMinor:0}}), /position-name-row[\s\S]*Position name[\s\S]*>Add job grade</);
 assert.match(await render('pages/PositionGrades.jsx','PositionGradeList',{positionId:1,canManage:true}), />Add grade</);
 assert.match(await render('pages/PositionGrades.jsx','PositionGradeList',{positionId:1,canManage:true,startAdding:true}), />Save grade</);
 for(const name of ['HolidayDialog','ShiftDialog'])await render('pages/SettingsDialogs.jsx',name,{holiday:null,year:2026,shift});
 const request={id:1,employee:person.fullName,code:person.employeeCode,type:'Annual',dates:'30 Oct 2026',days:1,reason:'Family event'};
 const leaveType={id:1,name:'Vacation',defaultDays:20,isPaid:true,hasBalance:true,active:true};
 fixtures['/leave-admin/types']={year:2026,items:[leaveType,{id:2,name:'Old leave',defaultDays:3,isPaid:false,hasBalance:true,active:false}]};
 const typeMarkup=await render('pages/LeaveTypes.jsx');
 for(const value of ['Vacation','Old leave','Retired','Yearly entitlement','Paid','Add leave type'])assert.ok(typeMarkup.includes(value),`Leave configuration missing ${value}`);
 for(const type of [null,leaveType]){
   const markup=await render('pages/LeaveTypes.jsx','LeaveTypeDialog',{type,onClose(){},onSaved(){}});
   for(const label of ['Leave name','Default yearly days','Entitlement type','Pay',type?'Available for new requests':'Add leave type'])assert.ok(markup.includes(label),`Leave editor missing ${label}`);
 }
 for(const decision of ['approve','reject'])await render('pages/LeaveDialogs.jsx','DecisionDialog',{request,decision});
 await render('pages/LeaveDialogs.jsx','EntitlementDialog',{employee:person,year:2026,balance:{name:'Annual',entitled:20,adjusted:0,used:1,pending:0}});
 await render('pages/CorrectionDialog.jsx','default',{record:{...person,id:1,workDate:'2026-10-30',status:'present',checkInTime:'08:00',checkOutTime:'17:00'}});
 await render('pages/Payroll.jsx','SalaryEditDialog',{period,entry,field:'basicMinor'});
 for(const action of ['generate','regenerate','approve','pay'])await render('pages/PayrollWorkflowDialog.jsx','default',{action,month:period.month,period,total:1});
 await render('pages/IncomeTaxTab.jsx','TaxBase',{settings:calc});
 await render('pages/IncomeTaxTab.jsx','BracketEditor',{saved:[{fromMinor:0,toMinor:null,rate:10,fixedDeductionMinor:0}],serverProblems:[]});
 await render('pages/IncomeTaxTab.jsx','Preview',{items:[]});await render('pages/PensionTab.jsx','PensionForm',{saved:calc});
 await render('pages/OtherTaxesTab.jsx','OtherTaxDialog',{tax:null,bases:['gross','basic']});await render('pages/DeductionsTab.jsx','DeductionDialog',{item:null,employeeId:1});
 const linkedFund=await render('pages/Settlements.jsx','default',{},'/finance/settlements?loanFundPeriodId=1');
 assert.ok(linkedFund.includes('role="dialog"')&&linkedFund.includes('Staff loan fund payable'),'Dashboard fund link opens exact period details');
 await render('pages/Settlements.jsx','PaymentForm',{period,kind:'income_tax',balance:12000});await render('pages/Settlements.jsx','SettlementDetails',{period,kind:'pension'});
 await render('pages/Announcements.jsx','AnnouncementEditor',{item:{title:'Example',body:'Full message',status:'draft'}});
 await render('pages/Vacancies.jsx','VacancyEditor',{item:vacancy,today:period.today});await render('pages/Vacancies.jsx','Applications',{vacancy});
 const profile=await render('pages/Vacancies.jsx','ApplicantProfile',{profile:{...person,experienceSummary:'Experience remains available',positionHistory:[{id:1,department:'Operations',position:'Officer',recordedOn:'2025-01-01'}]}});
 assert.ok(profile.includes('Experience remains available')&&profile.includes('2025-01-01'),'Applicant snapshot details lost');
 await render('pages/AccessManagement.jsx','AccessDialog',{employee:person});await render('components/UnlockDialog.jsx','default',{open:true});
 const balanceProps={year:2026,items:[{leaveTypeId:1,name:'Annual leave',hasBalance:true,total:20,remaining:12,used:5,pending:3,adjusted:2},{leaveTypeId:2,name:'Unpaid leave',hasBalance:false,used:1,pending:0,adjusted:0}]};
 const balanceMarkup=await render('pages/portal/Leave.jsx','EmployeeLeaveBalances',balanceProps,'/portal/leave');
 for(const value of ['Annual leave','12 days left','No limit'])assert.ok(balanceMarkup.includes(value),`Leave balance lost ${value}`);
 const negativeBalance=await render('pages/portal/Leave.jsx','EmployeeLeaveBalances',{year:2026,items:[{...balanceProps.items[0],remaining:-2,used:21,pending:1}]},'/portal/leave');
 assert.ok(negativeBalance.includes('-2 days left')&&negativeBalance.includes('leave-empty'),'Overspent leave balance is not visible');
 assert.ok(!(await render('pages/portal/Leave.jsx','EmployeeLeaveBalances',{year:2026,items:[]},'/portal/leave')).includes('aria-label="Leave balances'),'Empty balances rendered an unused list');
 const ownProfile={...person,...privateFacts,gender:'female',dateOfBirth:'1995-02-28',fieldOfStudy:'Economics',experienceSummary:'Previous role in customer service'};
 const ownProps={profile:ownProfile,history:{items:[{id:1,position:'Officer',department:'Operations',recordedOn:'2025-01-01',baseline:true}],total:1,loading:false,error:''},page:1,summary:ownProfile.experienceSummary,editing:false,busy:false,saveError:''};
 const own=await render('pages/portal/Profile.jsx','ProfileDetails',ownProps,'/portal/profile');
 for(const value of [person.fullName,person.employeeCode,person.username,'Operations','Officer','Personal details &amp; contact','Employment','Previous role in customer service','Starting record','Female','Date of birth','Economics','Family information','Example Spouse','First Child','Second Child','Example Contact','Emergency address','Addis Ababa','0000123','0012345678'])assert.ok(own.includes(value),`Employee profile lost ${value}`);
 assert.ok(!own.includes('<input')&&!own.includes('<textarea'),'HR-managed profile facts became editable');
 const assertCompactFacts=markup=>{
  assert.equal((markup.match(/class="profile-facts profile-facts-compact"/g)??[]).length,6,'The profile should have six compact fact groups');
  const address=markup.match(/Residential address<\/h2><dl class="profile-facts profile-facts-compact">([\s\S]*?)<\/dl>/)?.[1];
  assert.ok(address,'Residential address needs a paired table-style fact grid');
  for(const label of ['Region','City / Town','Sub-city / Zone','Woreda','Kebele','House number','Additional details'])assert.ok(address.includes('<dt>'+label+'</dt>'),`Address field lost: ${label}`);
  for(const value of ['Example region','Addis Ababa','Example sub-city','03','04','005','Additional address note'])assert.ok(address.includes('<dd>'+value+'</dd>'),`Address value lost: ${value}`);
  assert.ok(markup.includes('class="profile-facts-list"')&&markup.includes('class="employee-profile-column"'),'Family details and independent compact profile columns are missing');
 };
 assertCompactFacts(own);
 await render('pages/portal/Profile.jsx','ProfileDetails',{...ownProps,editing:true},'/portal/profile');
 await render('pages/portal/Profile.jsx','ProfileDetails',{...ownProps,profile:{...ownProfile,fullName:'A very long employee name that must wrap in the identity header',email:null,phone:null},history:{items:[],total:0,loading:false,error:''}},'/portal/profile');
 const historyError=await render('pages/portal/Profile.jsx','ProfileDetails',{...ownProps,onRetry(){},history:{items:[],total:0,loading:false,error:'History unavailable'}},'/portal/profile');
 assert.ok(historyError.includes('History unavailable')&&historyError.includes('Try again'),'Position history error recovery disappeared');
 const html=await render('pages/SalaryDetailDialog.jsx','SalaryDetails',{data:salary});
 for(const label of ['Basic salary','Allowance','Gross salary','Taxable income','Income tax','Employee pension','Net salary','Total employer cost'])assert.ok(html.includes(label),`Salary detail lost ${label}`);
 assert.ok(html.includes('1,010.00')&&html.includes('1,310.00'),'Saved net/employer totals changed');
 const adminProfile={...person,departmentName:'Operations',positionName:'Officer',shiftName:'Day',gender:'female',dateOfBirth:'1995-11-05',fieldOfStudy:'Economics',experienceSummary:'Planning experience',positionHistory:{items:[{id:1,department:'Historic department',position:'Former Officer',recordedOn:'2025-01-02',baseline:true}],total:1}};
 const internOwn=await render('pages/portal/Profile.jsx','ProfileDetails',{...ownProps,profile:{...ownProfile,employmentType:'intern',probationDays:90}},'/portal/profile');
 assert.ok(internOwn.includes('Probation period')&&internOwn.includes('90 days'));
 assert.ok(!own.includes('Probation period'),'Non-intern portal profile shows probation');
 const internAdmin=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{profile:{...adminProfile,employmentType:'intern',probationDays:90}});
 assert.ok(internAdmin.includes('Probation period')&&internAdmin.includes('90 days'));
 for(const [inactiveKind,label] of [['suspended','Suspended'],['terminated','Terminated'],['resigned','Resigned']]){
  const html=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{profile:{...adminProfile,status:'inactive',inactiveKind}});
  assert.ok(html.includes(`>${label}</span>`),'Employee profile lost '+label);
 }
 const adminProfileHtml=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{profile:{...adminProfile,...privateFacts}});
 assertCompactFacts(adminProfileHtml);
 assert.ok(adminProfileHtml.includes('<h2><span class="employee-name">'+person.fullName+'</span></h2>'),'Employee profile names remain regular weight within semantic headings');
 for(const text of ['Personal details &amp; contact','Employment','Experience','Position history','Female','Economics','Planning experience','Historic department','Former Officer','Starting record','Family information','First Child','Second Child','Example Contact','Addis Ababa','0000123','0012345678'])assert.ok(adminProfileHtml.includes(text),`Admin employee profile lost ${text}`);
 assert.ok(!adminProfileHtml.includes('<textarea'),'Admin profile unexpectedly edits employee facts');
 for(const title of ['Incoming attachments','Outgoing attachments'])assert.ok(adminProfileHtml.includes(title),`Profile missing ${title}`);
 for(const title of ['Incoming attachments','Outgoing attachments']){
  const caption='>'+title+'</caption>',at=adminProfileHtml.indexOf(caption);
  assert.ok(at>=0,title+' must be a table');
  const actual=adminProfileHtml.slice(at).split('</table>')[0];
  assert.ok(actual.includes('Document type</th>')&&actual.includes('Document</th>'),title+' must have both columns');
  const row=actual.match(/<tr class="attachment-draft">[\s\S]*?<\/tr>/)?.[0];
  assert.ok(row&&row.includes('Enter type')&&row.includes('type="file"')&&row.includes('Upload'),title+' must add both fields in a table row');
 }
 // The vacancy review opens the same authorized employee profile but never permits edits/uploads.
 const candidateResource='/employees/1/profile',candidateAttachments='/employees/1/attachments';
 const previousCandidateProfile=fixtures[candidateResource],previousCandidateAttachments=fixtures[candidateAttachments];
 fixtures[candidateResource]={...adminProfile,...privateFacts,canManage:true};
 fixtures[candidateAttachments]={items:[{id:7,documentType:'Candidate document',fileName:'Candidate letter.pdf',byteSize:2048,uploadedBy:'hr.example'}],total:1};
 const candidateApplication={id:1,employeeProfileId:1,profile:{...person,positionHistory:[]}};
 globalThis.__compactReview.calls=[];
 const candidate=await render('pages/Vacancies.jsx','CandidateProfile',{application:candidateApplication});
 for(const text of ['Current employee profile','Profile at application','Family information','Government identification','Incoming attachments','Outgoing attachments','Candidate document','Candidate letter.pdf','Download Candidate letter.pdf','Position history'])assert.ok(candidate.includes(text),'Candidate profile missing '+text);
 assert.ok(!candidate.includes('attachment-draft')&&!candidate.includes('type="file"'),'Candidate review permits uploading documents');
 assert.ok(globalThis.__compactReview.calls.some(c=>c.path===candidateAttachments&&c.query.direction==='incoming'));
 assert.ok(globalThis.__compactReview.calls.some(c=>c.path===candidateAttachments&&c.query.direction==='outgoing'));
 globalThis.__compactReview.calls=[];
 const limitedCandidate=await render('pages/Vacancies.jsx','CandidateProfile',{application:{...candidateApplication,employeeProfileId:null}});
 assert.ok(limitedCandidate.includes('Profile at application')&&!limitedCandidate.includes('Family information')&&!limitedCandidate.includes('Download Candidate letter.pdf'));
 assert.ok(!globalThis.__compactReview.calls.some(c=>c.path?.startsWith('/employees/')),'Restricted reviewer requested live employee information');
 fixtures[candidateResource]={...adminProfile,canManage:false};
 const readCandidate=await render('pages/Vacancies.jsx','CandidateProfile',{application:candidateApplication});
 assert.ok(readCandidate.includes('Some personal details are restricted')&&readCandidate.includes('Incoming attachments')&&!readCandidate.includes('Family information'));
 globalThis.__compactReview.calls=undefined;
 if(previousCandidateProfile===undefined)delete fixtures[candidateResource];else fixtures[candidateResource]=previousCandidateProfile;
 if(previousCandidateAttachments===undefined)delete fixtures[candidateAttachments];else fixtures[candidateAttachments]=previousCandidateAttachments;
 const photoProps={profile:{...adminProfile,canManage:true,canManagePhoto:true,photoVersion:0},onPhotoSaved(){}};
 const emptyPhoto=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',photoProps);
 assert.match(emptyPhoto,/<div class="employee-photo-frame employee-photo-frame-editable"><div class="employee-profile-avatar" aria-hidden="true">[^<]+<\/div><button type="button" class="employee-photo-edit" aria-label="Upload photo" title="Upload photo"><svg[^>]*>[\s\S]*?<\/svg><\/button><\/div>/,'Upload must be an accessible, icon-only camera control attached to the avatar');
 assert.ok(!emptyPhoto.includes('>Upload photo<'),'No photo text button below the avatar');
 const existingPhoto=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{...photoProps,profile:{...photoProps.profile,photoVersion:1}});
 assert.match(existingPhoto,/<button type="button" class="employee-photo-edit" aria-label="Change photo" title="Change photo"><svg/,'An existing portrait uses the same camera control');
 assert.ok(!existingPhoto.includes('>Change photo<'));
 const readOnlyPhoto=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{...photoProps,readOnly:true,profile:{...photoProps.profile,photoVersion:1}});
 assert.ok(!readOnlyPhoto.includes('Change photo')&&!readOnlyPhoto.includes('Upload photo'),'Vacancy review cannot edit a portrait');
 const restrictedPhoto=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{...photoProps,profile:{...photoProps.profile,canManage:false,canManagePhoto:false,photoVersion:1}});
 assert.ok(!restrictedPhoto.includes('Change photo'),'Read-only managers cannot edit photos');
 const portalPhoto=await render('pages/portal/Profile.jsx','ProfileDetails',{...ownProps,profile:{...ownProfile,photoVersion:1}},'/portal/profile');
 assert.ok(!portalPhoto.includes('Change photo')&&!portalPhoto.includes('Upload photo'),'Self-service portrait is view-only');
 const photoEditor=await render('pages/EmployeeProfilePhoto.jsx','PhotoEditor',{profile:photoProps.profile,path:'/employees/1/photo',onClose(){},onSaved(){}});
 assert.ok(photoEditor.includes('Upload profile photo')&&photoEditor.includes('type="file"')&&photoEditor.includes('accept=".jpg,.jpeg,.png,.webp"')&&photoEditor.includes('Save photo'),'Photo editor lacks file selection or saving controls');
 const restrictedProfile=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{profile:{...adminProfile,canManage:false}});
 assert.ok(!restrictedProfile.includes('attachment-draft')&&!restrictedProfile.includes('type="file"'),'Out-of-management-scope viewer must not see an upload row');
 
 const longPrivateProfile=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{profile:{...adminProfile,...privateFacts,addressDetails:'Long residential address '+('address note '.repeat(35)),childrenNames:['First Child','Second Child','Third Child','Fourth Child'],tinNumber:'0000000001'}});
 assert.ok(longPrivateProfile.includes('address note '.repeat(35))&&longPrivateProfile.includes('Fourth Child')&&longPrivateProfile.includes('0000000001'),'Long or zero-prefixed profile values were clipped or lost');
 const legacyProfile=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{profile:{...adminProfile,gender:null,dateOfBirth:null,fieldOfStudy:null,email:null,phone:null,experienceSummary:'',positionHistory:{items:[],total:0}}});
 assert.ok(legacyProfile.includes('No experience added.')&&legacyProfile.includes('No position history recorded.'),'Legacy profile empty states lost');
 const historyPage=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{profile:{...adminProfile,positionHistory:{...adminProfile.positionHistory,total:12}},page:2,loading:true});
 assert.ok(historyPage.includes('Previous')&&historyPage.includes('aria-busy="true"'),'Profile history pagination/loading lost');
 for(const prefix of ['/hr','/finance']){
  const profileLink=await render('pages/EmployeeActionsMenu.jsx','EmployeeActionsMenuItems',{employee:person,...menuCallbacks},prefix+'/employees');
  assert.ok(profileLink.includes(`href="${prefix}/employees/1/profile"`)&&profileLink.includes('Profile for Example Employee'),'Employee profile link lost workspace or accessible name');
 }
 const fileItems=[{id:7,documentType:'Employment confirmation',fileName:'Employment letter.pdf',byteSize:2048,uploadedBy:'hr.example',uploadedAt:'2026-11-04T12:00:00Z'},{id:8,documentType:null,fileName:'Old document.pdf',byteSize:1024,uploadedBy:'hr.example',uploadedAt:'2026-11-04T12:00:00Z'}];
 const attachmentList=await render('pages/EmployeeAttachments.jsx','AttachmentList',{employeeId:1,items:fileItems});
 assertTableFields(attachmentList,'Attachments',{'Document type':'Employment confirmation','Document':'Employment letter.pdf','Size (KB)':'2','Uploaded by':'hr.example'});
 for(const text of ['Document type','Document','Employment confirmation','Not specified','Old document.pdf','Employment letter.pdf','hr.example','Size (KB)','Uploaded by','Uploaded on','Download Employment letter.pdf'])assert.ok(attachmentList.includes(text),`Attachment list lost ${text}`);
 const previousUser=globalThis.__compactReview.user;globalThis.__compactReview.user={role:'employee',permissions:permissionsFor({role:'employee',accessRoles:['finance']})};
 const financeProfile=await render('pages/EmployeeProfile.jsx','EmployeeProfileDetails',{profile:adminProfile});
 assert.ok(!financeProfile.includes('type="file"')&&!financeProfile.includes('attachment-draft')&&financeProfile.includes('Incoming attachments')&&financeProfile.includes('Document type'),'Finance can upload or cannot view attachments');
 assert.ok(!financeProfile.includes('Family information')&&!financeProfile.includes('Government identification'),'Restricted personal data was rendered without an authorized API response');globalThis.__compactReview.user=previousUser;
 const scopeRole={activities:['employees.manage','payroll_settings.manage']};
 const scopePicker=await render('pages/CustomAccessRoles.jsx','ScopeSelection',{role:scopeRole,departments:[{id:1,name:'Operations'},{id:2,name:'Finance'}],value:'department:1',onChange(){}});
 assert.ok(scopePicker.includes('value="department:1"')&&scopePicker.includes('value="department:2"'));
 assert.ok(!/<(?:select|option)[^>]*disabled/.test(scopePicker),'Mixed role must not disable department selection');
 assert.ok(scopePicker.includes('Not granted for this scope: Change payroll settings'),'Excluded activity must be shown before granting access');
 const allScope=await render('pages/CustomAccessRoles.jsx','ScopeSelection',{role:scopeRole,value:'all',onChange(){}});
 assert.ok(!allScope.includes('Not granted for this scope'));
 const roleEditor=await render('pages/CustomAccessRoles.jsx','RoleEditor',{role:{name:'Team Leader',activities:['attendance.read','attendance.qr','attendance.qr.lock']},onClose(){},onSaved(){}});
 for(const text of ['Team Leader','Correct attendance','Generate QR codes','Lock and unlock own QR screen','Approve another person','Supports department and employee scopes'])assert.ok(roleEditor.includes(text),`Custom role editor lost ${text}`);
 assert.ok(!roleEditor.includes('access.manage'),'Protected General Admin power appears as a custom checkbox');
 for(const text of ['Training and HCD','View employee progress history','Record promotions, demotions and lateral transfers','Suspend, terminate, resign and reactivate employees','Configure leave types and default days','Manage targeted training calls','Manage employee training nominations and completion records'])assert.ok(roleEditor.includes(text),`Missing recent feature role activity: ${text}`);
 const customManager={...person,role:'employee',accessRoles:[],customGrants:[{name:'Team Leader',scopeType:'departments',departmentIds:[1],employeeIds:[],permissions:['attendance.read','attendance.qr.read','attendance.qr','attendance.qr.lock']}]};customManager.permissions=permissionsFor(customManager);
 const oldUser=globalThis.__compactReview.user;globalThis.__compactReview.user=customManager;
 const customNav=await render('components/HrLayout.jsx');assert.ok(customNav.includes('href="/hr/attendance"')&&!customNav.includes('href="/hr/payroll"')&&!customNav.includes('href="/hr/access-management"'),'Custom role sidebar shows unticked pages');
 await render('pages/QrAttendance.jsx');globalThis.__compactReview.user=oldUser;
 const retireRows=[{id:1,employeeCode:'RET-1',fullName:'Retiring Employee',department:'Operations',position:'Officer',employmentStatus:'active',dateOfBirth:'1966-11-04',age:60,retirementDate:'2026-11-04',daysRemaining:0,status:'reached'},{id:2,employeeCode:'RET-2',fullName:'Upcoming Employee',employmentStatus:'active',dateOfBirth:'1966-11-05',age:59,retirementDate:'2026-11-05',daysRemaining:1,status:'within_year'},{id:3,employeeCode:'RET-3',fullName:'Legacy Employee',employmentStatus:'inactive',dateOfBirth:null,age:null,retirementDate:null,daysRemaining:null,status:'missing_birth_date'},{id:4,employeeCode:'RET-4',fullName:'Overdue Employee',employmentStatus:'active',dateOfBirth:'1966-11-03',age:60,retirementDate:'2026-11-03',daysRemaining:-1,status:'reached'}];
 const retireMarkup=await render('pages/Retirement.jsx','RetirementTable',{items:retireRows});
 for(const text of ['Retiring Employee','1966-11-04','1966-11-05','Retirement age reached','Within one year','Missing birth date','Today','&lt;1 month','&lt;1 month overdue','Inactive'])assert.ok(retireMarkup.includes(text),`Retirement report lost ${text}`);
 const approxRetirement=await render('pages/Retirement.jsx','RetirementTable',{items:[{...retireRows[0],id:11,daysRemaining:400},{...retireRows[0],id:12,daysRemaining:-730}]});
 for(const text of ['≈ 1 year 1 month','≈ 2 years 0 months overdue'])assert.ok(approxRetirement.includes(text),`Approximate retirement time lost ${text}`);
 const unsetRetirement=await render('pages/Retirement.jsx','RetirementAgeForm',{settings:{retirementAge:null,version:1},onSaved(){}});
 assert.ok(unsetRetirement.includes('Retirement age')&&unsetRetirement.includes('placeholder="Years"')&&unsetRetirement.includes('required=""'),'Retirement age setup missing');
 const retirementCard=await render('pages/Dashboard.jsx','DashboardContent',{data:fixtures['/dashboard']});
 for(const text of ['Nearing · 3 months','Passed','>4</dd>','>2</dd>','href="/hr/retirement"'])assert.ok(retirementCard.includes(text),`Dashboard retirement card lost ${text}`);
 const retirementUnset=await render('pages/Dashboard.jsx','DashboardContent',{data:{...fixtures['/dashboard'],retirement:{retirementAge:null,nearing:null,passed:null}}});
 assert.ok(retirementUnset.includes('Retirement age not set')&&!retirementUnset.includes('Nearing · 3 months'),'Unset retirement age shows misleading counts');
 const financeRetirement=await render('pages/Dashboard.jsx','DashboardContent',{data:fixtures['/dashboard']},'/finance');
 assert.ok(financeRetirement.includes('href="/finance/retirement"'),'Retirement link leaves finance workspace');
 const genderDashboard=async(employeeGender,totalEmployees)=>render('pages/Dashboard.jsx','DashboardContent',{data:{...fixtures['/dashboard'],stats:{...fixtures['/dashboard'].stats,totalEmployees},employeeGender}});
 const genderMarkup=await genderDashboard({male:{count:2,percentage:66.7},female:{count:1,percentage:33.3},unspecified:{count:0,percentage:0}},3);
 for(const value of ['Employee gender share','Male','Female','<strong>2</strong>','<strong>1</strong>','(66.7%)','(33.3%)'])assert.ok(genderMarkup.includes(value),`Dashboard gender share lost ${value}`);
 assert.ok(!genderMarkup.includes('Unspecified'),'Unneeded unspecified gender shown');
 const legacyGender=await genderDashboard({male:{count:1,percentage:50},female:{count:0,percentage:0},unspecified:{count:1,percentage:50}},2);
 assert.ok(legacyGender.includes('Unspecified')&&legacyGender.includes('(50%)'),'Missing gender records hidden');
 const emptyGender=await genderDashboard({male:{count:0,percentage:0},female:{count:0,percentage:0},unspecified:{count:0,percentage:0}},0);
 assert.ok(emptyGender.includes('(0%)')&&!/NaN|Infinity/.test(emptyGender),'Empty employee percentages invalid');
 const chartMarkup=await render('pages/Dashboard.jsx','DashboardContent',{data:{...fixtures['/dashboard'],employeeDepartments:[{id:1,name:'Operations',count:8,male:6,female:2,unspecified:0},{id:null,name:'Unassigned',count:2,male:0,female:1,unspecified:1}]}});
 for(const value of ['Gender share','role="img"','Employees by department','Department headcount','Operations','Unassigned','height="184"','Male: 6 (75%)','Female: 2 (25%)','Unspecified: 1','x="103" y="22" width="14" height="120"','x="123" y="102" width="14" height="40"'])assert.ok(chartMarkup.includes(value),`Dashboard charts lost ${value}`);
 assert.ok(!/NaN|Infinity/.test(emptyGender),'Empty chart has invalid geometry');
 assert.ok(emptyGender.includes('No employees'),'Empty department chart missing');
 const skeleton=await render('components/Skeleton.jsx','default',{variant:'dashboard'});
 assert.ok(skeleton.includes('role="status"')&&skeleton.includes('aria-hidden="true"'),'Skeleton announcements/decorations lost');
 const field=await render('components/Field.jsx','default',{label:'Employee search',type:'search',placeholder:'Name or ID',error:'Example error'});
 for(const match of field.matchAll(/(?:for|aria-describedby)="([^"]+)"/g))for(const id of match[1].split(' '))assert.ok(field.includes(`id="${id}"`),'Field label/error reference has no target');
 const describedField=await render('components/Field.jsx','default',{id:'expense-code',label:'Code',required:true,hint:'Use code',error:'Code required','aria-describedby':'external-note','aria-invalid':false});
 assert.match(describedField,/for="expense-code"/);
 assert.match(describedField,/aria-describedby="external-note expense-code-hint expense-code-err"/);
 assert.match(describedField,/aria-invalid="true"/);
 assert.match(describedField,/class="field-required" aria-hidden="true"/);
 assert.ok(describedField.includes('id="expense-code-hint"')&&describedField.includes('id="expense-code-err"'),'Field description references missing');
 assert.ok(!field.includes('field-required'),'Optional search incorrectly marked required');
 const dialog=await render('components/Modal.jsx','default',{open:true,title:'Example dialog',children:'Form content',footer:'Save'});
 assert.match(dialog,/role="dialog" aria-modal="true"/);
 assert.match(dialog,/class="modal-head".*class="modal-body">Form content<\/div><div class="modal-foot">Save<\/div>/);
 const confirmDialog=await render('components/Modal.jsx','default',{open:true,title:'Confirm',confirmation:true,wide:true,dismissible:false,children:'Review',footer:'Confirm'});
 assert.match(confirmDialog,/class="modal wide modal-confirmation"/);
 assert.ok(!confirmDialog.includes('aria-label="Close"'),'Mandatory confirmation became dismissible');
 const section=await render('components/FormSection.jsx','default',{title:'Loan details',grid:true,children:'Fields'});
 assert.match(section,/<fieldset class="form-section"><legend>Loan details<\/legend><div class="form-grid">Fields<\/div><\/fieldset>/);
 const sample={caption:'Example records',columns:[{key:'id',header:'ID'}],empty:'No matching employees'};
 const noRows=await render('components/Table.jsx','default',sample);
 assert.match(noRows,/class="state ".*class="feedback-state feedback-empty feedback-table" role="status".*No matching employees/);
 const pendingRows=await render('components/Table.jsx','default',{...sample,loading:true});
 assert.match(pendingRows,/role="status">Loading Example records…<\/span><div class="table-wrap".*aria-busy="true"/);
 assert.equal((pendingRows.match(/class="skeleton-table-row"/g)||[]).length,5);
 assert.ok(!pendingRows.includes(sample.empty)&&!pendingRows.includes('Updating…'),'Do not present loading as an empty result or background refresh');
 const refreshedRows=await render('components/Table.jsx','default',{...sample,loading:true,rows:[{id:'ERP-001'}]});
 assert.ok(refreshedRows.includes('Updating Example records…')&&refreshedRows.includes('ERP-001')&&refreshedRows.includes('class="table-refresh"')&&!refreshedRows.includes('skeleton-table-row'),'Refresh keeps existing rows');
 const failedRows=await render('components/Table.jsx','default',{...sample,loading:true,error:'Could not load employees',onRetry(){}});
 assert.match(failedRows,/class="feedback-state feedback-error feedback-table"><span class="feedback-message" role="alert">Could not load employees<\/span><button[^>]*>Try again<\/button>/);
 assert.ok(!failedRows.includes('skeleton-table-row')&&!failedRows.includes('table-refresh'),'Error takes priority in table');
 const unavailable=await render('components/FeedbackState.jsx','ErrorState',{children:'Not available'});
 assert.ok(unavailable.includes('Not available')&&!unavailable.includes('Try again'),'No false retry action');
 const resourceError=await render('pages/payrollResource.jsx','ResourceState',{error:'Could not load data',onRetry(){}});
 assert.match(resourceError,/class="feedback-state feedback-error form-error"><span class="feedback-message" role="alert">Could not load data/);
 const resourceLoading=await render('pages/payrollResource.jsx','ResourceState',{loading:true,error:'Old error',label:'Loading settings…'});
 assert.ok(resourceLoading.includes('Loading settings…')&&!resourceLoading.includes('Old error'),'Preserve loading precedence in resource blocks');
 const loadingPager=await render('components/Table.jsx','Pager',{page:1,pageSize:20,total:0,loading:true});
 assert.ok(loadingPager.includes('Loading results…')&&!loadingPager.includes('No results'),'Loading is not an empty pagination result');
 const errorPager=await render('components/Table.jsx','Pager',{page:1,pageSize:20,total:0,error:'Network failure'});
 assert.ok(errorPager.includes('Results unavailable')&&!errorPager.includes('No results'),'Failed request is not an empty result');
 const updatingPager=await render('components/Table.jsx','Pager',{page:1,pageSize:20,total:200,loading:true});
 assert.ok(updatingPager.includes('Updating results…')&&updatingPager.includes('aria-label="Page 2"'),'Refresh keeps pagination controls');
 const disabledPager=await render('components/Table.jsx','Pager',{page:1,pageSize:20,total:0,disabled:true});
 assert.ok(disabledPager.includes('No results')&&!disabledPager.includes('Loading results…'),'Action busy state is not a fetch state');
 const toasts=await render('components/Toast.jsx','ToastList',{list:[{id:1,type:'success',message:'Saved'},{id:2,type:'error',message:'Request failed'}]});
 assert.match(toasts,/role="status" aria-live="polite" aria-atomic="false" aria-relevant="additions text"><span>Success: Saved<\/span>/);
 assert.match(toasts,/role="alert" aria-atomic="false" aria-relevant="additions text"><span>Error: Request failed<\/span>/);
 assert.equal((toasts.match(/aria-label="Dismiss"/g)||[]).length,2);
 assert.ok(toasts.includes('class="toast-kind">Success')&&toasts.includes('class="toast-kind">Error'),'Visible feedback type is not color-only');
 // Navigation remains the original permission-filtered shell, with a closed drawer
 // on initial render and native route-current links in the employee portal.
 const managementShell=await render('components/HrLayout.jsx','default',{},'/hr/employees');
 assert.match(managementShell,/class="icon-btn menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="hr-nav"/);
 assert.match(managementShell,/<aside id="hr-nav" class="sidebar">/);
 assert.ok(!managementShell.includes('Close menu')&&managementShell.includes('href="#main"')&&managementShell.includes('id="main"'),'Closed drawer must leave main navigation available');
 const employeeShell=await render('pages/portal/PortalLayout.jsx','default',{},'/portal/payslips');
 assert.match(employeeShell,/<nav class="portal-tabs" aria-label="Main">/);
 assert.match(employeeShell,/aria-current="page"[^>]*href="\/portal\/payslips"|href="\/portal\/payslips"[^>]*aria-current="page"/);
 assert.ok(employeeShell.includes('href="#main"')&&employeeShell.includes('id="main"'),'Portal skip target missing');
 const trainingSelector=await render('pages/TrainingDevelopment.jsx','TrainingEmployeeSelector',{selected:[],onChange(){}});
 assert.match(trainingSelector,/<label class="training-checkbox"><input type="checkbox" aria-label="Select [^"]+"[^>]*\/><\/label>/);
 console.log(`Passed ${checks} offline render cases plus salary/profile/permission/accessibility assertions.`);
 console.log('Uses local fixtures and inline portals. Does not execute effects, network mutations or browser interactions.');
}finally{await server.close();delete globalThis.__compactReview;delete globalThis.document;}
