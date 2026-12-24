import Button from '../components/Button.jsx';
import {DrillLabel} from './AnalyticsAdvanced.jsx';
import {MoneyCards,MoneyTrend,SectionTable} from './LoanSettlementAnalytics.jsx';
import {minorMoney,compactMoney,chartPercent} from './analyticsView.js';
import {reportPeriodRange} from './reportPeriod.js';

const count=value=>Number(value).toLocaleString('en-US');
const money=([key,header])=>({key,header,align:'num',render:r=>minorMoney(r[key])});
const number=([key,header])=>({key,header,align:'num',render:r=>count(r[key])});
const dimColumn=(kind,header)=>({key:'name',header,render:r=><DrillLabel kind={kind} value={kind==='department'?r.departmentId:r.id}>{r.departmentName??r.label}</DrillLabel>});
const snapshotColumns=[number(['approvedCount','Approved trips']),money(['approvedMinor','Approved estimate']),money(['openAdvanceMinor','Open advances']),money(['additionalDueMinor','Additional due']),money(['refundDueMinor','Refund due']),money(['settledEntitlementMinor','Confirmed entitlement'])];
const flowColumns=[number(['settledCount','Confirmed trips']),...[
  ['advanceMinor','Advances paid'],['additionalPaidMinor','Additional paid'],['refundReceivedMinor','Refunds received'],['netCashMinor','Net cash outflow'],['settledEntitlementMinor','Confirmed entitlement']
].map(money)];
const selected=data=>({departmentId:data.departmentId??'',travelType:data.travelType??'',destination:data.destination??''});
function RankedBars({title,rows,kind,metric,total,currency}){
  const visible=rows.slice(0,8),max=visible.reduce((m,r)=>BigInt(r[metric])>m?BigInt(r[metric]):m,0n);
  return <section className="card analytics-chart analytics-departments"><h2>{title}</h2>
    <div className="analytics-department-bars">{visible.map(r=><div className="analytics-department-row" key={r.id}>
      <DrillLabel kind={kind} value={kind==='department'?r.departmentId:r.id}>{r.departmentName??r.label}</DrillLabel>
      <div className="analytics-horizontal-track" aria-hidden="true"><div style={{width:`${chartPercent(r[metric],max)}%`}}/></div>
      <strong title={minorMoney(r[metric])}>{compactMoney(r[metric])}</strong>
    </div>)}</div>
    {rows.length>visible.length&&<small className="muted">Top {visible.length} of {rows.length}</small>}
    <div className="analytics-department-total"><strong>Total</strong><strong title={currency+' '+minorMoney(total)}>{currency} {compactMoney(total)}</strong></div>
  </section>;
}
function Portfolio({data,dataset,dirty,onReport}){
  const {current,currency,departments,destinations,types,statuses}=dataset;
  const action=<Button size="sm" disabled={dirty} onClick={()=>onReport({...selected(data),from:'',to:'',status:'approved',settlementStatus:data.settlementStatus??''},'per-diem-register')}>View travel register</Button>;
  return <>
    <MoneyCards currency={currency} current={current} definitions={[
      ['openAdvanceMinor','Open advances'],['additionalDueMinor','Additional payment due'],['refundDueMinor','Refund due'],['settledEntitlementMinor','Confirmed entitlement']]}/>
    <div className="card row between analytics-context">
      <span>Approved trips: <strong>{count(current.approvedCount)}</strong></span>
      <span>Unreconciled: <strong>{count(current.unreconciledCount)}</strong></span>
      <span>Awaiting confirmation: <strong>{count(current.pendingSettlementCount)}</strong></span>
      <span>Settled: <strong>{count(current.settledCount)}</strong></span>
    </div>
    <div className="analytics-top-grid">
      <RankedBars title="Open advances by department" rows={departments} kind="department" metric="openAdvanceMinor" total={current.openAdvanceMinor} currency={currency}/>
      <RankedBars title="Open advances by destination" rows={destinations} kind="destination" metric="openAdvanceMinor" total={current.openAdvanceMinor} currency={currency}/>
    </div>
    <SectionTable title="Department settlement monitoring" rows={departments} columns={[dimColumn('department','Department'),...snapshotColumns]} action={action}/>
    <SectionTable title="Destination settlement monitoring" rows={destinations} columns={[dimColumn('destination','Destination'),...snapshotColumns]}/>
    <SectionTable title="Settlement status" rows={statuses} columns={[dimColumn('settlementStatus','Status'),...snapshotColumns]}/>
    <SectionTable title="Travel type" rows={types} columns={[dimColumn('travelType','Travel type'),...snapshotColumns]}/>
    <small className="muted analytics-basis">Current approved travel requests, as of {data.asOf}. Open advances include paid advances on trips not yet confirmed; pending additional payments and refunds are not actual cash movements. Confirmed entitlement is the final approved travel cost, not an additional payment. Department groupings use current employee assignments; destination is saved on the trip.</small>
  </>;
}
function Expenditure({data,dataset,dirty,onReport}){
  const {current,comparison,currency,departments,destinations,types,trend}=dataset;
  const range={from:data.fromMonth+'-01',to:reportPeriodRange('monthly',data.toMonth).to};
  const action=<Button size="sm" disabled={dirty} onClick={()=>onReport({...selected(data),...range},'per-diem-activity')}>View activity report</Button>;
  return <>
    <MoneyCards currency={currency} current={current} comparison={comparison} comparisonRange={data.comparisonRange} definitions={[
      ['settledEntitlementMinor','Confirmed entitlement'],['cashPaidMinor','Cash paid'],['refundReceivedMinor','Refunds received'],['netCashMinor','Net cash outflow']]}/>
    <div className="analytics-top-grid">
      <MoneyTrend title="Monthly cash payments and refunds" trend={trend} series={[[ 'cashPaidMinor','Cash paid'],['refundReceivedMinor','Refunds received']]} currency={currency} grouped/>
      <MoneyTrend title="Monthly confirmed entitlement" trend={trend} series={[[ 'settledEntitlementMinor','Confirmed entitlement']]} currency={currency}/>
    </div>
    <div className="analytics-top-grid">
      <RankedBars title="Confirmed entitlement by department" rows={departments} kind="department" metric="settledEntitlementMinor" total={current.settledEntitlementMinor} currency={currency}/>
      <RankedBars title="Confirmed entitlement by destination" rows={destinations} kind="destination" metric="settledEntitlementMinor" total={current.settledEntitlementMinor} currency={currency}/>
    </div>
    <SectionTable title="Department expenditure (ETB)" rows={departments} columns={[dimColumn('department','Department'),...flowColumns]} action={action}/>
    <SectionTable title="Destination expenditure (ETB)" rows={destinations} columns={[dimColumn('destination','Destination'),...flowColumns]}/>
    <SectionTable title="Travel type expenditure (ETB)" rows={types} columns={[dimColumn('travelType','Travel type'),...flowColumns]}/>
    <small className="muted analytics-basis">Cash activity follows recorded advance, additional payment and refund dates. Confirmed entitlement follows the company-local settlement confirmation date and is not counted again as cash. Net cash outflow is paid amounts less refunds received. Pending estimates and unconfirmed settlements are excluded from expenditure. Department groupings use current employee assignments; the destination is saved on the trip. No payroll adjustments are made. The current month may be incomplete.</small>
  </>;
}
export function PerDiemAnalyticsResults(props){
  return props.analysisId==='per-diem-portfolio'?<Portfolio {...props}/>:<Expenditure {...props}/>;
}
