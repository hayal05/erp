import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission} from './permissions.js';
import {requestDepartmentScope,requestVisibilitySql,requestStatuses,requestPriorities} from './departmentRequests.js';
import {withAnalyticsRead} from './analyticsRead.js';
import {workforcePeriodSchema,workforceRange} from './workforceAnalytics.js';
import {pageSchema,pageOffset,pageResult,likePattern} from './sql.js';
import {companyDate} from './attendance.js';
import {config} from '../config.js';
import {attendanceWorkbook} from './attendanceWorkbook.js';
import {attendancePdf} from './attendancePdf.js';

export const requestReportPermission='requests.inbox.read';
export const requestReportIds=['requests-register','requests-intelligence'];
const assertRead=user=>{if(!hasPermission(user,requestReportPermission))throw new HttpError(403,'Requests reporting access is not allowed','forbidden');};
const label=value=>value?value.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase()):'—';
const options=values=>values.map(value=>({value,label:label(value)}));
export const requestPriorityOptions=options(requestPriorities);
export const requestStatusOptions=options(requestStatuses);
const dimensions={departmentId:v.int({min:1}),priority:v.enum({values:requestPriorities}),status:v.enum({values:requestStatuses})};
const codeSql="'REQ-'||lpad(r.id::text,greatest(6,length(r.id::text)),'0')";
const open="('pending','accepted','in_progress')";
const arg=(args,value)=>{args.push(value??null);return '$'+args.length;};
const number=value=>Number(value??0);
const rounded=value=>Math.round(value*100)/100;
const hours=seconds=>seconds==null?null:rounded(Number(seconds)/3600);
const countFmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const pct=(n,d)=>d?rounded(n*100/d):null;
const metrics=[
  ['total','Requests'],['open','Open requests'],['overdue','Overdue open requests'],['completed','Completed'],
  ['completionRate','Completion share (%)'],['averageResponseHours','Average first decision (hours)'],['averageCompletionHours','Average completion (hours)']
];
export async function requestReportLookups(user){
  assertRead(user);
  return withAnalyticsRead(async db=>{
    const scope=requestDepartmentScope(user,requestReportPermission);
    const {rows}=await db.query(`SELECT id,code,name FROM departments WHERE ${scope===null?'TRUE':'id=ANY($1::bigint[])'} ORDER BY name,id`,scope===null?[]:[scope]);
    return {departments:rows.map(r=>({id:Number(r.id),name:r.code+' · '+r.name})),latestMonth:companyDate().slice(0,7)};
  });
}
// Apply receiving-department visibility before time and dimension filters.
// Both register and BI use the same saved event timestamps and request grain.
// No subject, description, comments, attachment metadata or blob data selected.
export function scopedRequestReportCte(user,filters,args,{from,to,today=companyDate(),search=false,inclusiveTo=false}={}){
  assertRead(user);
  const scope=requestVisibilitySql(user,args,'r','inbox');
  const dep=arg(args,filters.departmentId),priority=arg(args,filters.priority),status=arg(args,filters.status);
  const tz=arg(args,config.company.timezone),start=arg(args,from),end=arg(args,to),asOf=arg(args,today);
  let searchCondition='';
  if(search){
    const q=arg(args,likePattern(filters.search??''));
    searchCondition=`AND (${codeSql} ILIKE ${q} ESCAPE '\\' OR r.requester_name ILIKE ${q} ESCAPE '\\' OR COALESCE(r.requester_employee_code,'') ILIKE ${q} ESCAPE '\\')`;
  }
  return `visible AS (
    SELECT r.id,${codeSql} request_code,r.requester_name,r.requester_employee_code,r.requester_department_name,r.requester_department_code,
      r.department_id,r.department_name,r.department_code,d.code||' · '||d.name current_department,
      r.request_type_name,r.priority,r.status,r.required_by::text required_by,
      to_char(r.created_at AT TIME ZONE ${tz}::text,'YYYY-MM-DD') submitted_on,
      to_char(r.created_at AT TIME ZONE ${tz}::text,'YYYY-MM') AS "month",
      r.created_at,
      (r.status IN ${open}) is_open,
      (r.status IN ${open} AND r.required_by IS NOT NULL AND r.required_by<${asOf}::date) overdue,
      EXTRACT(EPOCH FROM (events.first_decision-r.created_at)) decision_seconds,
      EXTRACT(EPOCH FROM (events.completed_at-r.created_at)) completion_seconds
    FROM department_requests r JOIN departments d ON d.id=r.department_id
    LEFT JOIN LATERAL (
      SELECT min(occurred_at) FILTER(WHERE to_status IN ('accepted','rejected')) first_decision,
             min(occurred_at) FILTER(WHERE to_status='completed') completed_at
      FROM department_request_events WHERE request_id=r.id
    ) events ON TRUE
    WHERE ${scope} AND (${dep}::bigint IS NULL OR r.department_id=${dep})
      AND (${priority}::text IS NULL OR r.priority=${priority}) AND (${status}::text IS NULL OR r.status=${status})
      AND (${start}::date IS NULL OR r.created_at>=(${start}::date::timestamp AT TIME ZONE ${tz}::text))
      AND (${end}::date IS NULL OR r.created_at<((${end}::date${inclusiveTo?'+1':''})::timestamp AT TIME ZONE ${tz}::text))
      AND r.created_at<((${asOf}::date+1)::timestamp AT TIME ZONE ${tz}::text)
      ${searchCondition}
      ${filters.overdueOnly?"AND r.status IN "+open+" AND r.required_by<"+asOf+"::date":''}
  )`;
}
const groupStats=`count(*)::int total,count(*) FILTER(WHERE overdue)::int overdue,count(*) FILTER(WHERE is_open)::int open,
  count(decision_seconds)::int decisions,COALESCE(sum(decision_seconds),0)::double precision decision_seconds,
  count(completion_seconds)::int completions,COALESCE(sum(completion_seconds),0)::double precision completion_seconds`;
function totals(rows){
  const out=Object.fromEntries([...requestStatuses,'total','open','overdue','decisions','completions'].map(k=>[k,0]));
  let decisionSeconds=0,completionSeconds=0;
  for(const r of rows){
    const n=number(r.total);out.total+=n;out[r.status]+=n;out.open+=number(r.open);out.overdue+=number(r.overdue);
    out.decisions+=number(r.decisions);out.completions+=number(r.completions);
    decisionSeconds+=number(r.decision_seconds);completionSeconds+=number(r.completion_seconds);
  }
  return {...out,completionRate:pct(out.completed,out.total),
    averageResponseHours:out.decisions?hours(decisionSeconds/out.decisions):null,
    averageCompletionHours:out.completions?hours(completionSeconds/out.completions):null};
}
const inRange=(r,range)=>range&&r.month>=range.fromMonth&&r.month<=range.toMonth;
function groupRows(rows,key,identity,filters,compare){
  const groups=new Map();
  for(const r of rows){const k=key(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
  return [...groups.values()].map(list=>({...identity(list[0]),...totals(list.filter(r=>inRange(r,filters))),comparison:compare?totals(list.filter(r=>inRange(r,compare))):null}))
    .sort((a,b)=>b.total-a.total||String(a.id).localeCompare(String(b.id)));
}
export function buildRequestAnalytics(rows,filters,today){
  const {months,compare}=workforceRange(filters,today),current=rows.filter(r=>inRange(r,filters)),previous=rows.filter(r=>inRange(r,compare));
  const relevant=rows.filter(r=>inRange(r,filters)||inRange(r,compare));
  return {asOf:today,fromMonth:filters.fromMonth,toMonth:filters.toMonth,comparisonRange:compare,
    departmentId:filters.departmentId??null,priority:filters.priority??null,status:filters.status??null,current:totals(current),comparison:compare?totals(previous):null,
    trend:months.map(month=>({month,totals:totals(current.filter(r=>r.month===month))})),
    departments:groupRows(relevant,r=>String(r.department_id),r=>({id:String(r.department_id),departmentId:Number(r.department_id),departmentName:r.current_department}),filters,compare),
    types:groupRows(relevant,r=>JSON.stringify([r.department_id,r.request_type_name]),r=>({id:JSON.stringify([r.department_id,r.request_type_name]),label:r.current_department+' · '+r.request_type_name,departmentName:r.current_department,requestTypeName:r.request_type_name}),filters,compare),
    priorities:groupRows(relevant,r=>r.priority,r=>({id:r.priority,label:label(r.priority)}),filters,compare)
  };
}
export const requestAnalyticsDefinition={id:'requests-intelligence',group:'Requests',title:'Department request performance'};
export const requestAnalyticsCatalog=user=>hasPermission(user,requestReportPermission)?[requestAnalyticsDefinition]:[];
export const requestAnalyticsSchema={...workforcePeriodSchema,...dimensions};
export async function readRequestAnalytics(user,filters){
  assertRead(user);
  const today=companyDate(),range=workforceRange(filters,today);
  return withAnalyticsRead(async db=>{
    const args=[],visible=scopedRequestReportCte(user,filters,args,{from:range.earliest+'-01',to:range.end+'-01',today});
    const {rows}=await db.query(`WITH ${visible} SELECT "month",department_id,current_department,request_type_name,priority,status,${groupStats}
      FROM visible GROUP BY "month",department_id,current_department,request_type_name,priority,status`,args);
    return buildRequestAnalytics(rows,filters,today);
  });
}
function registerRange(filters){
  if([filters.from,filters.to].some(v=>v?.startsWith('0000-'))||filters.from&&filters.to&&filters.from>filters.to)throw new HttpError(400,'Choose a valid submitted date range','validation');
  // The SQL predicate uses the next local midnight for the inclusive end date.
  return {from:filters.from,to:filters.to,inclusiveTo:true};
}
async function readRegister(user,filters){
  const range=registerRange(filters),today=companyDate();
  return withAnalyticsRead(async db=>{
    const args=[],visible=scopedRequestReportCte(user,filters,args,{...range,today,search:true});
    const {rows:summary}=await db.query(`WITH ${visible} SELECT status,${groupStats} FROM visible GROUP BY status`,args);
    const result=totals(summary);
    const {rows}=await db.query(`WITH ${visible} SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,filters.pageSize,pageOffset(filters)]);
    const items=rows.map(r=>({id:Number(r.id),requestCode:r.request_code,employeeCode:r.requester_employee_code,fullName:r.requester_name,
      sourceDepartment:r.requester_department_code?r.requester_department_code+' · '+r.requester_department_name:r.requester_department_name,
      receivingDepartment:r.department_code+' · '+r.department_name,requestType:r.request_type_name,priority:label(r.priority),
      submittedOn:r.submitted_on,requiredBy:r.required_by,status:label(r.status),dueState:r.overdue?'Overdue':!r.is_open?'Closed':r.required_by?'Open – not overdue':'No due date',
      decisionHours:hours(r.decision_seconds),completionHours:hours(r.completion_seconds)}));
    return {...pageResult(items,filters,result.total),today,summaryMetrics:metrics.map(([key,label])=>({label,value:result[key]==null?'—':countFmt.format(result[key])}))};
  });
}
const col=(key,header,width)=>({key,header,width,...(['requestCode','employeeCode','submittedOn','requiredBy'].includes(key)?{pdfFit:true}:{})});
export const departmentRequestReports=[['requests-register',{
  title:'Department requests register',group:'Requests',permission:requestReportPermission,lookupPath:'/reports/requests-lookups',
  description:'Submitted date filters use company-local dates. Outcomes and overdue open requests are current, not historical snapshots. Overdue means an open request with required-by date before today. Time to first decision is elapsed calendar hours until acceptance/rejection; completion time is elapsed calendar hours until completion. No subject, free text or document content is exported.',
  filters:[
    {key:'from',label:'Submitted from',type:'date',default:''},{key:'to',label:'Submitted to',type:'date',default:''},
    {key:'departmentId',label:'Receiving department',type:'select',lookup:'departments',placeholder:'All receiving departments'},
    {key:'priority',label:'Priority',type:'select',options:requestPriorityOptions,placeholder:'All priorities'},
    {key:'status',label:'Status',type:'select',options:requestStatusOptions,placeholder:'All statuses'},
    {key:'overdueOnly',label:'Overdue',type:'select',options:[{value:'true',label:'Overdue only'}],placeholder:'All due states'},
    {key:'search',label:'Request ID or employee',type:'search',placeholder:'Search ID or name'}
  ],
  schema:{...pageSchema,...dimensions,from:v.date(),to:v.date(),search:v.string({max:200}),overdueOnly:v.boolean({default:false})},
  columns:[col('requestCode','Request ID',16),col('employeeCode','Employee ID',15),col('fullName','Requester',24),col('sourceDepartment','Requester department',22),
    col('receivingDepartment','Receiving department',22),col('requestType','Request type',20),col('priority','Priority',14),col('submittedOn','Submitted',15),col('requiredBy','Required by',15),
    col('status','Status',15),col('dueState','Due state',20),col('decisionHours','First decision (hrs)',17),col('completionHours','Completion (hrs)',17)],
  exports:{xlsx:attendanceWorkbook,pdf:data=>attendancePdf({...data,paperSize:'A3'})},preview:readRegister
}]];
