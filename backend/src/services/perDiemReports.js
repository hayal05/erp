import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission} from './permissions.js';
import {scopeSql} from './accessScope.js';
import {withAnalyticsRead} from './analyticsRead.js';
import {pageSchema,pageOffset,pageResult,likePattern} from './sql.js';
import {companyDate} from './attendance.js';
import {config} from '../config.js';
import {attendanceWorkbook} from './attendanceWorkbook.js';
import {attendancePdf} from './attendancePdf.js';
import {formatMoneyMinor} from './reportExportOverview.js';
import {isTripDate,perDiemTravelTypes,perDiemStatuses,perDiemSettlementStatuses} from '../../../shared/perDiem.mjs';

export const perDiemRead='per_diem.read';
export const perDiemDimensionSchema={departmentId:v.int({min:1}),travelType:v.enum({values:perDiemTravelTypes}),destination:v.string({max:160})};
const eventKinds=['advance','additional_payment','refund','settled_entitlement'];
const requestCode="('PD-'||lpad(r.id::text,greatest(6,length(r.id::text)),'0'))";
const options=(values,labels={})=>values.map(value=>({value,label:labels[value]??value[0].toUpperCase()+value.slice(1).replaceAll('_',' ')}));
const settlementLabels={unreconciled:'Unreconciled',pending:'Awaiting confirmation',settled:'Settled',not_applicable:'Not applicable'};
const statusLabels={pending:'Pending approval'};
const eventLabels={advance:'Advance paid',additional_payment:'Additional payment',refund:'Refund received',settled_entitlement:'Confirmed entitlement (not cash)'};
export const perDiemTravelOptions=options(perDiemTravelTypes);
export const perDiemSettlementOptions=options(perDiemSettlementStatuses,settlementLabels);
export const perDiemEventOptions=options(eventKinds,eventLabels);
const label=(value,labels={})=>labels[value]??(value?value[0].toUpperCase()+value.slice(1).replaceAll('_',' '):'—');
const dateColumn=column=>`to_char(${column},'YYYY-MM-DD')`;
const amount=value=>value==null?null:Number(value)/100;
const integer=value=>Number(value??0);
const countFormat=new Intl.NumberFormat('en-US');
const totalsMetric=(label,value)=>({label:label+' (ETB)',value:formatMoneyMinor(BigInt(value??0))});
function assertRead(user){
  if(!hasPermission(user,perDiemRead))throw new HttpError(403,'Per diem report access is not allowed','forbidden');
}
function arg(args,value){args.push(value??null);return '$'+args.length;}
// All reports and BI use the saved destination and amounts, not today's rate
// catalog. Current department scope is applied before filtering or aggregation.
export function scopedPerDiemCte(user,filters,args,{approvedOnly=false,search=false}={}){
  assertRead(user);
  const dep=arg(args,filters.departmentId),type=arg(args,filters.travelType),destination=arg(args,filters.destination);
  const keyword=search?arg(args,likePattern(filters.search??'')):null;
  const scope=scopeSql(user,perDiemRead,'e',args);
  return `visible AS (
    SELECT r.id,r.employee_id,e.employee_code,u.full_name,e.department_id,d.name department_name,p.name position_name,e.job_title,
      ${requestCode} request_code,r.travel_type,r.destination,r.currency_code,r.status,r.departure_date,r.return_date,
      r.eligible_days,r.total_minor,r.daily_rate_minor,a.paid_on,COALESCE(a.amount_minor,0) advance_minor,
      s.status reconciliation_status,s.actual_return_date,s.actual_eligible_days,s.actual_total_minor,s.balance_minor,s.settlement_date,s.confirmed_at,
      CASE WHEN s.id IS NOT NULL THEN s.status WHEN r.status='approved' THEN 'unreconciled' ELSE 'not_applicable' END settlement_status
    FROM per_diem_requests r JOIN employees e ON e.id=r.employee_id JOIN users u ON u.id=e.user_id
    LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id
    LEFT JOIN per_diem_advances a ON a.request_id=r.id LEFT JOIN per_diem_reconciliations s ON s.request_id=r.id
    WHERE ${scope} AND (${dep}::bigint IS NULL OR e.department_id=${dep})
      AND (${type}::text IS NULL OR r.travel_type=${type}) AND (${destination}::text IS NULL OR r.destination=${destination})
      ${approvedOnly?"AND r.status='approved'":''}
      ${search?`AND (e.employee_code ILIKE ${keyword} ESCAPE '\\' OR u.full_name ILIKE ${keyword} ESCAPE '\\' OR ${requestCode} ILIKE ${keyword} ESCAPE '\\' OR r.destination ILIKE ${keyword} ESCAPE '\\')`:''}
  )`;
}
// Event grain: each confirmed cash movement once, plus a separately measured
// non-cash entitlement at the company-local confirmation date. A refund is
// positive money received; net cash outflow subtracts it. No-transfer closure
// produces only the entitlement event, including zero-amount closures.
export function perDiemActivityCte(args){
  const tz=arg(args,config.company.timezone);
  return `events AS (
    SELECT v.*, 'advance'::text event_kind,paid_on event_date,advance_minor event_minor
      FROM visible v WHERE paid_on IS NOT NULL
    UNION ALL
    SELECT v.*, CASE WHEN balance_minor>0 THEN 'additional_payment' ELSE 'refund' END,
      settlement_date,abs(balance_minor) FROM visible v
      WHERE reconciliation_status='settled' AND balance_minor<>0 AND settlement_date IS NOT NULL
    UNION ALL
    SELECT v.*, 'settled_entitlement',(confirmed_at AT TIME ZONE ${tz}::text)::date,actual_total_minor
      FROM visible v WHERE reconciliation_status='settled'
  )`;
}
export async function perDiemReportLookups(user){
  assertRead(user);
  return withAnalyticsRead(async db=>{
    const args=[],scope=scopeSql(user,perDiemRead,'e',args);
    const {rows}=await db.query(`SELECT DISTINCT e.department_id,d.name department_name,r.destination
      FROM per_diem_requests r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE ${scope}`,args);
    const departments=new Map(),destinations=new Set();
    for(const row of rows){
      if(row.department_id!=null)departments.set(Number(row.department_id),{id:Number(row.department_id),name:row.department_name});
      destinations.add(row.destination);
    }
    return {departments:[...departments.values()].sort((a,b)=>a.name.localeCompare(b.name)),
      destinations:[...destinations].sort((a,b)=>a.localeCompare(b)).map(name=>({id:name,name})),latestMonth:companyDate().slice(0,7)};
  });
}
function validateDates(filters,required){
  const {from,to}=filters;
  if((required||from||to)&&(!isTripDate(from)||!isTripDate(to)||from>to))
    throw new HttpError(400,'Choose a valid date range','validation',{fields:{to:'Both dates are required and must be in order'}});
}
const identity=r=>({employeeCode:r.employee_code,fullName:r.full_name,departmentName:r.department_name??'Unassigned',
  positionName:r.position_name||r.job_title||'—',requestCode:r.request_code,travelType:label(r.travel_type),destination:r.destination,currency:r.currency_code});
async function readRegister(user,filters){
  validateDates(filters,false);
  return withAnalyticsRead(async db=>{
    const args=[],visible=scopedPerDiemCte(user,filters,args,{search:true});
    const status=arg(args,filters.status),settle=arg(args,filters.settlementStatus),from=arg(args,filters.from),to=arg(args,filters.to);
    const cte=`WITH ${visible}, eligible AS (
      SELECT *,CASE WHEN status='approved' THEN total_minor ELSE 0 END approved_minor,
        CASE WHEN settlement_status='pending' THEN greatest(balance_minor,0) ELSE 0 END additional_due,
        CASE WHEN settlement_status='pending' THEN greatest(-balance_minor,0) ELSE 0 END refund_due,
        CASE WHEN settlement_status='settled' THEN actual_total_minor ELSE 0 END settled_minor
      FROM visible WHERE (${status}::text IS NULL OR status=${status}) AND (${settle}::text IS NULL OR settlement_status=${settle})
        AND (${from}::date IS NULL OR departure_date>=${from}) AND (${to}::date IS NULL OR departure_date<=${to})
    )`;
    const {rows:[totals]}=await db.query(`${cte} SELECT count(*)::int total,
      COALESCE(sum(approved_minor),0)::text approved,COALESCE(sum(advance_minor),0)::text advance,
      COALESCE(sum(additional_due),0)::text additional,COALESCE(sum(refund_due),0)::text refund,
      COALESCE(sum(settled_minor),0)::text settled FROM eligible`,args);
    const {rows}=await db.query(`${cte} SELECT *,${dateColumn('departure_date')} departure_on,${dateColumn('return_date')} return_on
      FROM eligible ORDER BY departure_date DESC,id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,filters.pageSize,pageOffset(filters)]);
    const items=rows.map(r=>({id:Number(r.id),...identity(r),departureDate:r.departure_on,returnDate:r.return_on,eligibleDays:integer(r.eligible_days),
      plannedAmount:amount(r.total_minor),approvedAmount:amount(r.approved_minor),advanceAmount:amount(r.advance_minor),actualAmount:amount(r.actual_total_minor),
      additionalDue:amount(r.additional_due),refundDue:amount(r.refund_due),settledEntitlement:amount(r.settled_minor),
      status:label(r.status,statusLabels),settlementStatus:label(r.settlement_status,settlementLabels)}));
    return {...pageResult(items,filters,totals.total),today:companyDate(),summaryMetrics:[
      {label:'Requests',value:countFormat.format(totals.total)},totalsMetric('Approved estimates',totals.approved),totalsMetric('Advances recorded',totals.advance),
      totalsMetric('Additional due',totals.additional),totalsMetric('Refund due',totals.refund),totalsMetric('Confirmed entitlement',totals.settled)]};
  });
}
async function readActivity(user,filters){
  validateDates(filters,true);
  return withAnalyticsRead(async db=>{
    const args=[],visible=scopedPerDiemCte(user,filters,args,{approvedOnly:true,search:true}),events=perDiemActivityCte(args);
    const start=arg(args,filters.from),end=arg(args,filters.to),today=arg(args,companyDate()),kind=arg(args,filters.eventKind);
    const cte=`WITH ${visible}, ${events}, eligible AS (
      SELECT * FROM events WHERE event_date BETWEEN ${start}::date AND ${end}::date AND event_date<=${today}::date
        AND (${kind}::text IS NULL OR event_kind=${kind})
    )`;
    const {rows:[totals]}=await db.query(`${cte} SELECT count(*)::int total,
      COALESCE(sum(event_minor) FILTER(WHERE event_kind='advance'),0)::text advance,
      COALESCE(sum(event_minor) FILTER(WHERE event_kind='additional_payment'),0)::text additional,
      COALESCE(sum(event_minor) FILTER(WHERE event_kind='refund'),0)::text refund,
      COALESCE(sum(event_minor) FILTER(WHERE event_kind='settled_entitlement'),0)::text entitlement
      FROM eligible`,args);
    const {rows}=await db.query(`${cte} SELECT *,${dateColumn('event_date')} event_on FROM eligible
      ORDER BY event_date DESC,id DESC,event_kind LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,filters.pageSize,pageOffset(filters)]);
    const items=rows.map(r=>{
      const value=amount(r.event_minor),outflow=['advance','additional_payment'].includes(r.event_kind)?value:0,refund=r.event_kind==='refund'?value:0;
      return {id:r.id+':'+r.event_kind,...identity(r),eventDate:r.event_on,eventKind:label(r.event_kind,eventLabels),cashOut:outflow,refundReceived:refund,
        netCash:outflow-refund,
        settledEntitlement:r.event_kind==='settled_entitlement'?value:0};
    });
    const outflow=BigInt(totals.advance)+BigInt(totals.additional),net=outflow-BigInt(totals.refund);
    return {...pageResult(items,filters,totals.total),summaryMetrics:[{label:'Activity records',value:countFormat.format(totals.total)},
      totalsMetric('Cash paid',outflow),totalsMetric('Refunds received',totals.refund),totalsMetric('Net cash outflow',net),totalsMetric('Confirmed entitlement',totals.entitlement)]};
  });
}
const dimensionFilters=[
  {key:'departmentId',label:'Department',type:'select',lookup:'departments',placeholder:'All departments'},
  {key:'travelType',label:'Travel type',type:'select',options:perDiemTravelOptions,placeholder:'All travel types'},
  {key:'destination',label:'Destination',type:'select',lookup:'destinations',placeholder:'All destinations'},
  {key:'search',label:'Employee, request ID or destination',type:'search',placeholder:'Search name or ID'}
];
const dates=required=>[{key:'from',label:'From date',type:'date',required,...(!required?{default:''}:{})},
  {key:'to',label:'To date',type:'date',required,...(!required?{default:''}:{})}];
const commonColumns=[
  {key:'employeeCode',header:'Employee ID',width:15,pdfFit:true},{key:'fullName',header:'Employee',width:24},{key:'departmentName',header:'Department',width:18},
  {key:'requestCode',header:'Request ID',width:16,pdfFit:true},{key:'travelType',header:'Travel type',width:17,pdfFit:true},{key:'destination',header:'Destination',width:19},{key:'currency',header:'Currency',width:16,pdfFit:true}];
const mc=(key,header)=>({key,header,width:18,type:'money',pdfFit:true});
const baseDefinition={group:'Per diem',permission:perDiemRead,lookupPath:'/reports/per-diem-lookups',exports:{xlsx:attendanceWorkbook,pdf:data=>attendancePdf({...data,paperSize:'A3'})}};
export const perDiemReports=[
  ['per-diem-register',{...baseDefinition,title:'Per diem travel & settlement register',
    description:'Current request outcomes and settlement balances. Optional date range uses planned departure; current employee department and saved destination are used. Approved estimates are not actual expenses. Pending additional/refund amounts include only prepared, unconfirmed reconciliations; confirmed entitlement is separate from advances.',
    filters:[...dates(false),...dimensionFilters,{key:'status',label:'Request status',type:'select',options:options(perDiemStatuses,statusLabels),placeholder:'All request statuses'},
      {key:'settlementStatus',label:'Settlement status',type:'select',options:perDiemSettlementOptions,placeholder:'All settlement states'}],
    schema:{...pageSchema,...perDiemDimensionSchema,search:v.string({max:160}),from:v.date(),to:v.date(),status:v.enum({values:perDiemStatuses}),settlementStatus:v.enum({values:perDiemSettlementStatuses})},
    // Wide register prints on landscape A3; individual actual dates and payment details live in Per Diem Management.
    columns:[...commonColumns,{key:'departureDate',header:'Planned departure',width:16,pdfFit:true},
      mc('plannedAmount','Planned estimate'),mc('approvedAmount','Approved estimate'),mc('advanceAmount','Advance'),mc('actualAmount','Actual entitlement'),
      mc('additionalDue','Additional due'),mc('refundDue','Refund due'),mc('settledEntitlement','Confirmed entitlement'),
      {key:'status',header:'Request status',width:16},{key:'settlementStatus',header:'Settlement status',width:18}],
    preview:readRegister}],
  ['per-diem-activity',{...baseDefinition,title:'Per diem cash movements & confirmed entitlement',
    description:'Date range uses actual advance/payment/refund dates for cash, and company-local final confirmation date for entitlement. A confirmed entitlement is a separate non-cash record, never another payment. Refunds are positive receipts and reduce net cash outflow. Current employee department and saved destination are used.',
    filters:[...dates(true),...dimensionFilters,{key:'eventKind',label:'Activity',type:'select',options:perDiemEventOptions,placeholder:'All activity'}],
    schema:{...pageSchema,...perDiemDimensionSchema,search:v.string({max:160}),from:v.date({required:true}),to:v.date({required:true}),eventKind:v.enum({values:eventKinds})},
    columns:[...commonColumns,{key:'eventDate',header:'Activity date',width:16,pdfFit:true},{key:'eventKind',header:'Activity',width:25},
      mc('cashOut','Cash paid'),mc('refundReceived','Refund received'),mc('netCash','Net cash outflow'),mc('settledEntitlement','Confirmed entitlement')],
    preview:readActivity}],
];
