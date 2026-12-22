import { useEffect, useState } from 'react';
import { usePageRefresh } from '../api/pageRefresh.jsx';
import { get } from '../api/client.js';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Table from '../components/Table.jsx';
import { LoanSettlementResults } from './LoanSettlementAnalytics.jsx';
import { OperationalResults, LeaveBalanceResults } from './OperationsAnalytics.jsx';
import { WorkforceSnapshotResults, WorkforcePeriodResults } from './WorkforceAnalytics.jsx';
import { ResourceState, useResource } from './payrollResource.jsx';
import { comparisonOptions, periodOptions, rangeForPeriod, validateAnalyticsRange, monthLabel, minorMoney, compactMoney,
  percentChange, sharePercent, currencyLabel, chartPercent, trendBounds, selectDataset } from './analyticsView.js';

// Associate results with the exact submitted query and refresh revision.
function useAnalyticsResult(path, submitted) {
  const refresh = usePageRefresh();
  const [revision,setRevision] = useState(0);
  const query = JSON.stringify(submitted);
  const key = JSON.stringify([path,query,revision,refresh]);
  const [result,setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    get(path,JSON.parse(query),{signal:controller.signal}).then(data => {
      if(!controller.signal.aborted)setResult({key,data,error:''});
    }).catch(error => {
      if(!controller.signal.aborted)setResult({key,data:null,error:error.message||'Could not load analytics'});
    });
    return () => controller.abort();
  },[key,query,path]);
  const current = result?.key === key ? result : null;
  return {data:current?.data??null,loading:!current,error:current?.error??'',reload:()=>setRevision(n=>n+1)};
}

export default function ReportAnalytics({ items, today, onReport }) {
  const [selected,setSelected] = useState(items[0]?.id ?? '');
  const analysis = items.find(item=>item.id===selected)??items[0];
  const categories = [...new Set(items.map(item=>item.group))];
  const picker = <>
    <Field label="Category" as="select" value={analysis.group} options={categories.map(group=>({label:group,value:group}))}
      onChange={e=>setSelected(items.find(item=>item.group===e.target.value)?.id??'')} />
    <Field label="Analysis" as="select" value={analysis.id} options={items.filter(item=>item.group===analysis.group).map(item=>({label:item.title,value:item.id}))}
      onChange={e=>setSelected(e.target.value)} />
  </>;
  return <AnalyticsSelection key={analysis.id} analysis={analysis} picker={picker} today={today} onReport={onReport} />;
}

// Each new analysis registers its workspace here; the catalog/lookup shell is shared.
const analyticsWorkspaces = Object.fromEntries(['payroll-overview','payroll-earnings','payroll-deductions','employer-cost','workforce-overview','workforce-turnover','workforce-progress','workforce-recruitment','attendance-intelligence','leave-intelligence','leave-balance-intelligence','appraisal-intelligence','training-intelligence','loan-portfolio','loan-ledger','settlement-liabilities','settlement-transfers'].map(id=>[id,AnalyticsWorkspace]));
function AnalyticsSelection({analysis,picker,today,onReport}) {
  const Workspace=analyticsWorkspaces[analysis.id];
  const lookups=useResource(Workspace?`/reports/analytics/${analysis.id}/lookups`:null);
  if(!Workspace)return <div className="card analytics-empty" role="alert">This analysis is unavailable.</div>;
  if(!lookups.data||lookups.error)return <div className="stack">
    <div className="card analytics-toolbar">{picker}</div>
    <ResourceState loading={lookups.loading} error={lookups.error} onRetry={lookups.reload}/>
  </div>;
  return <Workspace analysis={analysis} picker={picker} lookups={lookups.data} today={today} onReport={onReport}/>;
}
function AnalyticsWorkspace({analysis,picker,lookups,today,onReport}) {
  const workforce=analysis.id.startsWith('workforce-'),portfolio=analysis.id==='loan-portfolio',snapshot=analysis.id==='workforce-overview'||portfolio;
  const loan=analysis.id.startsWith('loan-'),settlement=analysis.id.startsWith('settlement-'),loanFinance=loan||settlement;
  const operational=analysis.id.endsWith('-intelligence'),annual=analysis.id==='leave-balance-intelligence',cycle=analysis.id==='appraisal-intelligence';
  const countPeriod=workforce||operational||loanFinance,restrictFuture=workforce||analysis.id==='attendance-intelligence'||analysis.id==='loan-ledger'||analysis.id==='settlement-transfers',periodBased=!snapshot&&!annual;
  const anchor=lookups.latestMonth??today.slice(0,7);
  const [period,setPeriod]=useState('6');
  const [filters,setFilters]=useState(()=>snapshot?{departmentId:'',...(portfolio?{loanTypeId:'',status:''}:{})}:annual?{departmentId:'',year:Number(anchor.slice(0,4))}:{...rangeForPeriod('6',anchor),...(!settlement?{departmentId:''}:{}),comparison:countPeriod?'previous_period':'previous_month',...(cycle?{cycleId:''}:{}),...(loan?{loanTypeId:''}:{})});
  const [submitted,setSubmitted]=useState(filters);
  const [currencyKey,setCurrencyKey]=useState('');
  const [error,setError]=useState('');
  const result=useAnalyticsResult(`/reports/analytics/${analysis.id}`,submitted);
  const dataset=selectDataset(result.data?.datasets??[],currencyKey);
  const Results=analysis.id==='payroll-overview'?PayrollAnalyticsResults:FinancialAnalyticsResults;
  const dirty=Object.keys(filters).some(key=>filters[key]!==submitted[key]);
  const change=key=>event=>setFilters(current=>({...current,[key]:event.target.value}));
  function changePeriod(event){
    const next=event.target.value;
    setPeriod(next);
    if(next!=='custom')setFilters(current=>({...current,...rangeForPeriod(next,anchor)}));
  }
  function apply(event){
    event.preventDefault();
    const problem=annual?(Number.isInteger(Number(filters.year))&&Number(filters.year)>=2000&&Number(filters.year)<=2100?'':'Choose a leave year from 2000–2100'):snapshot?'':validateAnalyticsRange(filters)||(restrictFuture&&filters.toMonth>anchor?'Future months are not available':'');setError(problem);
    if(problem)return;
    setSubmitted({...filters});result.reload();
  }
  return <section className="stack analytics-page" aria-label={analysis.title}>
    <form className="card analytics-toolbar" onSubmit={apply}>
      {picker}
      {periodBased&&<Field label="Period" as="select" value={period} options={countPeriod?periodOptions.map(option=>option.value==='1'?{...option,label:'Current month'}:option):periodOptions} onChange={changePeriod}/>}
      {periodBased&&period==='custom'&&<>
        <Field label="From month" type="month" required value={filters.fromMonth} max={filters.toMonth} onChange={change('fromMonth')}/>
        <Field label="To month" type="month" required value={filters.toMonth} min={filters.fromMonth} max={restrictFuture?anchor:undefined} onChange={change('toMonth')}/>
      </>}
      {annual&&<Field label="Leave year" type="number" min={2000} max={2100} required value={filters.year} onChange={change('year')}/>}
      {cycle&&<Field label="Cycle" as="select" placeholder="All opened cycles" options={(lookups.cycles??[]).map(c=>({value:c.id,label:c.name}))} value={filters.cycleId} onChange={change('cycleId')}/>}
      {!settlement&&<Field label={analysis.id==='workforce-recruitment'?'Applicant department':'Department'} as="select" placeholder="All departments" options={(lookups.departments??[]).map(d=>({value:d.id,label:d.name}))}
        value={filters.departmentId} onChange={change('departmentId')}/>}
      {loan&&<Field label="Loan type" as="select" placeholder="All loan types" options={(lookups.loanTypes??[]).map(t=>({value:t.id,label:t.name}))} value={filters.loanTypeId} onChange={change('loanTypeId')}/>}
      {portfolio&&<Field label="Status" as="select" placeholder="All funded statuses" options={[{value:'active',label:'Active'},{value:'paused',label:'Paused'},{value:'repaid',label:'Repaid'}]} value={filters.status} onChange={change('status')}/>}
      {periodBased&&<Field label="Compare" as="select" value={filters.comparison} options={countPeriod?[{value:'previous_period',label:'Previous period'},{value:'previous_year',label:'Same period last year'},{value:'none',label:'No comparison'}]:comparisonOptions} onChange={change('comparison')}/>}
      <Button size="sm" variant="primary" type="submit" busy={result.loading}>Apply</Button>
    </form>
    {error&&<p role="alert" className="form-error">{error}</p>}
    {dirty&&<p className="report-filter-notice" role="status">Filters changed. Select Apply to update analytics.</p>}
    <ResourceState loading={result.loading} error={result.error} onRetry={result.reload}/>
    {result.data&&!result.loading&&!result.error&&(loanFinance?(dataset?<LoanSettlementResults analysisId={analysis.id} data={result.data} dataset={dataset} dirty={dirty} onCurrency={setCurrencyKey} onReport={onReport}/>
      :<div className="card analytics-empty"><h2>No matching {loan?'funded loan activity':'settlement data'}</h2><p className="muted">Choose another {loan?'loan filter or period':'period'}.</p></div>):operational?(annual?<LeaveBalanceResults data={result.data} dirty={dirty} onReport={onReport}/>
      :<OperationalResults analysisId={analysis.id} data={result.data} dirty={dirty} onReport={onReport}/>):workforce?(snapshot
      ? <WorkforceSnapshotResults data={result.data} dirty={dirty} onReport={onReport}/>
      : <WorkforcePeriodResults analysisId={analysis.id} data={result.data} dirty={dirty} onReport={onReport}/>) : dataset
      ? <Results analysisId={analysis.id} dataset={dataset} datasets={result.data.datasets} fromMonth={result.data.fromMonth} toMonth={result.data.toMonth}
        departmentId={result.data.departmentId} comparisonMode={result.data.comparison} dirty={dirty}
        onCurrency={setCurrencyKey} onReport={onReport}/>
      : <div className="card analytics-empty"><h2>No matching paid payroll</h2><p className="muted">Choose another period or department. Only paid payroll is included in analytics.</p></div>)}
  </section>;
}

const metrics=[
  {key:'employeeCount',label:'Employees paid',money:false},
  {key:'grossMinor',label:'Gross payroll',money:true},
  {key:'deductionsMinor',label:'Total deductions',money:true},
  {key:'netMinor',label:'Net payroll',money:true},
];
const count=value=>Number(value).toLocaleString('en-US');
const withCurrency=(currency,value)=>currency?`${currency} ${value}`:value;

export function AnalyticsKpis({current,comparison,comparisonMonth,comparisonMode,currency,definitions=metrics}){
  return <div className="analytics-kpi-grid" role="group" aria-label="Latest paid month indicators">
    {definitions.map(({key,label,money})=>{
      const exact=money?withCurrency(currency,minorMoney(current[key])):count(current[key]);
      const value=money?withCurrency(currency,compactMoney(current[key])):exact;
      const previous=comparison?.[key]??null;
      const delta=percentChange(current[key],previous);
      return <div className="card analytics-kpi" key={key}>
        <span className="analytics-kpi-label">{label}</span>
        <div className="analytics-kpi-value"><strong title={exact}>{value}</strong>{delta!==null&&<span className="analytics-change">{delta}</span>}</div>
        {comparisonMode!=='none'&&<small className="muted">
          {previous===null?'No comparable paid month':`vs ${monthLabel(comparisonMonth)} (${money?withCurrency(currency,compactMoney(previous)):count(previous)})`}
          {previous!==null&&BigInt(previous)===0n?' · Change not defined':''}
        </small>}
      </div>;
    })}
  </div>;
}

export function PayrollTrend({trend,currency}){
  const {min,max,span}=trendBounds(trend);
  const below=chartPercent(-min,span),axisMax=chartPercent(max,span);
  const guides=max>0n?[max,max/2n,0n]:[0n];
  if(min<0n)guides.push(min);
  const columns=[{key:'month',header:'Month',render:r=>monthLabel(r.month)},
    ...[['grossMinor','Gross pay'],['netMinor','Net pay'],['deductionsMinor','Deductions']].map(([key,header])=>({key,header,align:'num',render:r=>r.totals?minorMoney(r.totals[key]):'—'}))];
  if(trend.some(row=>row.totals&&BigInt(row.totals.deductionsMinor)<0n))return <section className="card analytics-chart">
    <h2>Payroll trend</h2><small className="muted">Negative deduction totals require the exact monthly values rather than a stacked chart.</small>
    <Table caption="Payroll trend exact monthly values" columns={columns} rows={trend.map(row=>({...row,id:row.month}))}/>
  </section>;
  return <section className="card analytics-chart">
    <h2>Payroll trend</h2>
    <div className="analytics-trend-scroll" tabIndex={0} role="region" aria-label="Monthly payroll chart (scroll to view all months)">
      <div className="analytics-trend-layout" style={{minWidth:Math.max(350,trend.length*68+78)}}>
        <div className="analytics-trend-axis">
          {[...new Set(guides)].map(value=><span key={String(value)} style={{bottom:`${chartPercent(value-min,span)}%`}}>{compactMoney(value)}</span>)}
        </div>
        <div className="analytics-trend-plot">
          {[...new Set(guides)].map(value=><div aria-hidden="true" key={String(value)} className="analytics-guide" style={{bottom:`${chartPercent(value-min,span)}%`}}/>)}
          <div className="analytics-month-bars" aria-hidden="true" style={{gridTemplateColumns:`repeat(${trend.length},minmax(0,1fr))`}}>
            {trend.map(({month,totals})=>{
              if(!totals)return <div className="analytics-month" key={month}><span className="analytics-missing" style={{bottom:`${below}%`}}>—</span><small>{monthLabel(month)}</small></div>;
              const net=BigInt(totals.netMinor), deductions=BigInt(totals.deductionsMinor);
              const positiveNet=net>0n?net:0n, positiveDeductions=deductions>0n?deductions:0n;
              const positive=positiveNet+positiveDeductions;
              return <div className="analytics-month" key={month} title={`${monthLabel(month)} · Gross ${minorMoney(totals.grossMinor)} · Net ${minorMoney(net)} · Deductions ${minorMoney(deductions)}`}>
                <div className="analytics-bar-stack" style={{bottom:`${below}%`,height:`${chartPercent(positive,span)}%`}}>
                  <div className="analytics-bar-deductions" style={{flexGrow:chartPercent(positiveDeductions,positive),flexBasis:0}}/>
                  <div className="analytics-bar-net" style={{flexGrow:chartPercent(positiveNet,positive),flexBasis:0}}/>
                </div>
                {net<0n&&<div className="analytics-negative-net" style={{top:`${axisMax}%`,height:`${chartPercent(-net,span)}%`}}/>}
                {net>=0n&&trend.length<=12&&<span className="analytics-gross-label" style={{bottom:`${below+chartPercent(positive,span)}%`}}>{compactMoney(totals.grossMinor)}</span>}
                <small>{monthLabel(month)}</small>
              </div>;
            })}
          </div>
        </div>
      </div>
    </div>
    <div className="analytics-legend"><span><i className="analytics-swatch net"/>Net pay</span><span><i className="analytics-swatch deductions"/>Deductions</span><span className="muted">{currencyLabel(currency)} · — No data</span></div>
    <details className="analytics-values"><summary>Monthly values</summary>
      <Table caption="Payroll trend exact monthly values" columns={columns} rows={trend.map(row=>({...row,id:row.month}))}/></details>
  </section>;
}
export function DepartmentBars({departments,currency,total,totalKey="grossMinor",title="Gross payroll by department"}){
  const visible=departments.slice(0,8), max=BigInt(visible[0]?.[totalKey]??0);
  return <section className="card analytics-chart analytics-departments">
    <h2>{title}</h2>
    <div className="analytics-department-bars">
      {visible.map(row=><div className="analytics-department-row" key={row.id}>
        <span title={row.departmentName}>{row.departmentName}</span>
        <div className="analytics-horizontal-track" aria-hidden="true"><div style={{width:`${chartPercent(row[totalKey],max)}%`}}/></div>
        <strong title={minorMoney(row[totalKey])}>{compactMoney(row[totalKey])}</strong>
      </div>)}
    </div>
    {departments.length>visible.length&&<small className="muted">Top {visible.length} of {departments.length} departments</small>}
    <div className="analytics-department-total"><strong>Total</strong><strong title={minorMoney(total)}>{withCurrency(currency,compactMoney(total))}</strong></div>
  </section>;
}
export function DeductionBreakdown({current,currency}){
  const values=[['Income tax','incomeTaxMinor','var(--bi-income-tax)'],['Employee pension','pensionMinor','var(--bi-pension)'],
    ['Staff loan repayments','staffLoanMinor','var(--bi-loan)'],['Other deductions and taxes','otherMinor','var(--bi-other)']];
  const total=BigInt(current.deductionsMinor);
  const chartable=total>0n&&values.every(([,key])=>BigInt(current[key])>=0n);
  let cumulative=0;
  const stops=values.map(([,key,color],i)=>{const start=cumulative;cumulative+=chartPercent(current[key],total);return `${color} ${start}% ${i===values.length-1?100:cumulative}%`;});
  return <section className="card analytics-chart">
    <h2>Deduction breakdown</h2>
    <div className="analytics-donut-body">
      <div aria-hidden="true" className="analytics-donut" style={{background:chartable?`conic-gradient(${stops.join(',')})`:undefined}}>
        <div className="analytics-donut-center"><small>{currencyLabel(currency)}</small><strong title={minorMoney(total)}>{compactMoney(total)}</strong></div>
      </div>
      <dl className="analytics-deduction-legend">
        {values.map(([label,key,color])=><div key={key}><dt><i style={{background:color}}/>{label}</dt><dd>{minorMoney(current[key])}</dd></div>)}
      </dl>
    </div>
    {!chartable&&<small className="muted">{total===0n?'No deductions in this month':'Saved amounts cannot be represented as a positive-share chart.'}</small>}
  </section>;
}
export function PayrollAnalyticsResults({dataset,datasets,fromMonth,toMonth,departmentId,comparisonMode,dirty,onCurrency,onReport}){
  const {currency,latestMonth,current,comparison,comparisonMonth,trend,departments}=dataset;
  const columns=[
    {key:'departmentName',header:'Department'},
    {key:'employeeCount',header:'Employees',align:'num',render:r=>count(r.employeeCount)},
    {key:'grossMinor',header:'Gross payroll',align:'num',render:r=>minorMoney(r.grossMinor)},
    {key:'share',header:'Share',align:'num',render:r=>sharePercent(r.grossMinor,current.grossMinor)},
    ...(comparisonMode!=='none'?[{key:'change',header:comparisonMonth?`vs ${monthLabel(comparisonMonth)}`:'Comparison',align:'num',render:r=>percentChange(r.grossMinor,r.comparisonGrossMinor)??'—'}]:[]),
  ];
  return <>
    <div className="row between analytics-context">
      <span className="muted">Latest paid month · <strong>{monthLabel(latestMonth,true)}</strong> · {monthLabel(fromMonth)} – {monthLabel(toMonth)}</span>
      {datasets.length>1?<Field label="Currency" as="select" value={dataset.key} options={datasets.map(d=>({value:d.key,label:d.currency??`Unrecorded · ${monthLabel(d.latestMonth)}`}))} onChange={e=>onCurrency(e.target.value)}/>
        :<span className="muted">{currencyLabel(currency)}</span>}
    </div>
    <AnalyticsKpis current={current} comparison={comparison} comparisonMonth={comparisonMonth} comparisonMode={comparisonMode} currency={currency}/>
    <div className="analytics-top-grid">
      <PayrollTrend trend={trend} currency={currency}/>
      <DepartmentBars departments={departments} currency={currency} total={current.grossMinor}/>
    </div>
    <div className="analytics-bottom-grid">
      <DeductionBreakdown current={current} currency={currency}/>
      <section className="card analytics-analysis-table">
        <header className="row between"><h2>Department analysis</h2>
          <Button size="sm" disabled={dirty||!currency} onClick={()=>onReport({month:latestMonth,departmentId:departmentId??''})}>View employee details</Button>
        </header>
        <Table caption="Department analysis for latest paid month" columns={columns} rows={departments} empty="No departments"/>
      </section>
    </div>
    <small className="muted analytics-basis">{!currency&&"Employee-detail navigation is unavailable for an unrecorded currency. "}Paid payroll only. Department grouping uses current employee assignments. Currency follows the saved payroll snapshot; unrecorded currencies are not compared.</small>
  </>;
}

const moneyMetric=(key,label)=>({key,label,money:true});
const headcount={key:'employeeCount',label:'Employees paid',money:false};
const gross=moneyMetric('grossMinor','Gross pay'), basic=moneyMetric('basicMinor','Basic pay'),
  allowance=moneyMetric('allowanceMinor','Allowances'), benefit=moneyMetric('benefitMinor','Cash benefits'),
  deductions=moneyMetric('deductionsMinor','Total deductions'), tax=moneyMetric('incomeTaxMinor','Income tax'),
  otherTax=moneyMetric('otherTaxMinor','Other taxes'), pension=moneyMetric('pensionMinor','Employee pension'),
  loan=moneyMetric('staffLoanMinor','Staff loan repayments'), otherDeduction=moneyMetric('otherDeductionMinor','Other deductions'),
  employerPension=moneyMetric('employerPensionMinor','Employer pension'), employerCost=moneyMetric('employerCostMinor','Employer cost'),
  net=moneyMetric('netMinor','Net pay disbursed');
const financeViews={
  'payroll-earnings':{
    total:gross, kpis:[gross,basic,allowance,benefit], components:[basic,allowance,benefit],
    trendTitle:'Monthly earnings composition', departmentTitle:'Gross pay by department',
    breakdownTitle:'Earnings composition', detail:[basic,allowance,benefit,gross], reportId:'payroll-register',
  },
  'payroll-deductions':{
    total:deductions, kpis:[deductions,tax,pension,loan], components:[tax,pension,loan,otherTax,otherDeduction],
    trendTitle:'Monthly deduction composition', departmentTitle:'Deductions by department',
    breakdownTitle:'Taxes, pension & other deductions', detail:[tax,otherTax,pension,loan,otherDeduction,deductions], reportId:'payroll-deductions',
  },
  'employer-cost':{
    total:employerCost, kpis:[employerCost,gross,employerPension,headcount], components:[gross,employerPension],
    trendTitle:'Monthly employer cost', departmentTitle:'Employer cost by department',
    breakdownTitle:'Employer cost composition', detail:[gross,net,employerPension,employerCost], reportId:'employer-cost-detail',
  },
};
const seriesColors=['var(--bi-income-tax)','var(--bi-pension)','var(--bi-loan)','var(--bi-other)','var(--bi-extra)'];
const withIds=trend=>trend.map(row=>({...row,id:row.month}));

function FinancialTrend({trend,currency,view}) {
  const {components,total,trendTitle}=view;
  const max=trend.reduce((largest,{totals})=>totals&&BigInt(totals[total.key])>largest?BigInt(totals[total.key]):largest,0n);
  const chartable=trend.every(({totals})=>!totals||components.every(({key})=>BigInt(totals[key])>=0n)&&
    components.reduce((sum,{key})=>sum+BigInt(totals[key]),0n)===BigInt(totals[total.key]));
  const columns=[{key:'month',header:'Month',render:r=>monthLabel(r.month)},
    ...[...components,total].map(({key,label})=>({key,header:label,align:'num',render:r=>r.totals?minorMoney(r.totals[key]):'—'}))];
  return <section className="card analytics-chart"><h2>{trendTitle}</h2>
    {chartable?<><div className="analytics-trend-scroll" tabIndex={0} role="region" aria-label={trendTitle+' (scroll to view all months)'}>
      <div className="analytics-trend-layout" style={{minWidth:Math.max(350,trend.length*68+78)}}>
        <div className="analytics-trend-axis">
          {[...new Set(max>0n?[0n,max/2n,max]:[0n])].map(value=><span key={String(value)} style={{bottom:`${chartPercent(value,max)}%`}}>{compactMoney(value)}</span>)}
        </div>
        <div className="analytics-trend-plot">
          {[...new Set(max>0n?[0n,max/2n,max]:[0n])].map(value=><div aria-hidden="true" className="analytics-guide" key={String(value)} style={{bottom:`${chartPercent(value,max)}%`}}/>)}
          <div className="analytics-month-bars" aria-hidden="true" style={{gridTemplateColumns:`repeat(${trend.length},minmax(0,1fr))`}}>
            {trend.map(({month,totals})=><div className="analytics-month" key={month}
              title={totals?`${monthLabel(month)} · ${[total,...components].map(({key,label})=>label+' '+minorMoney(totals[key])).join(' · ')}`:monthLabel(month)+' · No data'}>
              {totals?<><div className="analytics-bar-stack" style={{bottom:0,height:`${chartPercent(totals[total.key],max)}%`}}>
                {components.map(({key},i)=><div key={key} style={{background:seriesColors[i],flexGrow:chartPercent(totals[key],totals[total.key]),flexBasis:0,minHeight:0}}/>)}
              </div>{trend.length<=12&&<span className="analytics-gross-label" style={{bottom:`${chartPercent(totals[total.key],max)}%`}}>{compactMoney(totals[total.key])}</span>}</>
                :<span className="analytics-missing" style={{bottom:0}}>—</span>}
              <small>{monthLabel(month)}</small>
            </div>)}
          </div>
        </div>
      </div>
    </div>
    <div className="analytics-legend">{components.map(({key,label},i)=><span key={key}><i style={{background:seriesColors[i]}}/>{label}</span>)}<span className="muted">{currencyLabel(currency)} · — No data</span></div>
    <details className="analytics-values"><summary>Monthly values</summary><Table caption={trendTitle+' exact monthly values'} columns={columns} rows={withIds(trend)}/></details></>
    :<><small className="muted">Saved amounts cannot be represented as a positive stacked chart.</small><Table caption={trendTitle+' exact monthly values'} columns={columns} rows={withIds(trend)}/></>}
  </section>;
}
function FinancialComposition({current,currency,view}){
  const total=BigInt(current[view.total.key]);
  const chartable=total>0n&&view.components.every(({key})=>BigInt(current[key])>=0n)&&
    view.components.reduce((sum,{key})=>sum+BigInt(current[key]),0n)===total;
  let cumulative=0;
  const stops=view.components.map(({key},i)=>{
    const start=cumulative;cumulative+=chartPercent(current[key],total);
    return `${seriesColors[i]} ${start}% ${i===view.components.length-1?100:cumulative}%`;
  });
  return <section className="card analytics-chart"><h2>{view.breakdownTitle}</h2>
    <div className="analytics-donut-body">
      <div aria-hidden="true" className="analytics-donut" style={{background:chartable?`conic-gradient(${stops.join(',')})`:undefined}}>
        <div className="analytics-donut-center"><small>{currencyLabel(currency)}</small><strong title={minorMoney(total)}>{compactMoney(total)}</strong></div>
      </div>
      <dl className="analytics-deduction-legend">{view.components.map(({key,label},i)=><div key={key}><dt><i style={{background:seriesColors[i]}}/>{label}</dt><dd>{minorMoney(current[key])}</dd></div>)}</dl>
    </div>
    {!chartable&&<small className="muted">{total===0n?'No amounts in this month':'Saved amounts cannot be represented as a positive-share chart.'}</small>}
  </section>;
}
function EarningsTypes({items,currency}){
  const columns=[
    {key:'label',header:'Type'},
    {key:'taxable',header:'Taxability',render:r=>r.taxable==null?'Not recorded':r.taxable?'Taxable':'Non-taxable'},
    {key:'amountMinor',header:'Amount',align:'num',render:r=>minorMoney(r.amountMinor)},
  ];
  return <div className="analytics-top-grid analytics-types-grid">
    {[['allowance','Allowance types'],['benefit','Benefit types']].map(([kind,title])=>{
      const rows=items.filter(item=>item.kind===kind).map((item,i)=>({...item,id:i}));
      const total=rows.reduce((sum,row)=>sum+BigInt(row.amountMinor),0n);
      const taxGroups=[['Taxable',true],['Non-taxable',false],['Not recorded',null]].map(([label,flag])=>({
        label,amount:rows.filter(row=>row.taxable===flag).reduce((sum,row)=>sum+BigInt(row.amountMinor),0n),
      }));
      return <section className="card analytics-analysis-table" key={kind}>
        <header className="row between"><h2>{title}</h2><strong>{withCurrency(currency,minorMoney(total))}</strong></header>
        <div className="analytics-tax-groups">{taxGroups.map(({label,amount})=><div key={label}><span className="muted">{label}</span><strong>{minorMoney(amount)}</strong></div>)}</div>
        <Table caption={title+' from saved payroll'} columns={columns} rows={rows} empty="No recorded items"/>
        <small className="muted">Taxability follows the saved item flags, not the effective tax base or current settings.</small>
      </section>;
    })}
  </div>;
}
export function FinancialAnalyticsResults({analysisId,dataset,datasets,fromMonth,toMonth,departmentId,comparisonMode,dirty,onCurrency,onReport}){
  const view=financeViews[analysisId];
  const {currency,latestMonth,current,comparison,comparisonMonth,trend,departments}=dataset;
  const columns=[{key:'departmentName',header:'Department'},{key:'employeeCount',header:'Employees',align:'num',render:r=>count(r.employeeCount)},
    ...view.detail.map(({key,label})=>({key,header:label,align:'num',render:r=>minorMoney(r[key])})),
    ...(comparisonMode!=='none'?[{key:'change',header:comparisonMonth?`vs ${monthLabel(comparisonMonth)}`:'Comparison',align:'num',
      render:r=>percentChange(r[view.total.key],r.comparisonTotalMinor)??'—'}]:[])];
  return <>
    <div className="row between analytics-context">
      <span className="muted">Latest paid month · <strong>{monthLabel(latestMonth,true)}</strong> · {monthLabel(fromMonth)} – {monthLabel(toMonth)} · {count(current.employeeCount)} employees paid</span>
      {datasets.length>1?<Field label="Currency" as="select" value={dataset.key} options={datasets.map(d=>({value:d.key,label:d.currency??`Unrecorded · ${monthLabel(d.latestMonth)}`}))} onChange={e=>onCurrency(e.target.value)}/>
        :<span className="muted">{currencyLabel(currency)}</span>}
    </div>
    <AnalyticsKpis current={current} comparison={comparison} comparisonMonth={comparisonMonth} comparisonMode={comparisonMode} currency={currency} definitions={view.kpis}/>
    <div className="analytics-top-grid">
      <FinancialTrend trend={trend} currency={currency} view={view}/>
      <DepartmentBars departments={departments} currency={currency} total={current[view.total.key]} totalKey={view.total.key} title={view.departmentTitle}/>
    </div>
    <div className="analytics-bottom-grid">
      <FinancialComposition current={current} currency={currency} view={view}/>
      <section className="card analytics-analysis-table"><header className="row between"><h2>Department analysis</h2>
        <Button size="sm" disabled={dirty||!currency} onClick={()=>onReport({month:latestMonth,departmentId:departmentId??''},view.reportId)}>View employee details</Button>
      </header><Table caption="Department analysis for latest paid month" columns={columns} rows={departments}/></section>
    </div>
    {analysisId==='payroll-earnings'&&<EarningsTypes items={dataset.earningsTypes??[]} currency={currency}/>}
    <small className="muted analytics-basis">{!currency&&'Employee-detail navigation is unavailable for an unrecorded currency. '}
      Paid payroll only. Department grouping uses current employee assignments. Currency follows the saved payroll snapshot; unrecorded currencies are not compared.
      {analysisId==='payroll-deductions'&&' Staff loan repayments are payroll deductions only; settlement transfers are excluded. Manual legacy loan deductions remain in other deductions.'}
      {analysisId==='employer-cost'&&' Employer cost is gross pay plus employer pension; no other operating expenses are included.'}</small>
  </>;
}
