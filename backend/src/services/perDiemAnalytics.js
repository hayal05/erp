import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission} from './permissions.js';
import {withAnalyticsRead} from './analyticsRead.js';
import {companyDate} from './attendance.js';
import {workforcePeriodSchema,workforceRange} from './workforceAnalytics.js';
import {perDiemRead,perDiemDimensionSchema,perDiemReportLookups,scopedPerDiemCte,perDiemActivityCte} from './perDiemReports.js';
import {perDiemSettlementStatuses} from '../../../shared/perDiem.mjs';

export const perDiemAnalyticsDefinitions=[
  {id:'per-diem-portfolio',group:'Per diem',title:'Travel & settlement monitoring',snapshot:true},
  {id:'per-diem-expenditure',group:'Per diem',title:'Per diem expenditure & cash flow'},
];
export const perDiemAnalyticsCatalog=user=>hasPermission(user,perDiemRead)
  ?perDiemAnalyticsDefinitions.map(({id,group,title})=>({id,group,title})):[];
export const perDiemAnalyticsSchema=def=>def.snapshot
  ?{...perDiemDimensionSchema,settlementStatus:v.enum({values:perDiemSettlementStatuses})}
  :{...workforcePeriodSchema,...perDiemDimensionSchema};
const assertAccess=(user,def)=>{
  if(!perDiemAnalyticsDefinitions.includes(def)||!hasPermission(user,perDiemRead))throw new HttpError(403,'Per diem analysis access is not allowed','forbidden');
};
export async function perDiemAnalyticsLookups(user,def){assertAccess(user,def);return perDiemReportLookups(user);}
const n=v=>Number(v??0),m=v=>BigInt(v??0);
const intSum=(rows,key)=>rows.reduce((acc,row)=>acc+n(row[key]),0);
const stringSum=(rows,key)=>rows.reduce((acc,row)=>acc+m(row[key]),0n).toString();
const depKey=r=>r.department_id==null?'unassigned':String(r.department_id);
const department=r=>({id:depKey(r),departmentId:r.department_id==null?null:Number(r.department_id),departmentName:r.department_name??'Unassigned'});
const destination=r=>({id:r.destination,label:r.destination});
const travel=r=>({id:r.travel_type,label:r.travel_type==='international'?'International':'Domestic'});
const state=r=>({id:r.settlement_status,label:{unreconciled:'Unreconciled',pending:'Awaiting confirmation',settled:'Settled'}[r.settlement_status]});
function groups(rows,key){
  const map=new Map();for(const row of rows){const k=key(row);if(!map.has(k))map.set(k,[]);map.get(k).push(row);}return [...map.values()];
}
const sortMoney=(rows,key)=>rows.sort((a,b)=>m(a[key])>m(b[key])?-1:m(a[key])<m(b[key])?1:String(a.id).localeCompare(String(b.id)));
const dimensions=filters=>({departmentId:filters.departmentId??null,travelType:filters.travelType??null,destination:filters.destination??null});
const dataset={key:'currency:ETB',currency:'ETB'};
const portfolioKeys=['approvedMinor','advanceMinor','openAdvanceMinor','unreconciledAdvanceMinor','additionalDueMinor','refundDueMinor','settledEntitlementMinor'];
function portfolioTotals(rows){
  return {...Object.fromEntries(portfolioKeys.map(key=>[key,stringSum(rows,key)])),approvedCount:intSum(rows,'request_count'),
    unreconciledCount:intSum(rows.filter(r=>r.settlement_status==='unreconciled'),'request_count'),
    pendingSettlementCount:intSum(rows.filter(r=>r.settlement_status==='pending'),'request_count'),
    settledCount:intSum(rows.filter(r=>r.settlement_status==='settled'),'request_count')};
}
function portfolioGroup(rows,key,identity){
  return sortMoney(groups(rows,key).map(list=>({...identity(list[0]),...portfolioTotals(list)})),'openAdvanceMinor');
}
export function buildPerDiemPortfolio(rows,filters,today){
  return {asOf:today,...dimensions(filters),settlementStatus:filters.settlementStatus??null,datasets:rows.length?[{
    ...dataset,current:portfolioTotals(rows),
    departments:portfolioGroup(rows,depKey,department),destinations:portfolioGroup(rows,r=>r.destination,destination),
    types:portfolioGroup(rows,r=>r.travel_type,travel),statuses:portfolioGroup(rows,r=>r.settlement_status,state)
  }]:[]};
}
async function readPortfolio(db,user,filters){
  const args=[],visible=scopedPerDiemCte(user,filters,args,{approvedOnly:true});
  args.push(filters.settlementStatus??null);
  const {rows}=await db.query(`WITH ${visible}
    SELECT department_id,department_name,destination,travel_type,settlement_status,count(*)::int request_count,
      sum(total_minor)::text AS "approvedMinor",sum(advance_minor)::text AS "advanceMinor",
      COALESCE(sum(advance_minor) FILTER(WHERE settlement_status<>'settled'),0)::text AS "openAdvanceMinor",
      COALESCE(sum(advance_minor) FILTER(WHERE settlement_status='unreconciled'),0)::text AS "unreconciledAdvanceMinor",
      COALESCE(sum(greatest(balance_minor,0)) FILTER(WHERE settlement_status='pending'),0)::text AS "additionalDueMinor",
      COALESCE(sum(greatest(-balance_minor,0)) FILTER(WHERE settlement_status='pending'),0)::text AS "refundDueMinor",
      COALESCE(sum(actual_total_minor) FILTER(WHERE settlement_status='settled'),0)::text AS "settledEntitlementMinor"
    FROM visible WHERE ($${args.length}::text IS NULL OR settlement_status=$${args.length})
    GROUP BY department_id,department_name,destination,travel_type,settlement_status`,args);
  return buildPerDiemPortfolio(rows,filters,companyDate());
}
const flowKeys=['advanceMinor','additionalPaidMinor','refundReceivedMinor','settledEntitlementMinor'];
function activityTotals(rows){
  const values=Object.fromEntries(flowKeys.map(key=>[key,stringSum(rows,key)]));
  const paid=m(values.advanceMinor)+m(values.additionalPaidMinor);
  return {...values,cashPaidMinor:paid.toString(),netCashMinor:(paid-m(values.refundReceivedMinor)).toString(),
    cashEventCount:intSum(rows,'cash_event_count'),settledCount:intSum(rows,'settled_count')};
}
const selected=(rows,range)=>range?rows.filter(r=>r.month>=range.fromMonth&&r.month<=range.toMonth):[];
function activityGroup(rows,filters,compare,key,identity){
  return sortMoney(groups(rows,key).map(list=>({...identity(list[0]),...activityTotals(selected(list,filters)),
    comparison:compare?activityTotals(selected(list,compare)):null})).filter(r=>r.cashEventCount||r.settledCount||r.comparison?.cashEventCount||r.comparison?.settledCount),'settledEntitlementMinor');
}
export function buildPerDiemExpenditure(rows,filters,today){
  const {months,compare}=workforceRange(filters,today),currentRows=selected(rows,filters),previousRows=selected(rows,compare);
  const relevant=rows.filter(r=>(r.month>=filters.fromMonth&&r.month<=filters.toMonth)||(compare&&r.month>=compare.fromMonth&&r.month<=compare.toMonth));
  return {asOf:today,fromMonth:filters.fromMonth,toMonth:filters.toMonth,comparisonRange:compare,...dimensions(filters),
    datasets:relevant.length?[{...dataset,current:activityTotals(currentRows),comparison:compare?activityTotals(previousRows):null,comparisonRange:compare,
      trend:months.map(month=>({month,totals:activityTotals(currentRows.filter(r=>r.month===month))})),
      departments:activityGroup(relevant,filters,compare,depKey,department),
      destinations:activityGroup(relevant,filters,compare,r=>r.destination,destination),
      types:activityGroup(relevant,filters,compare,r=>r.travel_type,travel)}]:[]};
}
async function readExpenditure(db,user,filters){
  const today=companyDate(),range=workforceRange(filters,today),args=[];
  const visible=scopedPerDiemCte(user,filters,args,{approvedOnly:true}),events=perDiemActivityCte(args);
  args.push(range.earliest+'-01',range.end+'-01',today);
  const first=args.length-2,last=args.length-1,now=args.length;
  const {rows}=await db.query(`WITH ${visible},${events}
    SELECT to_char(event_date,'YYYY-MM') AS month,department_id,department_name,destination,travel_type,
      count(*) FILTER(WHERE event_kind<>'settled_entitlement')::int cash_event_count,
      count(*) FILTER(WHERE event_kind='settled_entitlement')::int settled_count,
      COALESCE(sum(event_minor) FILTER(WHERE event_kind='advance'),0)::text AS "advanceMinor",
      COALESCE(sum(event_minor) FILTER(WHERE event_kind='additional_payment'),0)::text AS "additionalPaidMinor",
      COALESCE(sum(event_minor) FILTER(WHERE event_kind='refund'),0)::text AS "refundReceivedMinor",
      COALESCE(sum(event_minor) FILTER(WHERE event_kind='settled_entitlement'),0)::text AS "settledEntitlementMinor"
    FROM events WHERE event_date>=$${first}::date AND event_date<$${last}::date AND event_date<=$${now}::date
    GROUP BY month,department_id,department_name,destination,travel_type`,args);
  return buildPerDiemExpenditure(rows,filters,today);
}
export async function readPerDiemAnalytics(user,def,filters){
  assertAccess(user,def);
  return withAnalyticsRead(db=>def.snapshot?readPortfolio(db,user,filters):readExpenditure(db,user,filters));
}
