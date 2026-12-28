import Button from '../components/Button.jsx';
import {DrillLabel} from './AnalyticsAdvanced.jsx';
import {CountTrend,CountBars,CountComposition,PagedCountTable} from './WorkforceAnalytics.jsx';
import {monthLabel,percentChange} from './analyticsView.js';
import {reportPeriodRange} from './reportPeriod.js';

const number=value=>value==null?'—':Number(value).toLocaleString('en-US',{maximumFractionDigits:2});
const format=(key,value)=>value==null?'—':number(value)+(key==='completionRate'?'%':key.endsWith('Hours')?' h':'');
const status=[['pending','Pending'],['accepted','Accepted'],['in_progress','In progress'],['completed','Completed'],['rejected','Rejected'],['cancelled','Cancelled']];
const trendView={trendTitle:'Monthly request submissions by current outcome',series:[['open','Open'],['completed','Completed'],['rejected','Rejected'],['cancelled','Cancelled']]};
const mainMetrics=[['total','Requests received'],['open','Open requests'],['overdue','Overdue requests'],['completed','Completed requests']];
const serviceMetrics=[['completionRate','Completion share'],['averageResponseHours','Avg. time to first decision'],['averageCompletionHours','Avg. time to completion']];
const columns=[...mainMetrics,...serviceMetrics].map(([key,header])=>({key,header,align:'num',render:r=>format(key,r[key])}));
const rangeLabel=range=>monthLabel(range.fromMonth)+' – '+monthLabel(range.toMonth);
function Section({title,rows,first,action,comparison}){
  return <section className="card analytics-analysis-table"><header className="row between wrap"><h2>{title}</h2>{action}</header>
    <PagedCountTable rows={rows} caption={title} columns={[...(Array.isArray(first)?first:[first]),...columns,...(comparison?[{key:'change',header:'Request volume change',align:'num',render:r=>percentChange(r.total,r.comparison?.total)??'—'}]:[])]}/>
  </section>;
}
export function RequestAnalyticsResults({data,dirty,onReport}){
  const {current,comparison,comparisonRange,trend,departments,types,priorities}=data;
  const reportFilters={from:data.fromMonth+'-01',to:reportPeriodRange('monthly',data.toMonth).to,
    departmentId:data.departmentId??'',priority:data.priority??'',status:data.status??''};
  const bars=departments.map(r=>({id:r.id,label:r.departmentName,drillValue:r.departmentId,value:r.overdue})).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
  return <>
    <div className="row between analytics-context"><span className="muted">Submitted period · <strong>{rangeLabel(data)}</strong></span><span className="muted">Current outcomes · As of {data.asOf}</span></div>
    <div className="analytics-kpi-grid" role="group" aria-label="Requests indicators">
      {mainMetrics.map(([key,label])=><div className="card analytics-kpi" key={key}>
        <span className="analytics-kpi-label">{label}</span><div className="analytics-kpi-value"><strong>{format(key,current[key])}</strong>
          {comparison&&percentChange(current[key],comparison[key])&&<span className="analytics-change">{percentChange(current[key],comparison[key])}</span>}</div>
        {comparisonRange&&<small className="muted">vs {rangeLabel(comparisonRange)} ({number(comparison?.[key])})</small>}
      </div>)}
    </div>
    <div className="card row between wrap analytics-context" role="group" aria-label="Request service performance">
      {serviceMetrics.map(([key,label])=><div className="stack" key={key}>
        <span className="muted">{label}</span><strong>{format(key,current[key])}</strong>
        {key==='averageResponseHours'&&<small className="muted">{number(current.decisions)} decisions</small>}
        {key==='averageCompletionHours'&&<small className="muted">{number(current.completions)} completions</small>}
        {comparisonRange&&<small className="muted">vs {format(key,comparison?.[key])}</small>}
      </div>)}
    </div>
    <div className="analytics-top-grid">
      <CountTrend trend={trend} view={trendView}/>
      <CountBars title="Overdue requests by receiving department" rows={bars} drillKind="department" total={current.overdue}/>
    </div>
    <div className="analytics-bottom-grid">
      <CountComposition title="Current request outcomes" values={current} definitions={status} total={current.total}/>
      <Section title="Receiving department performance" rows={departments} comparison={comparisonRange}
        first={{key:'departmentName',header:'Receiving department',render:r=><DrillLabel kind="department" value={r.departmentId}>{r.departmentName}</DrillLabel>}}
        action={<Button size="sm" disabled={dirty} onClick={()=>onReport(reportFilters,'requests-register')}>View request register</Button>}/>
    </div>
    <Section title="Request priority breakdown" rows={priorities} comparison={comparisonRange} first={{key:'label',header:'Priority'}}/>
    <Section title="Request type breakdown" rows={types} comparison={comparisonRange} first={[{key:'departmentName',header:'Receiving department'},{key:'requestTypeName',header:'Request type'}]}/>
    <small className="muted analytics-basis">Counts cover requests submitted in the selected period and their current outcomes, including decisions made later. Open = pending, accepted or in progress. Overdue = open with required-by date before today; no due date is not overdue. Completion share = completed ÷ all submissions in the cohort. First decision is acceptance or rejection; completion measures only completed requests. Averages are elapsed calendar hours from recorded status events; missing events are excluded. Department grouping uses receiving department ID and current name, with saved request type names. Comparisons are current outcomes of prior submission cohorts, not historical snapshots. Current month may be incomplete.</small>
  </>;
}
