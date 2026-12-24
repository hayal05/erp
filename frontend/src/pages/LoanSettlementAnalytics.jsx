import {DrillLabel} from './AnalyticsAdvanced.jsx';
import Field from '../components/Field.jsx';
import Button from '../components/Button.jsx';
import Table from '../components/Table.jsx';
import {PagedCountTable} from './WorkforceAnalytics.jsx';
import {minorMoney,compactMoney,percentChange,sharePercent,currencyLabel,chartPercent,monthLabel} from './analyticsView.js';

const count=value=>Number(value).toLocaleString('en-US');
const colors=['var(--bi-income-tax)','var(--bi-pension)','var(--bi-loan)','var(--bi-other)','var(--bi-extra)'];
const amount=(currency,value,compact=false)=>value==null?'—':(currency?currency+' ':'')+(compact?compactMoney(value):minorMoney(value));
const labelCurrency=d=>d.currency??'Unrecorded · '+monthLabel(d.originMonth)+' payroll';
const moneyColumn=([key,header])=>({key,header,align:'num',render:r=>r[key]==null?'—':minorMoney(r[key])});
const numberColumn=([key,header])=>({key,header,align:'num',render:r=>count(r[key])});
const maxMoney=values=>values.reduce((max,v)=>BigInt(v)>max?BigInt(v):max,0n);
const sumMoney=(row,defs)=>defs.reduce((sum,[key])=>sum+BigInt(row[key]),0n);
const refLabel=range=>range?monthLabel(range.fromMonth)+' – '+monthLabel(range.toMonth):'';
const totalsComparison=(current,previous,key)=>previous?percentChange(current[key],previous[key])??'—':'—';

export function MoneyCards({currency,current,definitions,comparison,comparisonRange}){
  return <div className="analytics-kpi-grid" role="group" aria-label="Financial indicators">
    {definitions.map(([key,label,numerator,denominator])=>{
      const ratio=!!numerator;
      const value=ratio?sharePercent(current[numerator],current[denominator]):amount(currency,current[key],true);
      const previous=comparison?(ratio?sharePercent(comparison[numerator],comparison[denominator]):amount(currency,comparison[key],true)):null;
      const delta=!ratio&&comparison?percentChange(current[key],comparison[key]):null;
      return <div className="card analytics-kpi" key={key}><span className="analytics-kpi-label">{label}</span>
        <div className="analytics-kpi-value"><strong title={ratio?value:amount(currency,current[key])}>{value}</strong>{delta&&<span className="analytics-change">{delta}</span>}</div>
        {comparisonRange&&<small className="muted">{comparison?('vs '+refLabel(comparisonRange)+' ('+previous+')'):'No comparable paid payroll'}</small>}
      </div>;
    })}
  </div>;
}
function MoneyBars({title,rows,currency,total,totalLabel='Total'}){
  const visible=rows.slice().sort((a,b)=>BigInt(a.value)>BigInt(b.value)?-1:BigInt(a.value)<BigInt(b.value)?1:a.label.localeCompare(b.label)).slice(0,8),
    max=maxMoney(visible.map(r=>r.value));
  return <section className="card analytics-chart analytics-departments"><h2>{title}</h2>
    <div className="analytics-department-bars">
      {visible.map(row=><div className="analytics-department-row" key={row.id}><DrillLabel kind="department" value={row.departmentId}>{row.label}</DrillLabel>
        <div className="analytics-horizontal-track" aria-hidden="true"><div style={{width:`${chartPercent(BigInt(row.value)>0n?row.value:0,max)}%`}}/></div>
        <strong title={minorMoney(row.value)}>{compactMoney(row.value)}</strong></div>)}
      {!visible.length&&<small className="muted">No matching records</small>}
    </div>
    {rows.length>visible.length&&<small className="muted">Top {visible.length} of {rows.length}</small>}
    <div className="analytics-department-total"><strong>{totalLabel}</strong><strong title={amount(currency,total)}>{amount(currency,total,true)}</strong></div>
  </section>;
}
function MoneyComposition({title,current,series,total,currency}){
  const value=BigInt(total),chartable=value>0n&&series.every(([key])=>BigInt(current[key])>=0n)&&sumMoney(current,series)===value;
  let cumulative=0;
  const stops=series.map(([key],i)=>{const start=cumulative;cumulative+=chartPercent(current[key],value);return `${colors[i]} ${start}% ${i===series.length-1?100:cumulative}%`;});
  return <section className="card analytics-chart"><h2>{title}</h2>
    <div className="analytics-donut-body"><div aria-hidden="true" className="analytics-donut" style={{background:chartable?`conic-gradient(${stops.join(',')})`:undefined}}>
      <div className="analytics-donut-center"><small>{currencyLabel(currency)}</small><strong title={minorMoney(total)}>{compactMoney(total)}</strong></div>
    </div><dl className="analytics-deduction-legend">{series.map(([key,label],i)=><div key={key}><dt><i style={{background:colors[i]}}/>{label}</dt>
      <dd>{minorMoney(current[key])}{chartable&&<small className="muted"> · {sharePercent(current[key],total)}</small>}</dd></div>)}</dl></div>
    {!chartable&&<small className="muted">{value===0n?'No amounts in this view':'Saved amounts cannot be represented as a positive-share chart.'}</small>}
  </section>;
}
export function MoneyTrend({title,trend,series,currency,grouped=false}){
  // Grouped loan flow chart displays one disbursement column beside a
  // two-part repayment column, rather than implying both are net income.
  const totals=row=>row.totals?grouped?maxMoney([row.totals[series[0][0]],sumMoney(row.totals,series.slice(1))]):sumMoney(row.totals,series):0n;
  const chartable=trend.every(row=>!row.totals||series.every(([key])=>BigInt(row.totals[key])>=0n));
  const max=maxMoney(trend.map(totals)),guides=[...new Set(max>0n?[0n,max/2n,max]:[0n])];
  const columns=[{key:'month',header:'Month',render:r=><DrillLabel kind="month" value={r.month}>{monthLabel(r.month)}</DrillLabel>},...series.map(([key,header])=>({key,header,align:'num',render:r=>r.totals?minorMoney(r.totals[key]):'—'}))];
  const table=<Table rows={trend.map(r=>({...r,id:r.month}))} columns={columns} caption={title+' exact amounts'}/>;
  const stack=(row,defs,start,style={})=>{
    const v=sumMoney(row,defs);
    return <div className="analytics-bar-stack" style={{bottom:0,height:`${chartPercent(v,max)}%`,...style}}>
      {defs.map(([key],i)=><div key={key} style={{background:colors[start+i],flexGrow:chartPercent(row[key],v),flexBasis:0,minHeight:0}}/>)}
    </div>;
  };
  return <section className="card analytics-chart"><h2>{title}</h2>
    {chartable?<><div className="analytics-trend-scroll" role="region" aria-label={title+' (scroll to view all months)'} tabIndex={0}>
      <div className="analytics-trend-layout" style={{minWidth:Math.max(350,trend.length*68+78)}}>
        <div className="analytics-trend-axis">{guides.map(value=><span key={String(value)} style={{bottom:`${chartPercent(value,max)}%`}}>{compactMoney(value)}</span>)}</div>
        <div className="analytics-trend-plot">
          {guides.map(value=><div key={String(value)} className="analytics-guide" aria-hidden="true" style={{bottom:`${chartPercent(value,max)}%`}}/>)}
          <div className="analytics-month-bars" style={{gridTemplateColumns:`repeat(${trend.length},minmax(0,1fr))`}}>
            {trend.map(row=><div key={row.month} className="analytics-month" title={monthLabel(row.month)+' · '+(row.totals?series.map(([key,label])=>label+' '+minorMoney(row.totals[key])).join(' · '):'No paid payroll')}>
              {row.totals?grouped?<>{stack(row.totals,series.slice(0,1),0,{left:'8%',right:'54%'})}{stack(row.totals,series.slice(1),1,{left:'54%',right:'8%'})}</>:<>
                {stack(row.totals,series,0)}
                {trend.length<=12&&<span className="analytics-gross-label" style={{bottom:`${chartPercent(totals(row),max)}%`}}>{compactMoney(totals(row))}</span>}
              </>:<span className="analytics-missing" style={{bottom:0}}>—</span>}
              <small><DrillLabel kind="month" value={row.month}>{monthLabel(row.month)}</DrillLabel></small>
            </div>)}
          </div>
        </div>
      </div>
    </div>
    <div className="analytics-legend">{series.map(([key,label],i)=><span key={key}><i style={{background:colors[i]}}/>{label}</span>)}<span className="muted">{currencyLabel(currency)}{trend.some(row=>row.totals==null)?' · — No paid payroll':''}</span></div>
    <details className="analytics-values"><summary>Monthly values</summary>{table}</details></>:<><small className="muted">Saved amounts cannot be represented as a positive stacked chart.</small>{table}</>}
  </section>;
}
export function SectionTable({title,rows,columns,action}){
  return <section className="card analytics-analysis-table"><header className="row between"><h2>{title}</h2>{action}</header>
    <PagedCountTable rows={rows} columns={columns} caption={title}/>
  </section>;
}
const depColumn={key:'departmentName',header:'Department',render:r=><DrillLabel kind="department" value={r.departmentId}>{r.departmentName}</DrillLabel>},typeColumn={key:'label',header:'Loan type',render:r=><DrillLabel kind="loanType" value={r.loanTypeId}>{r.label}</DrillLabel>};
const portfolioColumns=[['disbursedMinor','Disbursed'],['repaidMinor','Repaid'],['outstandingMinor','Outstanding'],['overdueMinor','Prior-month overdue'],['reservedMinor','Reserved'],['dueMinor','Due, unreserved']].map(moneyColumn);
function Portfolio({data,dataset,dirty,onReport}){
  const {current,currency,departments,types,statuses}=dataset;
  const action=<Button size="sm" disabled={dirty} onClick={()=>onReport({departmentId:data.departmentId??'',loanTypeId:data.loanTypeId??'',status:data.status??''},'staff-loan-balances')}>View funded loan report</Button>;
  return <>
    <MoneyCards currency={currency} current={current} definitions={[[ 'disbursedMinor','Disbursed principal'],['repaidMinor','Principal repaid'],['outstandingMinor','Outstanding principal'],['overdueMinor','Prior-month overdue']]}/>
    <div className="analytics-top-grid">
      <MoneyBars title="Outstanding principal by department" currency={currency} rows={departments.map(r=>({id:r.id,label:r.departmentName,departmentId:r.departmentId,value:r.outstandingMinor}))} total={current.outstandingMinor}/>
      <MoneyComposition title="Funded principal" currency={currency} current={current} series={[[ 'repaidMinor','Repaid'],['outstandingMinor','Outstanding']]} total={current.disbursedMinor}/>
    </div>
    <div className="analytics-bottom-grid">
      <section className="card analytics-chart"><h2>Repayment monitoring</h2><dl className="analytics-deduction-legend">
        <div><dt>Funded loans</dt><dd>{count(current.fundedCount)}</dd></div>
        <div><dt>Active loans</dt><dd>{count(current.activeCount)}</dd></div>
        <div><dt>Paused loans</dt><dd>{count(current.pausedCount)}</dd></div>
        <div><dt>Repaid loans</dt><dd>{count(current.repaidCount)}</dd></div>
        <div><dt>Active loans with overdue principal</dt><dd>{count(current.overdueCount)}</dd></div>
        <div><dt>Approved unpaid payroll reservations</dt><dd>{amount(currency,current.reservedMinor)}</dd></div>
        <div><dt>Scheduled through current month, unreserved</dt><dd>{amount(currency,current.dueMinor)}</dd></div>
      </dl><small className="muted">Monitoring amounts may overlap; reservations are not posted repayments.</small></section>
      <SectionTable title="Department loan portfolio" rows={departments} columns={[depColumn,numberColumn(['fundedCount','Loans']),...portfolioColumns]} action={action}/>
    </div>
    <div className="analytics-bottom-grid">
      <SectionTable title="Funded status" rows={statuses.map(r=>({...r,label:r.label[0].toUpperCase()+r.label.slice(1)}))} columns={[{key:'label',header:'Status',render:r=><DrillLabel kind="status" value={r.id}>{r.label}</DrillLabel>},numberColumn(['fundedCount','Loans']),...portfolioColumns.slice(0,4)]}/>
      <SectionTable title="Loan types" rows={types} columns={[typeColumn,numberColumn(['fundedCount','Loans']),...portfolioColumns]}/>
    </div>
    <small className="muted analytics-basis">Current funded loans only; unapproved and undisbursed applications are excluded. Outstanding principal is posted disbursement less direct and paid-payroll repayments. Prior-month overdue follows the current active-loan schedule; paused loans are excluded from overdue/due monitoring. Approved unpaid payroll reservations are not principal reductions. Department grouping uses current employee assignments. The funded loan report uses the same department, type and status filters and includes all currencies.</small>
  </>;
}
const loanFlowSeries=[['disbursedMinor','Disbursed'],['directMinor','Direct repayments'],['payrollMinor','Payroll repayments']];
const flowColumns=[['openingMinor','Opening principal'],...loanFlowSeries,['repaidMinor','Total repaid'],['netMinor','Net change'],['closingMinor','Closing principal']].map(moneyColumn);
function LoanLedger({data,dataset}){
  const {current,comparison,currency,departments,types,trend}=dataset;
  const cmp=data.comparisonRange?[{key:'change',header:'Closing change',align:'num',render:r=>totalsComparison(r,r.comparison,'closingMinor')}]:[];
  return <>
    <MoneyCards currency={currency} current={current} comparison={comparison} comparisonRange={data.comparisonRange}
      definitions={[[ 'disbursedMinor','Disbursements'],['directMinor','Direct repayments'],['payrollMinor','Payroll repayments'],['closingMinor','Closing outstanding']]}/>
    <div className="row between analytics-context"><span className="muted">Opening principal: <strong>{amount(currency,current.openingMinor)}</strong></span>
      <span className="muted">Net principal change: <strong>{amount(currency,current.netMinor)}</strong></span></div>
    <div className="analytics-top-grid">
      <MoneyTrend title="Monthly disbursements and repayments" trend={trend} series={loanFlowSeries} currency={currency} grouped/>
      <MoneyTrend title="Closing principal by month" trend={trend} series={[[ 'closingMinor','Closing principal']]} currency={currency}/>
    </div>
    <div className="analytics-bottom-grid">
      <MoneyComposition title="Repayment channels" current={current} series={loanFlowSeries.slice(1)} total={current.repaidMinor} currency={currency}/>
      <SectionTable title="Department principal movement" rows={departments} columns={[depColumn,...flowColumns,...cmp]}/>
    </div>
    <SectionTable title="Loan type movement" rows={types} columns={[typeColumn,...flowColumns,...cmp]}/>
    <small className="muted analytics-basis">Posted transaction dates only, including the actual payroll payment date. Opening principal uses all prior posted transactions; closing principal adds this period’s disbursements and subtracts repayments. Draft/approved unpaid reservations and loan-fund settlement transfers are excluded. Historical amounts use current department assignments. Months with no posted activity show zero movements; the closing balance carries forward. The current month may be incomplete.</small>
  </>;
}
const liabilityKinds=[['tax','Income tax'],['pension','Pension (employee + employer)'],['loan','Staff loan fund']];
function Liabilities({dataset,dirty,onReport}){
  const {current,comparison,comparisonRange,currency,trend,periods}=dataset;
  const categories=liabilityKinds.map(([key,label])=>({id:key,label,dueMinor:current[key+'DueMinor'],settledMinor:current[key+'SettledMinor'],outstandingMinor:current[key+'OutstandingMinor']}));
  const settlementColumns=[...[[ 'dueMinor','Due'],['settledMinor','Transferred'],['outstandingMinor','Outstanding']].map(moneyColumn),
    {key:'coverage',header:'Transferred share',align:'num',render:r=>sharePercent(r.settledMinor,r.dueMinor)}];
  return <>
    <MoneyCards currency={currency} current={current} comparison={comparison} comparisonRange={comparisonRange}
      definitions={[[ 'dueMinor','Total payable'],['settledMinor','Recorded transfers'],['outstandingMinor','Outstanding payable'],['coverage','Transferred share','settledMinor','dueMinor']]}/>
    <div className="analytics-top-grid">
      <MoneyTrend title="Settlement status by payroll month" trend={trend} series={[[ 'settledMinor','Transferred'],['outstandingMinor','Outstanding']]} currency={currency}/>
      <MoneyComposition title="Outstanding by liability" current={current} series={liabilityKinds.map(([key,label])=>[key+'OutstandingMinor',label])} total={current.outstandingMinor} currency={currency}/>
    </div>
    <SectionTable title="Settlement liabilities" rows={categories} columns={[{key:'label',header:'Liability'},...settlementColumns]}/>
    <SectionTable title="Payroll month balances" rows={periods} columns={[
      {key:'month',header:'Payroll month',render:r=><DrillLabel kind="month" value={r.month}>{monthLabel(r.month)}</DrillLabel>},{key:'paidOn',header:'Payroll paid on'},...settlementColumns,
      {key:'taxOutstandingMinor',header:'Tax outstanding',align:'num',render:r=>minorMoney(r.taxOutstandingMinor)},
      {key:'pensionOutstandingMinor',header:'Pension outstanding',align:'num',render:r=>minorMoney(r.pensionOutstandingMinor)},
      {key:'loanOutstandingMinor',header:'Loan fund outstanding',align:'num',render:r=>minorMoney(r.loanOutstandingMinor)},
      {key:'details',header:'Details',render:r=><Button size="sm" disabled={dirty} onClick={()=>onReport({month:r.month},'settlement-balances')}>View balance</Button>}]}/>
    <small className="muted analytics-basis">Company-wide paid payroll cohorts, grouped by payroll month with current recorded transfers (even transfers recorded in later months). Pension includes employee and employer contributions. Income tax and staff-loan liabilities match the settlement register. Missing paid payroll months are not zero liabilities. Loan-fund transfers remit deductions already recorded in the loan ledger; they do not reduce employee principal again. No statutory overdue deadline is inferred.</small>
  </>;
}
const transferSeries=[['taxMinor','Income tax'],['pensionMinor','Pension'],['loanFundMinor','Staff loan fund']];
function Transfers({dataset,dirty,onReport}){
  const {current,comparison,comparisonRange,currency,trend,periods}=dataset;
  const columns=[...transferSeries.map(moneyColumn),moneyColumn(['transferredMinor','Total transferred']),numberColumn(['paymentCount','Payments'])];
  return <>
    <MoneyCards currency={currency} current={current} comparison={comparison} comparisonRange={comparisonRange}
      definitions={[[ 'transferredMinor','Actual transfers'],...transferSeries]}/>
    <div className="analytics-top-grid">
      <MoneyTrend title="Transfers by actual payment month" trend={trend} series={transferSeries} currency={currency}/>
      <MoneyComposition title="Transfer composition" current={current} series={transferSeries} total={current.transferredMinor} currency={currency}/>
    </div>
    <SectionTable title="Transfers by original payroll month" rows={periods} columns={[
      {key:'month',header:'Payroll month',render:r=>monthLabel(r.month)},...columns,
      {key:'details',header:'Details',render:r=><Button size="sm" disabled={dirty} onClick={()=>onReport({month:r.month,kind:''},'settlement-payments')}>All month payments</Button>}]}/>
    <SectionTable title="Monthly transfer amounts" rows={trend.map(r=>({id:r.month,month:r.month,...r.totals}))}
      columns={[{key:'month',header:'Payment month',render:r=><DrillLabel kind="month" value={r.month}>{monthLabel(r.month)}</DrillLabel>},...columns]}/>
    <small className="muted analytics-basis">Company-wide recorded settlement payments by actual payment date, including transfers against earlier payroll months. Currency follows the originating payroll snapshot. The payment-history action shows all payments for the chosen payroll month, without limiting payment dates. Loan-fund transfers are separate remittances, not a second loan repayment. The current month may be incomplete.</small>
  </>;
}
export function LoanSettlementResults({analysisId,data,dataset,dirty,onCurrency,onReport}){
  return <>
    <div className="row between analytics-context">
      <span className="muted">{data.fromMonth?<>{analysisId==='settlement-liabilities'?'Payroll period':'Selected period'} · <strong>{monthLabel(data.fromMonth,true)} – {monthLabel(data.toMonth,true)}</strong> · </>:null}As of {data.asOf}</span>
      {data.datasets.length>1?<Field label="Currency" as="select" value={dataset.key} options={data.datasets.map(d=>({value:d.key,label:labelCurrency(d)}))} onChange={e=>onCurrency(e.target.value)}/>
        :<span className="muted">{labelCurrency(dataset)}</span>}
    </div>
    {analysisId==='loan-portfolio'?<Portfolio {...{data,dataset,dirty,onReport}}/>:analysisId==='loan-ledger'?<LoanLedger {...{data,dataset}}/>
      :analysisId==='settlement-liabilities'?<Liabilities {...{dataset,dirty,onReport}}/>:<Transfers {...{dataset,dirty,onReport}}/>}
    {!dataset.currency&&<small className="muted">Currency was not recorded in the originating payroll. It remains isolated by payroll month and is not compared or combined with other amounts.</small>}
  </>;
}
