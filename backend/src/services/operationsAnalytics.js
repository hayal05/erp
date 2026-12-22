import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission} from './permissions.js';
import {scopeSql} from './accessScope.js';
import {withAnalyticsRead} from './analyticsRead.js';
import {companyDate} from './attendance.js';
import {workforcePeriodSchema,workforceRange} from './workforceAnalytics.js';
import {leaveDefaultJoin,leaveYearAvailable} from './leaveTypes.js';

export const operationsDefinitions=[
  {id:'attendance-intelligence',group:'Attendance',title:'Attendance & punctuality',permission:'attendance.read',states:['present','late','absent','on_leave','incomplete']},
  {id:'leave-intelligence',group:'Leave',title:'Leave activity & utilization',permission:'leave.read',states:['approved','pending','rejected','cancelled']},
  {id:'leave-balance-intelligence',group:'Leave',title:'Annual leave balances',permission:'leave.read',annual:true},
  {id:'appraisal-intelligence',group:'Performance Appraisal',title:'Performance appraisal',permission:'appraisals.read',states:['not_started','draft','returned','submitted','approved'],cycle:true},
  {id:'training-intelligence',group:'Training & HCD',title:'Training & HCD outcomes',permission:'training.admin_read',states:['nominated','in_progress','completed','not_completed','cancelled']},
];
export const operationsCatalog=user=>operationsDefinitions.filter(def=>hasPermission(user,def.permission))
  .map(({id,group,title})=>({id,group,title}));
export const operationsSchema=def=>def.annual?{departmentId:v.int({min:1}),year:v.int({required:true,min:2000,max:2100})}
  :{...workforcePeriodSchema,...(def.cycle?{cycleId:v.int({min:1})}:{})};
function access(user,def){
  if(!operationsDefinitions.includes(def)||!hasPermission(user,def.permission))throw new HttpError(403,'This activity is not allowed','forbidden');
}
const transaction=withAnalyticsRead;
export async function operationsLookups(user,def){
  access(user,def);
  return transaction(async db=>{
    const args=[],scope=scopeSql(user,def.permission,'e',args);
    const {rows}=await db.query(`SELECT DISTINCT e.department_id AS id,d.name FROM employees e
      JOIN departments d ON d.id=e.department_id WHERE ${scope} ORDER BY d.name,e.department_id`,args);
    const result={latestMonth:companyDate().slice(0,7),departments:rows.map(r=>({id:Number(r.id),name:r.name}))};
    if(def.cycle){
      const {rows:cycles}=await db.query(`SELECT DISTINCT c.id,c.name FROM appraisal_cycles c
        JOIN appraisal_assignments a ON a.cycle_id=c.id JOIN employees e ON e.id=a.employee_id
        WHERE c.opened_at IS NOT NULL AND ${scope} ORDER BY c.name,c.id`,args);
      result.cycles=cycles.map(r=>({id:Number(r.id),name:r.name}));
    }
    return result;
  });
}
const blank=keys=>Object.fromEntries(keys.map(k=>[k,0]));
const integer=value=>{
  const n=Number(value??0);
  if(!Number.isSafeInteger(n))throw new HttpError(500,'Analytics count exceeds the supported range','amount_range');
  return n;
};
const add=(a,b)=>integer(a+integer(b));
const rate=(numerator,denominator)=>denominator>0?Math.round(numerator/denominator*10000)/100:null;
const depKey=row=>row.department_id==null?'unassigned':String(row.department_id);
const depIdentity=row=>({id:depKey(row),departmentId:row.department_id==null?null:Number(row.department_id),departmentName:row.department_name??'Unassigned'});
function grouped(rows,key){
  const groups=new Map();
  for(const row of rows){const k=key(row);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(row);}
  return groups;
}
function inRange(rows,range){
  return range?rows.filter(r=>r.month>=range.fromMonth&&r.month<=range.toMonth):[];
}
export function operationsTotals(rows,def){
  const t=blank(def.states);
  let measure=0,scoreSum=0,scoreCount=0,approvedDays=0,pendingDays=0;
  for(const row of rows){
    t[row.kind]=add(t[row.kind],row.n);
    if(def.id==='leave-intelligence'){
      if(row.kind==='approved')approvedDays=add(approvedDays,row.days);
      if(row.kind==='pending')pendingDays=add(pendingDays,row.days);
    }
    if(def.id==='attendance-intelligence'&&row.kind==='late')measure=add(measure,row.minutes);
    if(def.id==='appraisal-intelligence'&&row.kind==='approved'){
      scoreSum=add(scoreSum,row.score_sum_bp);scoreCount=add(scoreCount,row.score_count);
    }
    if(def.id==='training-intelligence'&&row.kind==='completed')measure=add(measure,row.days);
  }
  t.total=Object.values(t).reduce(add,0);
  if(def.id==='attendance-intelligence'){
    t.worked=t.present+t.late;t.lateMinutes=measure;t.punctuality=rate(t.present,t.worked);
    t.absenceShare=rate(t.absent,t.total-t.on_leave);
    t.averageLateMinutes=t.late?Math.round(measure/t.late*100)/100:null;
  }else if(def.id==='leave-intelligence'){
    t.approvedDays=approvedDays;t.pendingDays=pendingDays;t.requestedDays=add(approvedDays,pendingDays);
  }else if(def.id==='appraisal-intelligence'){
    t.scored=scoreCount;t.averageScore=scoreCount?Math.round(scoreSum/scoreCount)/100:null;
    t.approvalRate=rate(t.approved,t.total);
  }else{
    t.completedDays=measure;
    t.completionRate=rate(t.completed,t.total-t.cancelled);
  }
  return t;
}
function groupedTotals(selected,previous,def,key,identity,compare){
  const current=grouped(selected,key),prior=grouped(previous,key);
  const keys=new Set([...current.keys(),...prior.keys()]);
  return [...keys].map(k=>{
    const now=current.get(k)??[],before=prior.get(k)??[];
    return {...identity((now.length?now:before)[0]),...operationsTotals(now,def),comparison:compare?operationsTotals(before,def):null};
  }).sort((a,b)=>b.total-a.total||String(a.id).localeCompare(String(b.id)));
}
export function buildOperations(rows,callRows,filters,def,today){
  const {months,compare}=workforceRange(filters,today,{allowFuture:def.id!=='attendance-intelligence'});
  const selected=inRange(rows,filters),previous=inRange(rows,compare);
  const current=operationsTotals(selected,def),comparison=compare?operationsTotals(previous,def):null;
  const result={asOf:today,fromMonth:filters.fromMonth,toMonth:filters.toMonth,departmentId:filters.departmentId??null,
    cycleId:filters.cycleId??null,comparisonRange:compare,current,comparison,
    trend:months.map(month=>({month,totals:operationsTotals(selected.filter(r=>r.month===month),def)})),
    departments:groupedTotals(selected,previous,def,depKey,depIdentity,compare)};
  if(def.id==='leave-intelligence'){
    // Saved names remain distinct after a rename, avoiding rewriting historical request labels.
    result.types=groupedTotals(selected,previous,def,r=>JSON.stringify([r.type_id,r.type_name]),
      r=>({id:JSON.stringify([r.type_id,r.type_name]),label:r.type_name}),compare);
  }
  if(def.id==='appraisal-intelligence'){
    result.cycles=groupedTotals(selected,previous,def,r=>String(r.cycle_id),r=>({id:String(r.cycle_id),cycleId:Number(r.cycle_id),label:r.cycle_name}),compare);
    result.ratings=[...grouped(selected.filter(r=>r.kind==='approved'),r=>r.rating??'Not recorded')].map(([label,items])=>({id:label,label,value:items.reduce((n,r)=>add(n,r.n),0)})).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
  }
  if(def.id==='training-intelligence'){
    result.types=groupedTotals(selected,previous,def,r=>r.training_type??'unrecorded',r=>({id:r.training_type??'unrecorded',label:r.training_type??'unrecorded'}),compare);
    const calls=range=>new Set(inRange(callRows,range).map(r=>String(r.call_id))).size;
    current.publishedCalls=calls(filters);
    if(comparison)comparison.publishedCalls=calls(compare);
  }
  return result;
}

async function readPeriod(db,user,def,filters){
  const today=companyDate();
  const range=workforceRange(filters,today,{allowFuture:def.id!=='attendance-intelligence'});
  const args=[range.earliest+'-01',range.end+'-01',filters.departmentId??null];
  if(def.id==='attendance-intelligence')args.push(today);
  if(def.cycle)args.push(filters.cycleId??null);
  const scope=scopeSql(user,def.permission,'e',args);
  const attendance=def.id==='attendance-intelligence';
  const scoped=`SELECT e.id,e.department_id${attendance?'':',d.name AS department_name'} FROM employees e ${attendance?'':'LEFT JOIN departments d ON d.id=e.department_id'}
    WHERE ($3::bigint IS NULL OR e.department_id=$3) AND ${scope}`;
  const dateWhere=col=>`${col}>=$1::date AND ${col}<$2::date`;
  const identity='s.department_id,s.department_name';
  const month=col=>`to_char(${col},'YYYY-MM')`;
  let sql;
  if(def.id==='attendance-intelligence'){
    // Read-only: never fill missing attendance or reinterpret missing days as absences.
    sql=`SELECT to_char(g.month_start,'YYYY-MM') AS month,g.department_id,d.name AS department_name,g.kind,g.n,g.minutes
      FROM (
        SELECT date_trunc('month',a.work_date::timestamp)::date AS month_start,s.department_id,a.status AS kind,
          count(*)::int AS n,sum(a.late_minutes)::text AS minutes
        FROM scoped s JOIN attendance_records a ON a.employee_id=s.id
        WHERE ${dateWhere('a.work_date')} AND a.work_date<=$4::date
        GROUP BY month_start,s.department_id,a.status
      ) g LEFT JOIN departments d ON d.id=g.department_id`;
  }else if(def.id==='leave-intelligence'){
    sql=`SELECT ${month('r.start_date')} AS month,${identity},r.status AS kind,t.id AS type_id,
      COALESCE(r.leave_type_name,t.name) AS type_name,count(*)::int AS n,sum(r.days)::text AS days
      FROM scoped s JOIN leave_requests r ON r.employee_id=s.id JOIN leave_types t ON t.id=r.leave_type_id
      WHERE ${dateWhere('r.start_date')} GROUP BY month,${identity},r.status,t.id,COALESCE(r.leave_type_name,t.name)`;
  }else if(def.cycle){
    sql=`SELECT month,department_id,department_name,cycle_id,cycle_name,kind,rating,count(*)::int AS n,
      sum(round(score*100))::text AS score_sum_bp,count(score)::int AS score_count FROM (
      SELECT ${month('c.starts_on')} AS month,${identity},c.id AS cycle_id,c.name AS cycle_name,
        CASE WHEN r.approved_at IS NOT NULL THEN 'approved' WHEN r.submitted_at IS NOT NULL THEN 'submitted'
          WHEN r.returned_at IS NOT NULL THEN 'returned' WHEN r.version IS NOT NULL THEN 'draft' ELSE 'not_started' END AS kind,
        CASE WHEN r.approved_at IS NOT NULL THEN r.result->'rating'->>'label' END AS rating,
        CASE WHEN r.approved_at IS NOT NULL THEN (r.result->'rating'->>'score')::numeric END AS score
      FROM scoped s JOIN appraisal_assignments a ON a.employee_id=s.id JOIN appraisal_cycles c ON c.id=a.cycle_id
      LEFT JOIN appraisal_reviews r ON r.cycle_id=a.cycle_id AND r.employee_id=a.employee_id
      WHERE c.opened_at IS NOT NULL AND ${dateWhere('c.starts_on')} AND ($4::bigint IS NULL OR c.id=$4)
      ) visible GROUP BY month,department_id,department_name,cycle_id,cycle_name,kind,rating`;
  }else{
    sql=`SELECT ${month('r.start_on')} AS month,${identity},r.status AS kind,c.training_type,count(*)::int AS n,
      sum(r.end_on-r.start_on+1)::text AS days
      FROM scoped s JOIN training_records r ON r.employee_id=s.id LEFT JOIN training_calls c ON c.id=r.call_id
      WHERE ${dateWhere('r.start_on')} GROUP BY month,${identity},r.status,c.training_type`;
  }
  const {rows}=await db.query(`WITH scoped AS (${scoped}) ${sql}`,args);
  let calls=[];
  if(def.id==='training-intelligence'){
    // Unique published training calls with visible targeted recipients, scoped
    // before counting and separately dated by the call's own start date.
    ({rows:calls}=await db.query(`WITH scoped AS (${scoped})
      SELECT DISTINCT ${month('c.start_on')} AS month,c.id AS call_id
      FROM scoped s JOIN training_call_recipients tr ON tr.employee_id=s.id JOIN training_calls c ON c.id=tr.call_id
      WHERE c.published_at IS NOT NULL AND c.status IN ('open','closed') AND ${dateWhere('c.start_on')}`,args));
  }
  return buildOperations(rows,calls,filters,def,today);
}

const balanceKeys=['entitled','adjusted','total','used','pending','remaining'];
function balanceTotals(rows){
  const result=blank(balanceKeys);
  for(const r of rows)for(const k of balanceKeys)result[k]=add(result[k],r[k]);
  return {...result,utilization:rate(result.used,result.total)};
}
async function readAnnualBalance(db,user,def,filters){
  const args=[filters.year,filters.departmentId??null],scope=scopeSql(user,def.permission,'e',args);
  // Follow existing annual leave balance semantics (including inactive people,
  // historical effective defaults and custom adjustments). Unlimited types
  // do not contribute to entitlement or utilization denominators.
  const {rows}=await db.query(`WITH scoped AS (
      SELECT e.id,e.department_id,d.name AS department_name FROM employees e LEFT JOIN departments d ON d.id=e.department_id
      WHERE ($2::bigint IS NULL OR e.department_id=$2) AND ${scope}
    ), usage AS (
      SELECT r.employee_id,r.leave_type_id,COALESCE(sum(r.days) FILTER(WHERE r.status='approved'),0) AS used,
        COALESCE(sum(r.days) FILTER(WHERE r.status='pending'),0) AS pending
      FROM leave_requests r JOIN scoped s ON s.id=r.employee_id
      WHERE r.start_date>=make_date($1::int,1,1) AND r.start_date<make_date($1::int+1,1,1)
      GROUP BY r.employee_id,r.leave_type_id
    ), balances AS (
      SELECT s.department_id,s.department_name,t.id AS type_id,t.name AS type_name,
        COALESCE(b.entitled_days,defaults.default_days,t.default_days)::numeric AS entitled,
        COALESCE(b.adjusted_days,0)::numeric AS adjusted,COALESCE(u.used,0) AS used,COALESCE(u.pending,0) AS pending
      FROM scoped s CROSS JOIN leave_types t ${leaveDefaultJoin('$1::int')}
      LEFT JOIN leave_balances b ON b.employee_id=s.id AND b.leave_type_id=t.id AND b.year=$1
      LEFT JOIN usage u ON u.employee_id=s.id AND u.leave_type_id=t.id
      WHERE t.has_balance AND (${leaveYearAvailable} OR b.id IS NOT NULL OR u.employee_id IS NOT NULL)
    )
    SELECT department_id,department_name,type_id,type_name,sum(entitled)::text entitled,sum(adjusted)::text adjusted,
      sum(entitled+adjusted)::text total,sum(used)::text used,sum(pending)::text pending,
      sum(entitled+adjusted-used-pending)::text remaining
    FROM balances GROUP BY department_id,department_name,type_id,type_name`,args);
  const aggregate=(key,identity)=>[...grouped(rows,key)].map(([,list])=>({...identity(list[0]),...balanceTotals(list)})).sort((a,b)=>b.used-a.used||String(a.id).localeCompare(String(b.id)));
  return {asOf:companyDate(),year:filters.year,departmentId:filters.departmentId??null,current:balanceTotals(rows),
    departments:aggregate(depKey,depIdentity),types:aggregate(r=>String(r.type_id),r=>({id:String(r.type_id),label:r.type_name}))};
}
export async function readOperations(user,def,filters){
  access(user,def);
  return transaction(db=>def.annual?readAnnualBalance(db,user,def,filters):readPeriod(db,user,def,filters));
}
