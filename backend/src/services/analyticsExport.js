import ExcelJS from 'exceljs';
import {HttpError} from '../middleware/error.js';
import {attendancePdf} from './attendancePdf.js';
import {companyDate} from './attendance.js';
import {config} from '../config.js';
import {formatMoneyMinor} from './reportExportOverview.js';

// Keep overlapping cohorts and measures separate. This is a long-form
// pivot-ready export, not a sum of each row in an analytics response.
const bases={
  'payroll-overview':'Paid payroll only. Indicators and departments use the latest paid month in each selected currency; monthly trends include all selected months. Missing paid months are not zero. Employee counts are per payroll month.',
  'payroll-earnings':'Paid payroll only. Current earnings and saved allowance/benefit type breakdowns use the latest paid month for each currency. Legacy taxability is unrecorded.',
  'payroll-deductions':'Paid payroll only. Current deductions use the latest paid month. Staff loan deductions exclude settlement transfers; legacy manual loan items remain other deductions.',
  'employer-cost':'Paid payroll only. Current employer cost uses the latest paid month in each currency.',
  'workforce-overview':'Current registered employee status and active workforce demographics; age and tenure as of the company date.',
  'workforce-turnover':'Recorded starts and termination/resignation events by date, not suspensions or inferred historical headcount.',
  'workforce-progress':'Saved promotion, demotion and lateral transfer records by effective date.',
  'workforce-recruitment':'Application start cohorts with currently recorded outcomes; vacancy counts are unique within each cohort, not additive.',
  'attendance-intelligence':'Saved attendance days and minutes; missing records are not absences. On-time share uses present and late; absence share excludes on-leave days.',
  'leave-intelligence':'Saved request working days attributed once to request start month, using current request outcomes.',
  'leave-balance-intelligence':'Effective-year defaults and individual adjustments; unlimited leave types excluded. Remaining days exclude approved and pending days.',
  'appraisal-intelligence':'Opened appraisal cycle start cohorts with current outcomes. Average scores and rating counts use approved results only.',
  'training-intelligence':'Training start cohorts and current record outcomes. Completion share excludes cancelled records. Completed days are inclusive calendar participant-days. Targeted calls counted once within scope.',
  'loan-portfolio':'Current funded loans and saved repayment schedule. Overdue/due monitoring excludes paused loans; reservations are approved unpaid payroll and do not reduce principal.',
  'loan-ledger':'Posted principal ledger by transaction date. Opening balance includes prior activity, closing adds disbursements and subtracts direct/payroll repayments; fund transfers excluded.',
  'settlement-liabilities':'Paid payroll month liabilities with all currently recorded transfers. Pension includes employee and employer portions; missing paid periods are not zero.',
  'requests-intelligence':'Company-local submission cohorts with current outcomes. Overdue means open with required-by date before today. Decision and completion averages use elapsed calendar hours from saved status events; missing events are excluded. Receiving department ID and current name identify groups; type breakdown uses saved type names within each department.',
  'per-diem-portfolio':'Current approved per diem requests only. Open advances, pending additional payments and refunds are separate; confirmed entitlement is actual travel at the saved rate and does not include unreconciled estimates.',
  'per-diem-expenditure':'Actual advance/payment/refund dates for cash; company-local confirmation date for final entitlement, a separate non-cash measure. Refunds reduce net cash outflow. No payroll entries or duplicate settlement transfers.',
  'settlement-transfers':'Recorded payments by actual payment date and originating paid payroll month. Loan-fund transfers are not a second principal repayment.',
};
const names={
  employeeCount:'Employees paid',grossMinor:'Gross payroll',netMinor:'Net pay',otherMinor:'Other deductions',
  otherDeductionMinor:'Other deductions',staffLoanMinor:'Staff loan payroll deductions',pensionMinor:'Employee pension',
  employerPensionMinor:'Employer pension',basicMinor:'Basic pay',allowanceMinor:'Allowances',benefitMinor:'Benefits',
  employerCostMinor:'Employer cost',registered:'Registered employees',unclassified:'Unclassified inactive',on_leave:'On leave',
  lateMinutes:'Late minutes',punctuality:'On-time share',absenceShare:'Absence share',averageLateMinutes:'Average late minutes',
  averageScore:'Average approved score',approvalRate:'Approval rate',completionRate:'Completion share',utilization:'Leave utilization',
  averageResponseHours:'Average first decision',averageCompletionHours:'Average completion',decisions:'Requests with a first decision',completions:'Requests with a completion event',overdue:'Overdue open requests',open:'Open requests',
  completedDays:'Completed participant-days',publishedCalls:'Published targeted calls',disbursedMinor:'Disbursed principal',
  directMinor:'Direct repayments',payrollMinor:'Payroll repayments',repaidMinor:'Repaid principal',
  openingMinor:'Opening principal',closingMinor:'Closing principal',outstandingMinor:'Outstanding',
  overdueMinor:'Prior-month overdue principal',reservedMinor:'Approved unpaid payroll reservations',dueMinor:'Due amount',
  loanFundMinor:'Staff loan fund',loanDueMinor:'Loan fund due',loanSettledMinor:'Loan fund transferred',
  loanOutstandingMinor:'Loan fund outstanding',taxMinor:'Income tax',pensionDueMinor:'Pension due',
  approvedMinor:'Approved estimates',advanceMinor:'Advances recorded',openAdvanceMinor:'Open advances',unreconciledAdvanceMinor:'Unreconciled advances',
  additionalDueMinor:'Additional payable',refundDueMinor:'Refund receivable',settledEntitlementMinor:'Confirmed entitlement',
  additionalPaidMinor:'Additional paid',refundReceivedMinor:'Refund received',cashPaidMinor:'Cash paid',netCashMinor:'Net cash outflow',
  comparisonTotalMinor:'Comparison total',comparisonGrossMinor:'Comparison gross payroll',entitled:'Entitled days',
  adjusted:'Adjusted days',used:'Approved days used',pending:'Pending',remaining:'Remaining days',
};
const labels={gender:'Gender (active)',employment:'Employment type (active)',age:'Age (active)',tenure:'Tenure (active)',
  trend:'Monthly trend',departments:'Department',destinations:'Destination',types:'Type',priorities:'Priority',statuses:'Status',periods:'Payroll month',
  cycles:'Appraisal cycle',ratings:'Approved rating',earningsTypes:'Earnings type',items:'Breakdown'};
const metadataKeys=new Set(['id','departmentId','departmentName','loanTypeId','cycleId','vacancyId','vacancyTitle','label','kind','taxable','month','paidOn','comparison','totals']);
const percents=new Set(['punctuality','absenceShare','approvalRate','completionRate','utilization']);
const labelFor=key=>names[key]??key.replace(/Minor$/,'').replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());
const dimensionLabel=(key,label)=>key==='age'?({under_25:'Under 25','25_34':'25–34','35_44':'35–44','45_54':'45–54','55_plus':'55+',unrecorded:'Unrecorded'}[label]??labelFor(label)):
  key==='tenure'?({under_1:'Under 1 year','1_4':'1–4 years','5_9':'5–9 years','10_plus':'10+ years',not_started:'Not started'}[label]??labelFor(label)):labelFor(label);
const periodLabel=range=>range?range.fromMonth+' to '+range.toMonth:null;
function spanLabel(d,data){
  return d.latestMonth??periodLabel(data.fromMonth?data:null)??(data.year?String(data.year):data.asOf??'Current');
}
function compareLabel(d,data){
  return d.comparisonMonth??periodLabel(d.comparisonRange??data.comparisonRange)??'Comparison';
}
function datasetLabel(d){
  if(d.currency)return d.currency;
  return 'Unrecorded ('+(d.originMonth??d.latestMonth??d.key?.slice(8)??'payroll month')+')';
}
function rowName(row){
  const base=row.vacancyTitle?row.vacancyTitle+(row.departmentName?' · '+row.departmentName:''):row.departmentName??row.month??row.label??'Unrecorded';
  return row.kind?row.kind+' · '+base+' · '+(row.taxable===true?'Taxable':row.taxable===false?'Non-taxable':'Taxability unrecorded'):base;
}

export function analyticsExportRows(id,data,datasetKey,{limit=5000}={}){
  const currencyBased=Array.isArray(data.datasets);
  const datasets=currencyBased?(datasetKey?data.datasets.filter(d=>d.key===datasetKey):data.datasets):[data];
  if(datasetKey&&(!currencyBased||!datasets.length))throw new HttpError(409,'The selected currency is no longer available. Refresh analytics and try again.','dataset_changed');
  const rows=[];
  function add(row){
    if(rows.length>=limit)throw new HttpError(422,'This analytics export exceeds '+limit.toLocaleString('en-US')+' rows. Narrow the filters and try again.','export_limit');
    rows.push(row);
  }
  for(const d of datasets){
    const currency=currencyBased?datasetLabel(d):'Not applicable',currentPeriod=spanLabel(d,data),previousPeriod=compareLabel(d,data);
    function measure(section,group,period,key,value){
      const monetary=key.endsWith('Minor'),n=monetary&&value!=null?BigInt(value):null;
      const unit=monetary?'Currency units':percents.has(key)?'%':key.endsWith('Hours')?'Hours':key.endsWith('Days')||key==='averageLateMinutes'||key==='lateMinutes'?
        (key.endsWith('Minutes')?'Minutes':'Days'):key==='averageScore'?'Score':id==='leave-balance-intelligence'&&['entitled','adjusted','total','used','pending','remaining'].includes(key)?'Days':'Count';
      const metric=key==='value'?(section==='Approved rating'?'Approved reviews':'Count'):
        id==='settlement-transfers'&&key==='pensionMinor'?'Pension':
        id==='loan-portfolio'&&key==='dueMinor'?'Scheduled due, unreserved':
        id==='leave-balance-intelligence'&&key==='total'?'Adjusted entitlement':
        id==='leave-balance-intelligence'&&key==='pending'?'Pending days':
        id==='workforce-recruitment'&&key==='vacancies'?'Vacancies with applications':labelFor(key);
      // Excel stores up to 15 significant decimal digits. Keep larger
      // amounts as exact decimal text rather than rounding a cent.
      const display=value==null?'Not available':monetary?formatMoneyMinor(n):value;
      const excel=n!=null?(n>=-999999999999999n&&n<=999999999999999n?Number(n)/100:display.replace(/,/g,'')):value==null?'Not available':value;
      add({currency,section,group,period,metric,value:display,excel,unit,monetary});
    }
    function measures(section,group,period,obj){
      if(!obj){add({currency,section,group,period,metric:'No data',value:'Not available',excel:'Not available',unit:'—'});return;}
      for(const [key,value] of Object.entries(obj)){
        if(metadataKeys.has(key)||typeof value==='object'&&value!==null)continue;
        measure(section,group,period,key,value);
      }
    }
    measures('Overview','Current',currentPeriod,d.current);
    const hasComparison=!!(d.comparisonMonth||d.comparisonRange||(!currencyBased&&data.comparisonRange)||d.comparison);
    if(hasComparison)measures('Overview','Comparison',previousPeriod,d.comparison);
    for(const key of ['gender','employment','age','tenure']){
      if(d[key])for(const [name,value] of Object.entries(d[key]))measure(labels[key],dimensionLabel(key,name),currentPeriod,'value',value);
    }
    for(const key of ['trend','departments','destinations','types','priorities','statuses','periods','cycles','ratings','earningsTypes','items']){
      if(!Array.isArray(d[key]))continue;
      const section=key==='items'?(id==='workforce-recruitment'?'Vacancy':'Department'):labels[key];
      for(const row of d[key]){
        const group=rowName(row),period=key==='trend'?row.month:currentPeriod;
        if(key==='trend'){measures(section,'Current',period,row.totals);continue;}
        const {comparison,comparisonGrossMinor,comparisonTotalMinor,...current}=row;
        measures(section,group,period,current);
        if(row.paidOn)add({currency,section,group,period,metric:'Payroll paid on',value:row.paidOn,excel:row.paidOn,unit:'Date'});
        if(comparison)measures(section+' comparison',group,previousPeriod,comparison);
        for(const [k,v] of [['comparisonGrossMinor',comparisonGrossMinor],['comparisonTotalMinor',comparisonTotalMinor]]){
          if(hasComparison&&v!==undefined)measure(section+' comparison',group,previousPeriod,k,v);
        }
      }
    }
  }
  return rows;
}
const columns=[
  {key:'currency',header:'Currency / origin',width:23},{key:'section',header:'Breakdown',width:23},
  {key:'group',header:'Group',width:31},{key:'period',header:'Period',width:22},
  {key:'metric',header:'Metric',width:32},{key:'value',header:'Value',width:22},{key:'unit',header:'Unit',width:14},
];
const filterLabel=key=>({departmentId:'Department ID',loanTypeId:'Loan type ID',cycleId:'Appraisal cycle ID',comparison:'Comparison',status:'Status'}[key]??labelFor(key));
const filterText=value=>typeof value==='string'?value.replace(/_/g,' '):String(value);
function exportContext(def,data,filters,key,rows){
  const generatedAt=new Date(),asOf=data.asOf??companyDate();
  const period=filters.fromMonth?filters.fromMonth+' to '+filters.toMonth:filters.year?String(filters.year):asOf;
  const description=bases[def.id]+(def.id==='requests-intelligence'?' Receiving-department scope applies. Rows represent overlapping measures and must not be summed across breakdowns.':' Current department assignments and current access scope are used when applicable. Currencies and unrecorded originating months stay separate. Rows represent overlapping measures and must not be summed across breakdowns.');
  const filterDetails=Object.entries(filters).filter(([k])=>!['fromMonth','toMonth','year'].includes(k)).map(([k,v])=>[filterLabel(k),filterText(v)]);
  filterDetails.push(['Currency selection',key??'All available / not applicable']);
  return {title:def.title+' – analytics',company:config.company.name,group:def.group,period,columns,rows,generatedAt,
    overview:{generated:new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:config.company.timezone}).format(generatedAt)+' ('+config.company.timezone+')',
      filterDetails,metrics:[],description}};
}
async function workbook(ctx){
  const book=new ExcelJS.Workbook();book.creator=ctx.company;book.created=ctx.generatedAt;
  const overview=book.addWorksheet('Overview',{views:[{showGridLines:false}]});
  overview.columns=[{width:26},{width:95}];
  const heading=row=>{row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF18324D'}};row.font={bold:true,color:{argb:'FFFFFFFF'}};row.height=26;};
  heading(overview.addRow([ctx.title]));overview.mergeCells('A1:B1');
  overview.addRows([['Company',ctx.company],['Category',ctx.group],['Period / as of',ctx.period],['Generated',ctx.overview.generated],['Exported measure rows',ctx.rows.length],...ctx.overview.filterDetails]);
  const note=overview.addRow(['Methodology',ctx.overview.description]);note.alignment={wrapText:true,vertical:'top'};note.height=100;
  const sheet=book.addWorksheet('Analytics data',{views:[{state:'frozen',ySplit:1,showGridLines:false}]});
  sheet.columns=columns.map(c=>({header:c.header,key:c.key,width:c.width}));
  heading(sheet.getRow(1));
  for(const item of ctx.rows){
    const row=sheet.addRow({...item,value:item.excel});
    if(typeof item.excel==='number'&&item.monetary)row.getCell('value').numFmt='#,##0.00';
    row.alignment={vertical:'top',wrapText:true};
  }
  sheet.autoFilter={from:{row:1,column:1},to:{row:sheet.rowCount,column:columns.length}};
  return book.xlsx.writeBuffer();
}
export async function renderAnalyticsExport(def,data,filters,key,format){
  const rows=analyticsExportRows(def.id,data,key,{limit:format==='pdf'?1500:5000});
  const context=exportContext(def,data,filters,key,rows);
  return {buffer:await(format==='xlsx'?workbook(context):attendancePdf(context)),rowCount:rows.length};
}
