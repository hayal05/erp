import {useState} from 'react';
import Button from '../components/Button.jsx';
import {DrillLabel} from './AnalyticsAdvanced.jsx';
import Table,{Pager} from '../components/Table.jsx';
import {monthLabel,percentChange,sharePercent,chartPercent} from './analyticsView.js';

const count=value=>Number(value).toLocaleString('en-US');
const colors=['var(--bi-income-tax)','var(--bi-pension)','var(--bi-loan)','var(--bi-other)','var(--bi-extra)'];
const activeStatus=[['active','Active'],['suspended','Suspended'],['terminated','Terminated'],['resigned','Resigned'],['unclassified','Other inactive']];
const gender=[['male','Male'],['female','Female'],['unrecorded','Not recorded']];
const employment=[['full_time','Full-time'],['part_time','Part-time'],['contract','Contract'],['intern','Intern']];
const age=[['under_25','Under 25'],['25_34','25–34'],['35_44','35–44'],['45_54','45–54'],['55_plus','55+'],['unrecorded','Not recorded']];
const tenure=[['under_1','Under 1 year'],['1_4','1–4 years'],['5_9','5–9 years'],['10_plus','10+ years'],['not_started','Not yet started']];
const numColumn=([key,header])=>({key,header,align:'num',render:r=>count(r[key])});

function CountKpis({current,definitions,comparison,comparisonRange}){
  const comparisonLabel=comparisonRange?monthLabel(comparisonRange.fromMonth)+' – '+monthLabel(comparisonRange.toMonth):null;
  return <div className="analytics-kpi-grid" role="group" aria-label="Workforce indicators">
    {definitions.map(([key,label])=>{
      const previous=comparison?.[key],delta=previous!=null?percentChange(current[key],previous):null;
      return <div className="card analytics-kpi" key={key}>
        <span className="analytics-kpi-label">{label}</span>
        <div className="analytics-kpi-value"><strong>{count(current[key])}</strong>{delta!==null&&<span className="analytics-change">{delta}</span>}</div>
        {comparisonLabel&&<small className="muted">vs {comparisonLabel} ({count(previous)}){previous===0?' · Change not defined':''}</small>}
      </div>;
    })}
  </div>;
}
export function CountBars({title,rows,total,totalLabel='Total',limit=8,drillKind}){
  const visible=rows.slice(0,limit),max=Math.max(0,...visible.map(row=>row.value));
  return <section className="card analytics-chart analytics-departments">
    <h2>{title}</h2>
    <div className="analytics-department-bars">
      {visible.map(({id,label,value,drillValue})=><div key={id} className="analytics-department-row">
        {drillKind?<DrillLabel kind={drillKind} value={drillValue}>{label}</DrillLabel>:<span title={label}>{label}</span>}<div className="analytics-horizontal-track" aria-hidden="true"><div style={{width:`${chartPercent(value,max)}%`}}/></div>
        <strong>{count(value)}</strong>
      </div>)}
      {!visible.length&&<small className="muted">No matching records</small>}
    </div>
    {rows.length>visible.length&&<small className="muted">Top {visible.length} of {rows.length}</small>}
    <div className="analytics-department-total"><strong>{totalLabel}</strong><strong>{count(total)}</strong></div>
  </section>;
}
export function CountComposition({title,values,definitions,total}){
  const chartable=total>0,stops=[];
  let sum=0;
  // The age distribution can have six groups; reuse color palette with a separate sixth color.
  const palette=[...colors,'var(--bi-unrecorded)'];
  for(const [i,[key]] of definitions.entries()){
    const from=sum;sum+=chartPercent(values[key],total);
    stops.push(`${palette[i]} ${from}% ${i===definitions.length-1?100:sum}%`);
  }
  return <section className="card analytics-chart"><h2>{title}</h2>
    <div className="analytics-donut-body">
      <div className="analytics-donut" aria-hidden="true" style={{background:chartable?`conic-gradient(${stops.join(',')})`:undefined}}>
        <div className="analytics-donut-center"><small>Total</small><strong>{count(total)}</strong></div>
      </div>
      <dl className="analytics-deduction-legend">{definitions.map(([key,label],i)=><div key={key}>
        <dt><i style={{background:palette[i]}}/>{label}</dt><dd>{count(values[key])}{total>0&&<small className="muted"> · {sharePercent(values[key],total)}</small>}</dd>
      </div>)}</dl>
    </div>
    {!chartable&&<small className="muted">No matching records</small>}
  </section>;
}
const toBars=(values,defs)=>defs.map(([id,label])=>({id,label,value:values[id]}));
export function PagedCountTable({rows,columns,caption}){
  const [page,setPage]=useState(1);
  const pageSize=12,currentPage=Math.min(page,Math.max(1,Math.ceil(rows.length/pageSize)));
  return <>
    <Table rows={rows.slice((currentPage-1)*pageSize,currentPage*pageSize)} columns={columns} caption={caption} empty="No matching records"/>
    {rows.length>pageSize&&<Pager page={currentPage} pageSize={pageSize} total={rows.length} onPage={setPage}/>}
  </>;
}
export function WorkforceSnapshotResults({data,dirty,onReport}){
  const {current,gender:genderData,employment:employmentData,age:ageData,tenure:tenureData,departments}=data;
  const display={...current,inactive:current.registered-current.active,separated:current.terminated+current.resigned};
  const columns=[{key:'departmentName',header:'Department',render:r=><DrillLabel kind="department" value={r.departmentId}>{r.departmentName}</DrillLabel>},...[[ 'registered','Registered'],...activeStatus].map(numColumn),
    {key:'share',header:'Active share',align:'num',render:r=>sharePercent(r.active,current.active)}];
  return <>
    <div className="row between analytics-context"><span className="muted">Current workforce · <strong>{data.asOf}</strong></span><span className="muted">Status based on current employee records</span></div>
    <CountKpis current={display} definitions={[[ 'registered','Registered employees'],['active','Active employees'],['inactive','Inactive employees'],['separated','Terminated or resigned']]}/>
    <div className="analytics-top-grid">
      <CountBars title="Active headcount by department" drillKind="department" total={current.active} totalLabel="Active employees" rows={departments.map(r=>({id:r.id,label:r.departmentName,drillValue:r.departmentId,value:r.active}))}/>
      <CountComposition title="Gender distribution (active)" values={genderData} definitions={gender} total={current.active}/>
    </div>
    <div className="analytics-workforce-grid">
      <CountBars title="Employment type (active)" rows={toBars(employmentData,employment)} total={current.active}/>
      <CountBars title="Age distribution (active)" rows={toBars(ageData,age)} total={current.active}/>
      <CountBars title="Tenure (active)" rows={toBars(tenureData,tenure)} total={current.active}/>
    </div>
    <div className="analytics-bottom-grid">
      <CountComposition title="Employment status" values={current} definitions={activeStatus} total={current.registered}/>
      <section className="card analytics-analysis-table">
        <header className="row between"><h2>Department headcount</h2>
          <Button size="sm" disabled={dirty} onClick={()=>onReport({departmentId:data.departmentId??'',status:''},'employee-directory')}>View employee directory</Button>
        </header>
        <PagedCountTable rows={departments} columns={columns} caption="Current workforce by department"/>
      </section>
    </div>
    <small className="muted analytics-basis">Active and inactive counts reflect saved employee status, not historical headcount. Demographics cover active employees only. Tenure uses the recorded start date.</small>
  </>;
}

const views={
  'workforce-turnover':{
    kpis:[['hires','Recorded starts'],['departures','Recorded departures'],['terminated','Terminations'],['resigned','Resignations']],
    series:[['hires','Recorded starts'],['terminated','Terminations'],['resigned','Resignations']],
    trendTitle:'Monthly starts and departures',barTitle:'Recorded departures by department',barKey:'departures',
    compositionTitle:'Recorded departures',composition:[['terminated','Terminations'],['resigned','Resignations']],compositionTotal:'departures',
    columns:[['hires','Starts'],['terminated','Terminations'],['resigned','Resignations'],['departures','Departures']],
    compareKey:'departures',note:'Starts use each employee’s currently recorded start date. Departures count recorded transitions into terminated or resigned status; suspensions, legacy unclassified deactivations and terminal-status reclassifications are excluded. A historical turnover rate is not available without reliable historical workforce denominators. Repeated departures after reactivation are separate events.',
  },
  'workforce-progress':{
    kpis:[['total','Recorded movements'],['promotion','Promotions'],['demotion','Demotions'],['lateral_transfer','Lateral transfers']],
    series:[['promotion','Promotions'],['demotion','Demotions'],['lateral_transfer','Lateral transfers']],
    trendTitle:'Monthly career movements',barTitle:'Movements by department',barKey:'total',
    compositionTitle:'Movement composition',composition:[['promotion','Promotions'],['demotion','Demotions'],['lateral_transfer','Lateral transfers']],compositionTotal:'total',
    columns:[['promotion','Promotions'],['demotion','Demotions'],['lateral_transfer','Transfers'],['total','Movements']],
    compareKey:'total',note:'Counts recorded promotion, demotion and lateral transfer events, not unique employees. Ordinary position edits and unrecorded historical movements are excluded.',
  },
  'workforce-recruitment':{
    kpis:[['total','Applications received'],['vacancies','Vacancies with applications'],['shortlisted','Currently shortlisted'],['selected','Currently selected']],
    series:[['applied','Applied'],['shortlisted','Shortlisted'],['selected','Selected'],['rejected','Rejected']],
    trendTitle:'Application cohorts by month',barTitle:'Applications by vacancy',barKey:'total',
    compositionTitle:'Current application outcomes',composition:[['applied','Applied'],['shortlisted','Shortlisted'],['selected','Selected'],['rejected','Rejected']],compositionTotal:'total',
    columns:[['total','Applications'],['applied','Applied'],['shortlisted','Shortlisted'],['selected','Selected'],['rejected','Rejected']],
    compareKey:'total',note:'Internal vacancy applications only. Cohorts use application submission dates and current saved outcomes, not historical pipeline stages or external recruitment. Selected applicants are not confirmed hires. Department filter refers to the applicant’s current department; the table lists the vacancy’s department.',
  },
};

export function CountTrend({trend,view,missingKey}){
  const {series,trendTitle}=view;
  const max=Math.max(0,...trend.map(row=>row.totals.total));
  const guides=[...new Set(max>0?[0,Math.floor(max/2),max]:[0])];
  const columns=[{key:'month',header:'Month',render:r=><DrillLabel kind="month" value={r.month}>{monthLabel(r.month)}</DrillLabel>},
    ...series.map(([key,header])=>({key,header,align:'num',render:r=>missingKey&&r.totals[missingKey]===0?'—':count(r.totals[key])}))];
  return <section className="card analytics-chart"><h2>{trendTitle}</h2>
    <div className="analytics-trend-scroll" tabIndex={0} role="region" aria-label={trendTitle+' (scroll to view all months)'}>
      <div className="analytics-trend-layout" style={{minWidth:Math.max(350,trend.length*68+78)}}>
        <div className="analytics-trend-axis">{guides.map(value=><span key={value} style={{bottom:`${chartPercent(value,max)}%`}}>{count(value)}</span>)}</div>
        <div className="analytics-trend-plot">
          {guides.map(value=><div key={value} aria-hidden="true" className="analytics-guide" style={{bottom:`${chartPercent(value,max)}%`}}/>)}
          <div className="analytics-month-bars" style={{gridTemplateColumns:`repeat(${trend.length},minmax(0,1fr))`}}>
            {trend.map(({month,totals})=><div className="analytics-month" key={month}
              title={monthLabel(month)+' · '+(missingKey&&totals[missingKey]===0?'No saved records':series.map(([key,label])=>label+' '+count(totals[key])).join(' · '))}>
              <div className="analytics-bar-stack" style={{bottom:0,height:`${chartPercent(totals.total,max)}%`}}>
                {series.map(([key],i)=><div key={key} style={{background:colors[i],flexGrow:chartPercent(totals[key],totals.total),flexBasis:0,minHeight:0}}/>)}
              </div>
              {missingKey&&totals[missingKey]===0?<span className="analytics-missing" style={{bottom:0}}>—</span>:trend.length<=12&&<span className="analytics-gross-label" style={{bottom:`${chartPercent(totals.total,max)}%`}}>{count(totals.total)}</span>}
              <small><DrillLabel kind="month" value={month}>{monthLabel(month)}</DrillLabel></small>
            </div>)}
          </div>
        </div>
      </div>
    </div>
    <div className="analytics-legend">{series.map(([key,label],i)=><span key={key}><i style={{background:colors[i]}}/>{label}</span>)}{missingKey&&<span className="muted">— No saved records</span>}</div>
    <details className="analytics-values"><summary>Monthly values</summary>
      <Table caption={trendTitle+' exact monthly values'} columns={columns} rows={trend.map(row=>({...row,id:row.month}))}/></details>
  </section>;
}
export function WorkforcePeriodResults({analysisId,data,dirty,onReport}){
  const view=views[analysisId],recruitment=analysisId==='workforce-recruitment';
  const {current,comparison,comparisonRange,trend,items}=data;
  const columns=[...(recruitment?[{key:'vacancyTitle',header:'Vacancy'}]:[]),{key:'departmentName',header:'Department',render:r=>recruitment?r.departmentName:<DrillLabel kind="department" value={r.departmentId}>{r.departmentName}</DrillLabel>},
    ...view.columns.map(numColumn),
    ...(comparisonRange?[{key:'change',header:'Change',align:'num',render:r=>percentChange(r[view.compareKey],r.comparison?.[view.compareKey])??'—'}]:[]),
    ...(recruitment?[{key:'details',header:'Details',render:r=><Button size="sm" disabled={dirty} onClick={()=>onReport({vacancyId:r.vacancyId},'vacancy-application-outcomes')}>All applications</Button>}]:[])];
  const bars=items.map(r=>({id:r.id,label:recruitment?r.vacancyTitle:r.departmentName,drillValue:recruitment?null:r.departmentId,value:r[view.barKey]}))
    .sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
  const currentMonth=data.asOf.slice(0,7)===data.toMonth;
  return <>
    <div className="row between analytics-context">
      <span className="muted">Selected period · <strong>{monthLabel(data.fromMonth,true)} – {monthLabel(data.toMonth,true)}</strong></span>
      <span className="muted">As of {data.asOf}{currentMonth?' · Current month may be incomplete':''}</span>
    </div>
    <CountKpis current={current} definitions={view.kpis} comparison={comparison} comparisonRange={comparisonRange}/>
    <div className="analytics-top-grid">
      <CountTrend trend={trend} view={view}/>
      <CountBars title={view.barTitle} drillKind={recruitment?undefined:'department'} rows={bars} total={current[view.barKey]}/>
    </div>
    <div className="analytics-bottom-grid">
      <CountComposition title={view.compositionTitle} values={current} definitions={view.composition} total={current[view.compositionTotal]}/>
      <section className="card analytics-analysis-table">
        <header className="row between"><h2>{recruitment?'Vacancy analysis':'Department analysis'}</h2></header>
        <PagedCountTable rows={items} columns={columns} caption={recruitment?'Applications by vacancy':'Workforce activity by current department'}/>
      </section>
    </div>
    <small className="muted analytics-basis">{view.note} {recruitment?'All applications opens the existing vacancy report without the period or applicant-department filter.':'Department grouping uses current employee assignments.'} {comparisonRange&&currentMonth?'Comparison uses complete calendar months; the current period may be partial.':''} {comparisonRange?'Department or vacancy change refers to '+view.columns.find(([key])=>key===view.compareKey)?.[1]?.toLowerCase()+'.':''}</small>
  </>;
}
