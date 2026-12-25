import { ErrorState } from '../components/FeedbackState.jsx';
import { PageHeading, PageToolbar } from '../components/PageLayout.jsx';
import {usePageRefresh} from '../api/pageRefresh.jsx';
import Skeleton from '../components/Skeleton.jsx';
import {usePermission} from '../api/auth.jsx';
import { useEffect,useState } from 'react';
import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';
import { useToast } from '../components/Toast.jsx';
import { get,post } from '../api/client.js';
import { formatMoney } from '../api/money.js';
import { payable,paymentPayload,settlementLabel,isPeriodSettled,LOAN_FUND_KIND } from './settlementView.js';
const SIZE=12,DETAIL_SIZE=20;
function useList(path,params,reload){
  const pageRefresh = usePageRefresh();
  const [data,setData]=useState({items:[],total:0,summary:[],loading:true,error:''});
  const query=JSON.stringify(params);
  useEffect(()=>{
    if(!path){setData({items:[],total:0,summary:[],loading:false,error:''});return undefined;}
    const ctrl=new AbortController();setData(d=>({...d,loading:true,error:''}));
    get(path,JSON.parse(query),{signal:ctrl.signal}).then(r=>{if(!ctrl.signal.aborted)setData({...r,loading:false,error:''});})
      .catch(e=>{if(!ctrl.signal.aborted)setData({items:[],total:0,summary:[],loading:false,error:e.message});});
    return()=>ctrl.abort();
  },[path,query,reload, pageRefresh]);return data;
}
export default function Settlements(){
  const linkedId=positiveId(new URLSearchParams(useLocation().search).get('loanFundPeriodId'));
  const [page,setPage]=useState(1),[view,setView]=useState(()=>linkedId?'loans':'unsettled'),[reload,setReload]=useState(0),
    [selected,setSelected]=useState(()=>linkedId?{period:{id:linkedId},kind:LOAN_FUND_KIND}:null);
  const data=useList('/settlements',{page,pageSize:SIZE,view},reload),refresh=()=>setReload(n=>n+1);
  const money=(key,header)=>({key,header,align:'num',render:r=>formatMoney(r[key])});
  const balance=(kind,key,header)=>({key,header,align:'num',render:r=><button type="button" className="salary-cell" onClick={()=>setSelected({period:r,kind})} aria-label={`View ${settlementLabel(kind)} payable for ${r.month}`}>{formatMoney(r[key])}</button>});
  return <section className="stack settlements-page">
    <PageHeading title="Settlements"/>
    <PageToolbar label="Settlement filters"><Field as="select" hideLabel label="Settlement view" value={view} options={[{value:'unsettled',label:'Unsettled months'},{value:'all',label:'All paid payroll months'},{value:'loans',label:'Staff loan fund months'}]} onChange={e=>{setView(e.target.value);setPage(1);}} /></PageToolbar>
    {!data.loading&&!data.error&&data.summary?.length>0&&<div className="settlement-summary-grid">{data.summary.map(s=><div className="card settlement-currency" key={s.currency||'currency'}><strong>Outstanding · {s.currency||'Currency not recorded'}</strong><dl className="settlement-totals"><div><dt>Income tax</dt><dd>{formatMoney(s.incomeTaxBalanceMinor)}</dd></div><div><dt>Pension</dt><dd>{formatMoney(s.pensionBalanceMinor)}</dd></div><div><dt>Staff loan fund</dt><dd>{formatMoney(s.staffLoanBalanceMinor)}</dd></div></dl></div>)}</div>}
    <Table caption="Monthly tax, pension and staff loan fund payables" columns={[
      {key:'month',header:'Month'},{key:'currency',header:'Currency'},
      money('incomeTaxMinor','Income tax due'),money('incomeTaxSettledMinor','Tax settled'),balance('income_tax','incomeTaxBalanceMinor','Tax outstanding'),
      money('pensionMinor','Pension due'),money('pensionSettledMinor','Pension settled'),balance('pension','pensionBalanceMinor','Pension outstanding'),
      money('staffLoanRepaymentMinor','Loan fund due'),money('staffLoanSettledMinor','Loan fund settled'),balance(LOAN_FUND_KIND,'staffLoanBalanceMinor','Loan fund outstanding'),
      {key:'status',header:'Status',render:r=><Badge tone={isPeriodSettled(r)?'ok':'warn'}>{isPeriodSettled(r)?'Settled':'Unsettled'}</Badge>},
    ]} rows={data.items} loading={data.loading} error={data.error} onRetry={refresh} empty={view==='unsettled'?'No outstanding payables from paid payrolls':view==='loans'?'No paid payrolls with staff loan deductions':'No paid payrolls yet'} />
    <Pager page={page} pageSize={SIZE} total={data.total} onPage={setPage} loading={data.loading} error={data.error} />
    {selected&&<SettlementDetails key={`${selected.period.id}-${selected.kind}`} {...selected} onClose={()=>setSelected(null)} onRecorded={()=>{setPage(1);refresh();}} />}
  </section>;
}
function SettlementDetails({period,kind,onClose,onRecorded}){
  const pageRefresh = usePageRefresh();
  const canManage=usePermission('settlements.manage'),canReadPayroll=usePermission('payroll.read');
  const loanFund=kind===LOAN_FUND_KIND;
  const [detailTab,setDetailTab]=useState(canReadPayroll?'employees':'history');
  const [current,setCurrent]=useState(null),[error,setError]=useState(''),[reload,setReload]=useState(0),[page,setPage]=useState(1),[historyPage,setHistoryPage]=useState(1),[recording,setRecording]=useState(false),[busy,setBusy]=useState(false);
  const employees=useList(canReadPayroll?(loanFund?`/settlements/${period.id}/loan-repayments`:`/payroll/periods/${period.id}/entries`):null,{page,pageSize:DETAIL_SIZE},reload);
  const history=useList(`/settlements/${period.id}/payments`,{kind,page:historyPage,pageSize:DETAIL_SIZE},reload);
  const refresh=()=>setReload(n=>n+1);
  useEffect(()=>{
    const ctrl=new AbortController();setCurrent(null);setError('');
    get(`/settlements/${period.id}`,{},{signal:ctrl.signal}).then(r=>{if(!ctrl.signal.aborted)setCurrent(r);}).catch(e=>{if(!ctrl.signal.aborted)setError(e.message);});
    return()=>ctrl.abort();
  },[period.id,reload, pageRefresh]);
  const label=settlementLabel(kind),amounts=current?payable(current,kind):null;
  const money=(key,header)=>({key,header,align:'num',render:r=>formatMoney(r[key])});
  const cols=[{key:'employeeCode',header:'Employee ID'},{key:'employeeName',header:'Employee'},...(loanFund?[{key:'label',header:'Loan deduction'},money('amountMinor','Deduction withheld')]:kind==='income_tax'?[money('taxableIncomeMinor','Taxable income'),money('incomeTaxMinor','Income tax withheld')]
    :[money('pensionableMinor','Pensionable salary'),money('employeePensionMinor','Employee pension'),money('employerPensionMinor','Company pension'),{key:'combined',header:'Total pension',align:'num',render:r=>formatMoney(r.employeePensionMinor+r.employerPensionMinor)}])];
  const month=current?.month??period.month;
  return <Modal open wide title={`${label} payable${month?' · '+month:''}`} onClose={()=>!busy&&onClose()} footer={<Button disabled={busy} onClick={onClose}>Close</Button>} dismissible={!busy}>
    <div className="stack settlement-details">
      {error?<ErrorState onRetry={refresh}>{error}</ErrorState>:!current?<Skeleton label="Loading balance…" />:<>
        <div className="row between settlement-meta"><span>{current.currency} · {current.employeeCount} employees · Paid {current.paidOn}</span>{canManage&&amounts.balance>0&&!recording&&<Button size="sm" variant="primary" onClick={()=>setRecording(true)}>{loanFund?'Record fund transfer':'Record payment'}</Button>}</div>
        <dl className="settlement-totals settlement-period-totals">{[['Due',amounts.due],['Settled',amounts.paid],['Outstanding',amounts.balance]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{formatMoney(value)}</dd></div>)}</dl>
        {loanFund&&<small className="muted">Only loan deductions from paid payroll are payable to the fund. Recording a transfer settles this payable; employee loan balances were already updated when payroll was paid.</small>}
        {kind==='pension'&&<small className="muted">Employee: {formatMoney(current.employeePensionMinor)} · Company: {formatMoney(current.companyPensionMinor)}</small>}
        {canManage&&recording&&<PaymentForm period={current} kind={kind} balance={amounts.balance} onBusy={setBusy} onConflict={()=>{setRecording(false);refresh();onRecorded();}} onCancel={()=>setRecording(false)} onSaved={()=>{setRecording(false);setDetailTab('history');setHistoryPage(1);refresh();onRecorded();}} />}
      </>}
      <div className="row" role="group" aria-label="Settlement details">{canReadPayroll&&<Button size="sm" disabled={busy} variant={detailTab==='employees'?'primary':'default'} aria-pressed={detailTab==='employees'} onClick={()=>setDetailTab('employees')}>Employees</Button>}<Button size="sm" disabled={busy} variant={detailTab==='history'?'primary':'default'} aria-pressed={detailTab==='history'} onClick={()=>setDetailTab('history')}>{loanFund?'Fund transfers':'Payments'}</Button></div>
      {detailTab==='employees'?<><Table caption={`${label} employee breakdown`} columns={cols} rows={employees.items} loading={employees.loading} error={employees.error} onRetry={refresh} empty="No employee entries" />
      <Pager page={page} pageSize={DETAIL_SIZE} total={employees.total} onPage={setPage} loading={employees.loading} error={employees.error} disabled={busy} />
      </>:<><Table caption={`${label} settlement history`} columns={[{key:'paymentDate',header:'Payment date'},money('amountMinor','Amount'),{key:'reference',header:'Reference'},{key:'notes',header:'Notes',render:r=>r.notes?<details className="settlement-note"><summary>View notes</summary><p>{r.notes}</p></details>:'—'}, {key:'recordedBy',header:'Recorded by'}]}
        rows={history.items} loading={history.loading} error={history.error} onRetry={refresh} empty="No payments recorded" />
      <Pager page={historyPage} pageSize={DETAIL_SIZE} total={history.total} onPage={setHistoryPage} loading={history.loading} error={history.error} disabled={busy} /></>}
    </div>
  </Modal>;
}
function PaymentForm({period,kind,balance,onBusy,onConflict,onCancel,onSaved}){
  const [form,setForm]=useState({amount:formatMoney(balance),paymentDate:period.today,reference:'',notes:''}),[requestId]=useState(()=>crypto.randomUUID());
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[fields,setFields]=useState({});const toast=useToast();
  const change=key=>e=>setForm(f=>({...f,[key]:e.target.value}));
  async function submit(e){
    e.preventDefault();if(busy)return;const result=paymentPayload(form,balance,period.today,kind,requestId,period.paidOn);setFields(result.errors||{});setError('');if(result.errors)return;
    setBusy(true);onBusy(true);
    try{await post(`/settlements/${period.id}/payments`,result.value);toast.success(kind===LOAN_FUND_KIND?'Loan fund transfer recorded':'Settlement payment recorded');onSaved();}
    catch(e){if(e.code==='approval_pending'){toast.success(e.message);onSaved();}else if(e.status===409){toast.error(e.message);onConflict();}else{setError(e.message);setFields(e.fields||{});}}finally{setBusy(false);onBusy(false);}
  }
  return <form className="stack settlement-payment" onSubmit={submit}>
    <h3>{kind===LOAN_FUND_KIND?'Record staff loan fund transfer':`Record ${settlementLabel(kind).toLowerCase()} payment`}</h3>
    {error&&<p role="alert" className="form-error">{error}</p>}
    <div className="form-grid"><Field label={`Amount (${period.currency})`} inputMode="decimal" value={form.amount} onChange={change('amount')} disabled={busy} error={fields.amount||fields.amountMinor} required />
    <Field label="Payment date" type="date" min={kind===LOAN_FUND_KIND?period.paidOn:undefined} max={period.today} value={form.paymentDate} onChange={change('paymentDate')} disabled={busy} error={fields.paymentDate} required />
    <Field className="full" label="Payment reference" value={form.reference} onChange={change('reference')} maxLength={120} disabled={busy} error={fields.reference} required />
    <Field as="textarea" className="full" rows={2} label="Notes (optional)" value={form.notes} onChange={change('notes')} maxLength={1000} disabled={busy} error={fields.notes} /></div>
    <small className="muted">{kind===LOAN_FUND_KIND?'Record a confirmed transfer to the staff loan fund. This does not post another employee repayment.':'Record an existing payment.'} Saved records cannot be edited or deleted.</small>
    <div className="row end"><Button size="sm" disabled={busy} onClick={onCancel}>Cancel</Button><Button size="sm" variant="primary" type="submit" busy={busy}>{kind===LOAN_FUND_KIND?'Save transfer':'Save payment'}</Button></div>
  </form>;
}
