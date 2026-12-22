import { v } from '../middleware/validate.js';
import { HttpError } from '../middleware/error.js';
import { hasPermission } from './permissions.js';
import { scopeSql } from './accessScope.js';
import { withTransaction } from '../db/pool.js';
import { companyDate } from './attendance.js';
import { config } from '../config.js';
import { analyticsMonths, shiftMonth, monthSpan, MONTH_PATTERN } from '../../../shared/analyticsPeriods.mjs';

// Each analysis is independently gated. For multi-activity analyses the
// employee scope is the intersection, not a union of unrelated grants.
export const workforceAnalyticsDefinitions = [
  {id:'workforce-overview',group:'Workforce',title:'Workforce overview',permissions:['employees.read'],snapshot:true},
  {id:'workforce-turnover',group:'Workforce',title:'Hiring & recorded departures',permissions:['employees.read','employees.status.manage','audit.hr']},
  {id:'workforce-progress',group:'Workforce',title:'Career progression',permissions:['employees.read','employees.progress.read']},
  {id:'workforce-recruitment',group:'Workforce',title:'Internal recruitment',permissions:['vacancies.read','vacancies.review']},
];
export const workforceAnalyticsCatalog = user => workforceAnalyticsDefinitions
  .filter(def => def.permissions.every(permission => hasPermission(user,permission)))
  .map(({id,group,title})=>({id,group,title}));

const monthRule = () => v.string({required:true,pattern:MONTH_PATTERN,patternMessage:'Use YYYY-MM'});
export const workforceSnapshotSchema = {departmentId:v.int({min:1})};
export const workforcePeriodSchema = {...workforceSnapshotSchema,fromMonth:monthRule(),toMonth:monthRule(),
  comparison:v.enum({values:['previous_period','previous_year','none'],default:'previous_period'})};

function checkAccess(user,def){
  if(!workforceAnalyticsDefinitions.includes(def)||!def.permissions.every(p=>hasPermission(user,p)))
    throw new HttpError(403,'This activity is not allowed','forbidden');
}
function scopedWhere(user,def,args){
  // vacancies.read is a feed access gate; application visibility is controlled by
  // vacancies.review, exactly as in the existing recruitment reports.
  const permissions=def.id==='workforce-recruitment'?['vacancies.review']:def.permissions;
  return permissions.map(p=>scopeSql(user,p,'e',args)).join(' AND ');
}
export async function workforceAnalyticsLookups(user,def){
  checkAccess(user,def);
  return withTransaction(async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const args=[],scope=scopedWhere(user,def,args);
    const {rows}=await db.query(`SELECT DISTINCT e.department_id AS id,d.name FROM employees e
      JOIN departments d ON d.id=e.department_id WHERE ${scope} ORDER BY d.name,e.department_id`,args);
    return {latestMonth:companyDate().slice(0,7),departments:rows.map(row=>({id:Number(row.id),name:row.name}))};
  });
}

const departmentKey=row=>row.department_id==null?'unassigned':String(row.department_id);
const departmentIdentity=row=>({id:departmentKey(row),departmentId:row.department_id==null?null:Number(row.department_id),departmentName:row.department_name??'Unassigned'});
const statusKeys=['active','suspended','terminated','resigned','unclassified'];
const genderKeys=['male','female','unrecorded'];
const employmentKeys=['full_time','part_time','contract','intern'];
const ageKeys=['under_25','25_34','35_44','45_54','55_plus','unrecorded'];
const tenureKeys=['under_1','1_4','5_9','10_plus','not_started'];
const blank=keys=>Object.fromEntries(keys.map(key=>[key,0]));
function statusKey(row){return row.status==='active'?'active':row.inactive_kind??'unclassified';}
export function buildWorkforceSnapshot(rows,asOf,departmentId){
  const current={registered:0,...blank(statusKeys)}, gender=blank(genderKeys), employment=blank(employmentKeys),
    age=blank(ageKeys),tenure=blank(tenureKeys),departments=new Map();
  for(const row of rows){
    const n=Number(row.n),status=statusKey(row),key=departmentKey(row);
    if(!departments.has(key))departments.set(key,{...departmentIdentity(row),registered:0,...blank(statusKeys)});
    const dept=departments.get(key);
    for(const target of [current,dept]){target.registered+=n;target[status]+=n;}
    if(status==='active'){
      gender[row.gender??'unrecorded']+=n;employment[row.employment_type]+=n;
      age[row.age_band]+=n;tenure[row.tenure_band]+=n;
    }
  }
  return {asOf,departmentId:departmentId??null,current,gender,employment,age,tenure,
    departments:[...departments.values()].sort((a,b)=>b.active-a.active||a.departmentName.localeCompare(b.departmentName))};
}
async function readSnapshot(db,user,def,filters){
  const today=companyDate(),args=[today,filters.departmentId??null],scope=scopedWhere(user,def,args);
  // Group by demographic categories in the database; no birth dates, names,
  // salaries, addresses or individual-level records leave this endpoint.
  const {rows}=await db.query(`WITH grouped AS (
    SELECT e.department_id,d.name AS department_name,e.status,e.inactive_kind,e.gender,e.employment_type,
      CASE WHEN e.date_of_birth IS NULL OR e.date_of_birth>$1::date THEN 'unrecorded'
        WHEN e.date_of_birth>$1::date-interval '25 years' THEN 'under_25'
        WHEN e.date_of_birth>$1::date-interval '35 years' THEN '25_34'
        WHEN e.date_of_birth>$1::date-interval '45 years' THEN '35_44'
        WHEN e.date_of_birth>$1::date-interval '55 years' THEN '45_54' ELSE '55_plus' END AS age_band,
      CASE WHEN e.start_date>$1::date THEN 'not_started'
        WHEN e.start_date>$1::date-interval '1 year' THEN 'under_1'
        WHEN e.start_date>$1::date-interval '5 years' THEN '1_4'
        WHEN e.start_date>$1::date-interval '10 years' THEN '5_9' ELSE '10_plus' END AS tenure_band
    FROM employees e LEFT JOIN departments d ON d.id=e.department_id
    WHERE ($2::bigint IS NULL OR e.department_id=$2) AND ${scope}
  )
  SELECT *,count(*)::int AS n FROM grouped
  GROUP BY department_id,department_name,status,inactive_kind,gender,employment_type,age_band,tenure_band`,args);
  return buildWorkforceSnapshot(rows,today,filters.departmentId);
}

export function workforceRange(filters,today,{allowFuture=false}={}){
  try{
    const months=analyticsMonths(filters.fromMonth,filters.toMonth);
    if(!allowFuture&&filters.toMonth>today.slice(0,7))throw new RangeError('Future months are not available');
    const mode=filters.comparison??'previous_period';
    const offset=mode==='previous_year'?-12:mode==='previous_period'?-monthSpan(filters.fromMonth,filters.toMonth):null;
    const compare=offset==null?null:{fromMonth:shiftMonth(filters.fromMonth,offset),toMonth:shiftMonth(filters.toMonth,offset)};
    return {months,compare,earliest:compare?.fromMonth??filters.fromMonth,end:shiftMonth(filters.toMonth,1)};
  }catch(err){throw new HttpError(400,err.message,'validation');}
}
const eventKeys={
  'workforce-turnover':['hires','terminated','resigned'],
  'workforce-progress':['promotion','demotion','lateral_transfer'],
  'workforce-recruitment':['applied','shortlisted','selected','rejected'],
};
function eventTotals(rows,keys,recruitment){
  const totals=blank(keys);
  for(const row of rows)totals[row.kind]+=Number(row.n);
  totals.total=keys.reduce((n,k)=>n+totals[k],0);
  if(keys.includes('hires'))totals.departures=totals.terminated+totals.resigned;
  if(recruitment)totals.vacancies=new Set(rows.map(row=>String(row.vacancy_id))).size;
  return totals;
}
export function buildWorkforceEvents(rows,filters,def,today){
  const {months,compare}=workforceRange(filters,today), keys=eventKeys[def.id],recruitment=def.id==='workforce-recruitment';
  const selected=rows.filter(row=>row.month>=filters.fromMonth&&row.month<=filters.toMonth);
  const earlier=compare?rows.filter(row=>row.month>=compare.fromMonth&&row.month<=compare.toMonth):[];
  const groups=new Map(),comparisonGroups=new Map(),monthly=new Map();
  const keyOf=row=>recruitment?String(row.vacancy_id):departmentKey(row);
  function group(map,key,row){if(!map.has(key))map.set(key,[]);map.get(key).push(row);}
  for(const row of selected){group(groups,keyOf(row),row);group(monthly,row.month,row);}
  for(const row of earlier)group(comparisonGroups,keyOf(row),row);
  const identity=row=>recruitment?{id:String(row.vacancy_id),vacancyId:Number(row.vacancy_id),vacancyTitle:row.vacancy_title,departmentName:row.department_name}:departmentIdentity(row);
  // Retain groups that had comparison-period activity but none in the selected
  // period; otherwise a real drop to zero would disappear from the table.
  const allGroups=new Set([...groups.keys(),...comparisonGroups.keys()]);
  const items=[...allGroups].map(key=>{
    const list=groups.get(key)??[],previous=comparisonGroups.get(key)??[];
    return {...identity((list.length?list:previous)[0]),...eventTotals(list,keys,recruitment),
      comparison:compare?eventTotals(previous,keys,recruitment):null};
  })
    .sort((a,b)=>b.total-a.total||String(a.id).localeCompare(String(b.id)));
  return {asOf:today,fromMonth:filters.fromMonth,toMonth:filters.toMonth,departmentId:filters.departmentId??null,
    comparisonRange:compare,current:eventTotals(selected,keys,recruitment),
    comparison:compare?eventTotals(earlier,keys,recruitment):null,
    trend:months.map(month=>({month,totals:eventTotals(monthly.get(month)??[],keys,recruitment)})),items};
}

async function readEvents(db,user,def,filters){
  const today=companyDate(),range=workforceRange(filters,today);
  const args=[range.earliest+'-01',range.end+'-01',filters.departmentId??null,today,config.company.timezone];
  const scope=scopedWhere(user,def,args);
  const scoped=`SELECT e.id,e.department_id,d.name AS department_name,e.start_date
    FROM employees e LEFT JOIN departments d ON d.id=e.department_id
    WHERE ($3::bigint IS NULL OR e.department_id=$3) AND ${scope}`;
  const dateFilter=column=>`${column} >= ($1::date::timestamp AT TIME ZONE $5::text)
    AND ${column} < ($2::date::timestamp AT TIME ZONE $5::text)
    AND ${column} < (($4::date+1)::timestamp AT TIME ZONE $5::text)`;
  const month=column=>`to_char(${column} AT TIME ZONE $5::text,'YYYY-MM')`;
  let sql;
  if(def.id==='workforce-turnover'){
    // Only actual audited transitions into a terminal status count as departures.
    // Changing resigned to terminated (or vice versa) is not a second exit.
    // Unclassified historical deactivations/suspensions are not assumed to be departures.
    sql=`WITH scoped AS (${scoped}), events AS (
      SELECT to_char(s.start_date,'YYYY-MM') AS month,s.department_id,s.department_name,'hires' AS kind
      FROM scoped s WHERE s.start_date >= $1::date AND s.start_date < $2::date AND s.start_date <= $4::date
      UNION ALL
      SELECT ${month('a.occurred_at')},s.department_id,s.department_name,a.details->'changes'->'inactiveKind'->>'to'
      FROM scoped s JOIN audit_logs a ON a.entity_type='employee' AND a.entity_id=s.id::text
      WHERE a.action IN ('employee.terminate','employee.resign') AND ${dateFilter('a.occurred_at')}
        AND a.details->'changes'->'inactiveKind'->>'to' IN ('terminated','resigned')
        AND COALESCE(a.details->'changes'->'inactiveKind'->>'from','') NOT IN ('terminated','resigned')
    ) SELECT month,department_id,department_name,kind,count(*)::int AS n
      FROM events GROUP BY month,department_id,department_name,kind`;
  }else if(def.id==='workforce-progress'){
    sql=`WITH scoped AS (${scoped})
      SELECT ${month('p.recorded_at')} AS month,s.department_id,s.department_name,p.kind,count(*)::int AS n
      FROM scoped s JOIN employee_progress p ON p.employee_id=s.id
      WHERE ${dateFilter('p.recorded_at')} GROUP BY month,s.department_id,s.department_name,p.kind`;
  }else{
    // Application cohorts by submission date and CURRENT saved outcome, not
    // a fabricated historical conversion funnel or external hires.
    sql=`WITH scoped AS (${scoped})
      SELECT ${month('a.applied_at')} AS month,v.id AS vacancy_id,v.title AS vacancy_title,d.name AS department_name,
        a.status AS kind,count(*)::int AS n
      FROM scoped s JOIN vacancy_applications a ON a.employee_id=s.id
      JOIN internal_vacancies v ON v.id=a.vacancy_id JOIN departments d ON d.id=v.department_id
      WHERE ${dateFilter('a.applied_at')} GROUP BY month,v.id,v.title,d.name,a.status`;
  }
  const {rows}=await db.query(sql,args);
  return buildWorkforceEvents(rows,filters,def,today);
}

export async function readWorkforceAnalytics(user,def,filters){
  checkAccess(user,def);
  return withTransaction(async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return def.snapshot?readSnapshot(db,user,def,filters):readEvents(db,user,def,filters);
  });
}
