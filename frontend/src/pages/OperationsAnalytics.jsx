import Button from '../components/Button.jsx';
import {DrillLabel} from './AnalyticsAdvanced.jsx';
import {CountBars,CountComposition,CountTrend,PagedCountTable} from './WorkforceAnalytics.jsx';
import {monthLabel,percentChange} from './analyticsView.js';

const count=value=>value==null?'—':Number(value).toLocaleString('en-US');
const percentage=value=>value==null?'—':Number(value).toLocaleString('en-US',{maximumFractionDigits:2})+'%';
const rateKeys=new Set(['punctuality','absenceShare','approvalRate','averageScore','completionRate','utilization']);
const format=(key,value)=>rateKeys.has(key)?percentage(value):count(value);
const change=(key,current,previous)=>{
  if(current==null||previous==null)return null;
  if(rateKeys.has(key)){
    const difference=Math.round((current-previous)*100)/100;
    return (difference>0?'+':'')+difference.toLocaleString('en-US',{maximumFractionDigits:2})+' pp';
  }
  return percentChange(current,previous);
};
const column=([key,header])=>({key,header,align:'num',render:r=>format(key,r[key])});
function MetricCards({current,definitions,comparison,comparisonRange}){
  return <div className="analytics-kpi-grid" role="group" aria-label="Operational indicators">
    {definitions.map(([key,label])=>{
      const delta=change(key,current[key],comparison?.[key]);
      return <div className="card analytics-kpi" key={key}>
        <span className="analytics-kpi-label">{label}</span>
        <div className="analytics-kpi-value"><strong>{format(key,current[key])}</strong>{delta!==null&&<span className="analytics-change">{delta}</span>}</div>
        {comparisonRange&&<small className="muted">vs {monthLabel(comparisonRange.fromMonth)} – {monthLabel(comparisonRange.toMonth)} ({format(key,comparison?.[key])})</small>}
      </div>;
    })}
  </div>;
}
const attendance=[['present','Present'],['late','Late'],['absent','Absent'],['on_leave','On leave'],['incomplete','Incomplete']];
const leave=[['approved','Approved'],['pending','Pending'],['rejected','Rejected'],['cancelled','Cancelled']];
const appraisal=[['not_started','Not started'],['draft','Draft'],['returned','Returned'],['submitted','Awaiting approval'],['approved','Approved']];
const training=[['nominated','Nominated'],['in_progress','In progress'],['completed','Completed'],['not_completed','Not completed'],['cancelled','Cancelled']];
const leaveDays=[['approvedDays','Approved days'],['pendingDays','Pending days']];
const trainingTypes={short_term:'Short term',medium_term:'Medium term',long_term:'Long term',unrecorded:'Not recorded'};

const views={
  'attendance-intelligence':{
    kpis:[['total','Saved attendance days'],['worked','Present or late'],['absent','Absences'],['punctuality','On-time share']],
    series:attendance,composition:attendance,trendTitle:'Monthly attendance records',compositionTitle:'Attendance status',
    barTitle:'Absences by department',barKey:'absent',tableColumns:[...attendance,['total','Saved days'],['lateMinutes','Late minutes'],['averageLateMinutes','Avg. late minutes'],['punctuality','On-time share'],['absenceShare','Absence share']],
    compareKey:'absent',missingKey:'total',
    note:'Counts saved employee-day records through the company date only. Missing attendance is not counted as absence; an empty month has no saved records. On-time share = present ÷ (present + late). Absence share = absent ÷ all non-leave saved records. Late minutes are saved values. No historical scheduled-work denominator is inferred.',
  },
  'leave-intelligence':{
    kpis:[['approvedDays','Approved working days'],['pendingDays','Pending working days'],['total','Leave requests'],['approved','Approved requests']],
    series:leaveDays,composition:leave,trendTitle:'Monthly approved and pending leave days',compositionTitle:'Current request outcomes',
    barTitle:'Approved days by department',barKey:'approvedDays',tableColumns:[['total','Requests'],...leave,...leaveDays],
    compareKey:'approvedDays',
    note:'Uses the full saved working-day count assigned to the request’s start month, even when the leave spans months. Outcomes are current saved statuses, not historical snapshots. Scheduled future leave can be included. Custom and renamed types use the saved request name when available. Annual adjusted entitlements and remaining days are in Annual leave balances.',
  },
  'appraisal-intelligence':{
    kpis:[['total','Assigned reviews'],['approved','Approved reviews'],['submitted','Awaiting approval'],['averageScore','Average approved score']],
    series:appraisal,composition:appraisal,trendTitle:'Opened appraisal cycle cohorts',compositionTitle:'Current review status',
    barTitle:'Approved reviews by department',barKey:'approved',tableColumns:[['total','Assigned'],...appraisal,['approvalRate','Approval rate'],['averageScore','Avg. approved score']],
    compareKey:'approved',
    note:'Includes opened cycles by cycle start month (including scheduled cycles in the selected range). Counts current assignment outcomes, not a historical approval timeline. Scores and saved rating labels appear only after approval; the mean is weighted by approved reviews with scores. Different templates or rating scales may not be directly comparable.',
  },
  'training-intelligence':{
    kpis:[['publishedCalls','Published targeted calls'],['total','Training records'],['completed','Completed records'],['completionRate','Completion share']],
    series:training,composition:training,trendTitle:'Training start cohorts by month',compositionTitle:'Current training outcomes',
    barTitle:'Completed records by department',barKey:'completed',tableColumns:[['total','Records'],...training,['completedDays','Completed participant-days'],['completionRate','Completion share']],
    compareKey:'completed',
    note:'Training records are grouped by course start month and current saved outcome; future scheduled records may be included. Completion share = completed ÷ all non-cancelled records. Completed participant-days are inclusive calendar durations summed per completed record, not training hours or unique employees. Published targeted calls are counted once per call start month when a visible recipient exists; Type uses the linked call’s saved classification; standalone and legacy records without a type remain unclassified.',
  },
};
const nameColumn={key:'departmentName',header:'Department',render:r=><DrillLabel kind="department" value={r.departmentId}>{r.departmentName}</DrillLabel>};
const typeColumns=(view,compare)=>[
  {key:'label',header:'Type'},...view.tableColumns.map(column),
  ...(compare?[{key:'change',header:'Change',align:'num',render:r=>change(view.compareKey,r[view.compareKey],r.comparison?.[view.compareKey])??'—'}]:[]),
];
function SectionTable({title,rows,columns,action}){
  return <section className="card analytics-analysis-table"><header className="row between"><h2>{title}</h2>{action}</header>
    <PagedCountTable rows={rows} columns={columns} caption={title}/>
  </section>;
}
export function OperationalResults({analysisId,data,dirty,onReport}){
  const view=views[analysisId],{current,comparison,comparisonRange,trend,departments}=data;
  const departmentColumns=[nameColumn,...view.tableColumns.map(column),
    ...(comparisonRange?[{key:'change',header:'Change',align:'num',render:r=>change(view.compareKey,r[view.compareKey],r.comparison?.[view.compareKey])??'—'}]:[])];
  const trendRows=trend.map(row=>({...row,totals:{...row.totals,total:view.series.reduce((n,[key])=>n+row.totals[key],0)}}));
  const bars=departments.map(r=>({id:r.id,label:r.departmentName,drillValue:r.departmentId,value:r[view.barKey]})).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
  const attendanceView=analysisId==='attendance-intelligence',leaveView=analysisId==='leave-intelligence',appraisalView=analysisId==='appraisal-intelligence',trainingView=analysisId==='training-intelligence';
  const oneMonth=data.fromMonth===data.toMonth,oneYear=data.fromMonth.slice(0,4)===data.toMonth.slice(0,4);
  const action=attendanceView&&oneMonth?<Button size="sm" disabled={dirty} onClick={()=>onReport({month:data.toMonth,departmentId:data.departmentId??'',groupBy:'employee'},'monthly-attendance')}>View monthly report</Button>
    :leaveView&&oneYear?<Button size="sm" disabled={dirty} onClick={()=>onReport({year:Number(data.toMonth.slice(0,4)),departmentId:data.departmentId??''},'leave-requests')}>View full-year requests</Button>
    :appraisalView&&data.cycleId?<Button size="sm" disabled={dirty} onClick={()=>onReport({cycleId:data.cycleId,departmentId:data.departmentId??''},'appraisal-results')}>View cycle results</Button>:null;
  return <>
    <div className="row between analytics-context">
      <span className="muted">Selected period · <strong>{monthLabel(data.fromMonth,true)} – {monthLabel(data.toMonth,true)}</strong></span>
      <span className="muted">As of {data.asOf}{attendanceView&&data.toMonth===data.asOf.slice(0,7)?' · Current month may be incomplete':''}</span>
    </div>
    <MetricCards current={current} definitions={view.kpis} comparison={comparison} comparisonRange={comparisonRange}/>
    <div className="analytics-top-grid">
      <CountTrend trend={trendRows} view={view} missingKey={view.missingKey}/>
      <CountBars title={view.barTitle} drillKind="department" rows={bars} total={current[view.barKey]}/>
    </div>
    <div className="analytics-bottom-grid">
      <CountComposition title={view.compositionTitle} values={current} definitions={view.composition} total={current.total}/>
      <SectionTable title="Department analysis" rows={departments} columns={departmentColumns} action={action}/>
    </div>
    {leaveView&&<SectionTable title="Leave types" rows={data.types} columns={typeColumns(view,comparisonRange)}/>}
    {appraisalView&&<div className="analytics-bottom-grid">
      <CountBars title="Approved rating distribution" rows={data.ratings} total={current.approved}/>
      <SectionTable title="Appraisal cycles" rows={data.cycles} columns={[{key:'label',header:'Cycle',render:r=><DrillLabel kind="cycle" value={r.cycleId}>{r.label}</DrillLabel>},...view.tableColumns.map(column),
        {key:'results',header:'Details',render:r=><Button size="sm" disabled={dirty} onClick={()=>onReport({cycleId:r.cycleId,departmentId:data.departmentId??''},'appraisal-results')}>View results</Button>}]}/>
    </div>}
    {trainingView&&<SectionTable title="Training types" rows={data.types.map(row=>({...row,label:trainingTypes[row.id]??'Not recorded'}))} columns={typeColumns(view,comparisonRange)}/>}
    <small className="muted analytics-basis">{view.note} Department grouping uses current employee assignments.
      {comparisonRange&&attendanceView&&data.toMonth===data.asOf.slice(0,7)?' Comparison uses complete calendar months; the current period may be partial.':''}
      {attendanceView&&oneMonth&&data.toMonth===data.asOf.slice(0,7)?' The full-month report may also include saved future leave days.':''}
      {leaveView&&oneYear?' Full-year requests are not limited to the selected months.':''}
      {comparisonRange?' Change column compares '+view.tableColumns.find(([key])=>key===view.compareKey)?.[1]?.toLowerCase()+'.':''}</small>
  </>;
}
const annualColumns=[['entitled','Entitled days'],['adjusted','Adjustment'],['total','Adjusted entitlement'],['used','Approved days'],['pending','Pending days'],['remaining','Remaining days'],['utilization','Utilization']];
export function LeaveBalanceResults({data,dirty,onReport}){
  const {current,types,departments}=data;
  const bars=(rows,name)=>rows.map(r=>({id:r.id,label:r[name],drillValue:name==='departmentName'?r.departmentId:null,value:r.used})).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
  return <>
    <div className="row between analytics-context"><span className="muted">Leave year · <strong>{data.year}</strong> · As of {data.asOf}</span>
      <span className="muted">Approved utilization: <strong>{percentage(current.utilization)}</strong></span></div>
    <MetricCards current={current} definitions={[[ 'total','Adjusted entitlement'],['used','Approved days'],['pending','Pending days'],['remaining','Remaining days']]}/>
    <div className="analytics-top-grid">
      <CountBars title="Approved days by leave type" rows={bars(types,'label')} total={current.used}/>
      <CountBars title="Approved days by department" drillKind="department" rows={bars(departments,'departmentName')} total={current.used}/>
    </div>
    <div className="analytics-bottom-grid">
      <SectionTable title="Leave type balances" rows={types} columns={[{key:'label',header:'Leave type'},...annualColumns.map(column)]}/>
      <SectionTable title="Department balances" rows={departments} columns={[nameColumn,...annualColumns.map(column)]}
        action={<Button size="sm" disabled={dirty} onClick={()=>onReport({year:data.year,departmentId:data.departmentId??''},'leave-balances')}>View employee balances</Button>}/>
    </div>
    <small className="muted analytics-basis">Annual balances use effective-year defaults, individual entitlements and signed adjustments. Approved and pending requests both reduce remaining days; utilization counts approved days only. Unlimited leave types are excluded from these entitlement totals. Includes scoped employee records under current assignments, consistent with the existing leave balance report. Negative remaining values are shown as recorded.</small>
  </>;
}
