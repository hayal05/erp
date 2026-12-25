import {useState} from 'react';
import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import {Plus} from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import FormSection from '../components/FormSection.jsx';
import Modal from '../components/Modal.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';
import {PageHeading,PageToolbar,SectionTabs} from '../components/PageLayout.jsx';
import {EmptyState} from '../components/FeedbackState.jsx';
import {usePermission} from '../api/auth.jsx';
import {useToast} from '../components/Toast.jsx';
import {post,patch} from '../api/client.js';
import {useResource,ResourceState} from './payrollResource.jsx';
import {travelOptions,statusOptions,travelLabel,statusLabel,statusTone,moneyText,formatPerDiemTotal,draftForm,updateTripDate,parseDraft,rateForm,parseRateForm,paymentOptions,paymentMethods,paymentLabel,paymentMethodLabel,advanceForm,parseAdvance,settlementOptions,settlementLabel,balanceLabel,reconciliationForm,updateActualTripDate,parseReconciliation,settlementForm,parseSettlement} from './perDiemForm.js';

const PATH='/per-diem',PAGE=20;
const money=n=>'ETB '+moneyText(n);
const errorText=e=>Object.values(e.fields??{})[0]||e.message;
const Status=({value})=><Badge tone={statusTone(value)}>{statusLabel(value)}</Badge>;
const PaymentStatus=({value})=><Badge tone={value==='recorded'?'ok':value==='awaiting'?'warn':'neutral'}>{paymentLabel(value)}</Badge>;
const SettlementStatus=({value})=><Badge tone={value==='settled'?'ok':value==='pending'?'warn':'neutral'}>{settlementLabel(value)}</Badge>;
const amountValue=n=>n==null?'—':moneyText(n);
function Balance({minor}){
  return minor==null?'—':<>{moneyText(Math.abs(minor))}<small className="muted block">{balanceLabel(minor)}</small></>;
}
function Summary({summary,loading,settlementView=false}){
  const s=summary??{};
  const totals=settlementView?[
    ['Unreconciled',s.unreconciled],['Awaiting confirmation',s.pendingSettlement],['Settled',s.settled],
    ['Additional due (ETB)',s.additionalDueMinor==null?null:formatPerDiemTotal(s.additionalDueMinor)],
    ['Refund due (ETB)',s.refundDueMinor==null?null:formatPerDiemTotal(s.refundDueMinor)],
    ['Settled entitlement (ETB)',s.settledTotalMinor==null?null:formatPerDiemTotal(s.settledTotalMinor)]
  ]:[['Travel requests',s.total],['Drafts',s.drafts],['Pending approval',s.pending],['Requested (ETB)',s.requestedMinor==null?null:formatPerDiemTotal(s.requestedMinor)],['Awaiting advance',s.awaitingPayment],['Advances (ETB)',s.advancedMinor==null?null:formatPerDiemTotal(s.advancedMinor)]];
  return <div className="per-diem-summary" aria-label={settlementView?'Summary for filtered per diem settlements':'Summary for filtered per diem requests'} aria-busy={loading||undefined}>
    {totals.map(([label,value])=>
      <div className="card per-diem-metric" key={label}><small className="muted">{label}</small><strong>{loading?'—':value??'—'}</strong></div>)}
  </div>;
}
export default function PerDiem(){
  const query=new URLSearchParams(useLocation().search),linkedId=positiveId(query.get('perDiemId'));
  const [tab,setTab]=useState(()=>linkedId&&query.get('view')==='settlements'?'settlements':'requests');
  const [initialId,setInitialId]=useState(linkedId);
  const changeTab=value=>{if(value!==tab){setInitialId(null);setTab(value);}};
  return <section className="stack per-diem-page">
    <PageHeading title="Per Diem Management" actions={<SectionTabs label="Per diem sections" items={[[ 'requests','Travel requests' ],[ 'settlements','Settlements' ],[ 'rates','Per diem rates' ]]} value={tab} onChange={changeTab}/>}/>
    {tab==='rates'?<Rates/>:<Requests key={tab} settlementView={tab==='settlements'} initialId={initialId}/>}
  </section>;
}
function Requests({settlementView=false,initialId=null}){
  const manage=usePermission('per_diem.manage'),employeeRead=usePermission('employees.read');
  const [page,setPage]=useState(1),[search,setSearch]=useState(''),[travelType,setTravelType]=useState(''),[status,setStatus]=useState(''),[paymentStatus,setPaymentStatus]=useState(''),[settlementStatus,setSettlementStatus]=useState(''),[dialog,setDialog]=useState(()=>initialId?{kind:'detail',id:initialId}:null);
  const list=useResource(PATH,{page,pageSize:PAGE,search,travelType,status:settlementView?'approved':status,paymentStatus,settlementStatus});
  const columns=[
    {key:'requestCode',header:'Request ID',render:r=><strong className="nowrap">{r.requestCode}</strong>},
    {key:'employeeCode',header:'Employee ID',className:'nowrap'},
    {key:'employeeName',header:'Employee',render:r=><strong>{r.employeeName}</strong>},
    {key:'departmentName',header:'Department',render:r=>r.departmentName||'—'},
    {key:'positionName',header:'Position',render:r=>r.positionName||r.jobTitle||'—'},
    {key:'travelType',header:'Travel type',render:r=>travelLabel(r.travelType)},
    {key:'destination',header:'Destination'},
    ...(settlementView?[
      {key:'actualReturnDate',header:'Actual return',className:'nowrap',render:r=>r.actualReturnDate||'—'},
      {key:'actualEligibleDays',header:'Actual days',align:'num',render:r=>r.actualEligibleDays??'—'},
      {key:'totalMinor',header:'Approved (ETB)',align:'num',render:r=>moneyText(r.totalMinor)},
      {key:'advanceMinor',header:'Advance (ETB)',align:'num',render:r=>moneyText(r.advanceMinor)},
      {key:'actualTotalMinor',header:'Actual (ETB)',align:'num',render:r=>amountValue(r.actualTotalMinor)},
      {key:'balanceMinor',header:'Final balance (ETB)',align:'num',render:r=><Balance minor={r.balanceMinor}/>},
      {key:'settlementStatus',header:'Settlement',render:r=><SettlementStatus value={r.settlementStatus}/>},
      {key:'settlementDate',header:'Settlement date',className:'nowrap',render:r=>r.settlementDate||'—'}
    ]:[
    {key:'departureDate',header:'Departure',className:'nowrap'},
    {key:'returnDate',header:'Return',className:'nowrap'},
    {key:'eligibleDays',header:'Days',align:'num'},
    {key:'dailyRateMinor',header:'Daily rate (ETB)',align:'num',render:r=><>{moneyText(r.dailyRateMinor)}{r.dailyRateMinor!==r.configuredRateMinor&&<small className="muted block">Override</small>}</>},
    {key:'totalMinor',header:'Total (ETB)',align:'num',render:r=>moneyText(r.totalMinor)},
    {key:'status',header:'Status',render:r=><Status value={r.status}/>},
    {key:'paymentStatus',header:'Payment',render:r=><PaymentStatus value={r.paymentStatus}/>},
    {key:'advanceMinor',header:'Advance (ETB)',align:'num',render:r=>r.advanceMinor?moneyText(r.advanceMinor):'—'},
    {key:'advancePaidOn',header:'Payment date',className:'nowrap',render:r=>r.advancePaidOn||'—'},
    {key:'settlementStatus',header:'Settlement',render:r=><SettlementStatus value={r.settlementStatus}/>}]),
    {key:'actions',align:'action',header:<span className="sr-only">Actions</span>,render:r=><Button size="sm" onClick={()=>setDialog({kind:'detail',id:r.id})}>View</Button>}
  ];
  function saved(request){list.reload();setPage(1);setDialog({kind:'detail',id:request.id});}
  return <div className={`stack per-diem-register${settlementView?' per-diem-settlements':''}`}>
    <Summary summary={list.error?null:list.data?.summary} loading={list.loading} settlementView={settlementView}/>
    <PageToolbar label={settlementView?'Per diem settlement filters and actions':'Per diem request filters and actions'}>
      <Field label="Search per diem requests" type="search" placeholder="Request ID, employee ID, name or destination" value={search} maxLength={160} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      <Field as="select" hideLabel label="Travel type" options={travelOptions} placeholder="All travel types" value={travelType} onChange={e=>{setTravelType(e.target.value);setPage(1);}}/>
      {!settlementView&&<Field as="select" hideLabel label="Status" options={statusOptions} placeholder="All statuses" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}/>}
      {!settlementView&&<Field as="select" hideLabel label="Payment status" options={paymentOptions} placeholder="All payments" value={paymentStatus} onChange={e=>{setPaymentStatus(e.target.value);setPage(1);}}/>}
      {settlementView&&<Field as="select" hideLabel label="Settlement status" options={settlementOptions} placeholder="All settlement states" value={settlementStatus} onChange={e=>{setSettlementStatus(e.target.value);setPage(1);}}/>}
      {!settlementView&&manage&&employeeRead&&<Button variant="primary" size="sm" onClick={()=>setDialog({kind:'new'})}><Plus size={16}/> New request</Button>}
    </PageToolbar>
    <Table caption={settlementView?"Per diem settlements":"Per diem travel requests"} columns={columns} rows={list.data?.items??[]} loading={list.loading} error={list.error} onRetry={list.reload} empty={settlementView?"No approved per diem requests found.":"No per diem requests found."}/>
    <Pager page={page} pageSize={PAGE} total={list.data?.total??0} onPage={setPage} loading={list.loading} error={list.error}/>
    {dialog?.kind==='new'&&<DraftEditor onClose={()=>setDialog(null)} onSaved={saved}/>}
    {dialog?.kind==='edit'&&<DraftEditor key={dialog.request.id} request={dialog.request} onClose={()=>setDialog({kind:'detail',id:dialog.request.id})} onSaved={saved}/>}
    {dialog?.kind==='detail'&&<RequestDetail key={dialog.id} id={dialog.id} onClose={()=>setDialog(null)} onEdit={request=>setDialog({kind:'edit',request})} onAction={(action,request)=>setDialog({kind:'workflow',action,request})}/>}
    {dialog?.kind==='workflow'&&(dialog.action==='reconcile'||dialog.action==='settle'?
      <SettlementDialog action={dialog.action} request={dialog.request} onClose={()=>setDialog({kind:'detail',id:dialog.request.id})} onSaved={saved}/>:
      <WorkflowDialog action={dialog.action} request={dialog.request} onClose={()=>setDialog({kind:'detail',id:dialog.request.id})} onSaved={saved}/>)}
  </div>;
}
function Matches({kind,search,page,onPage,onChoose,disabled}){
  const isEmployee=kind==='employee';
  const result=useResource(PATH+(isEmployee?'/employees':'/rates'),{search,page,pageSize:PAGE,...(isEmployee?{}:{activeOnly:true})});
  if(result.loading||result.error)return <ResourceState {...result} onRetry={result.reload}/>;
  const items=result.data?.items??[];
  return <>{items.length?<Field as="select" label={isEmployee?'Matching employees':'Matching rates'} placeholder={isEmployee?'Select employee':'Select destination rate'} value="" disabled={disabled}
    options={items.map(e=>({value:e.id,label:isEmployee?[e.employeeCode,e.employeeName,e.departmentName,e.positionName||e.jobTitle].filter(Boolean).join(' · '):[e.destination,travelLabel(e.travelType),money(e.dailyRateMinor)+'/day'].join(' · ')}))}
    onChange={e=>{const found=items.find(i=>String(i.id)===e.target.value);if(found)onChoose(found);}}/>:
    <EmptyState>{isEmployee?'No active employees match this search.':'No active rates found. Configure a destination rate in the Per diem rates tab.'}</EmptyState>}
    {(result.data?.total>PAGE||page>1)&&<Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={onPage} disabled={disabled}/>}</>;
}
function Picker({kind,item,onChoose,disabled,error,locked=false}){
  const [search,setSearch]=useState(''),[page,setPage]=useState(1);
  const isEmployee=kind==='employee';
  return <div className="stack">
    {item?<div className="card row between wrap"><div><strong>{isEmployee?item.employeeName:item.destination}</strong>
      <small className="muted block">{isEmployee?[item.employeeCode,item.departmentName,item.positionName||item.jobTitle].filter(Boolean).join(' · '):travelLabel(item.travelType)+' · '+money(item.dailyRateMinor)+'/day · Rate v'+item.version}</small></div>
      {!locked&&<Button size="sm" disabled={disabled} onClick={()=>{onChoose(null);setSearch('');setPage(1);}}>Change</Button>}</div>:<>
      <Field label={isEmployee?'Search employee ID or name':'Search destination rates'} type="search" placeholder={isEmployee?'Search employee ID or name':'Search destination rates'} value={search} maxLength={isEmployee?120:160} disabled={disabled} error={error} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      {(!isEmployee||search.trim())&&<Matches key={JSON.stringify([search.trim(),page])} kind={kind} search={search.trim()} page={page} onPage={setPage} onChoose={onChoose} disabled={disabled}/>}
    </>}
    {item&&error&&<small className="field-error" role="alert">{error}</small>}
  </div>;
}
const employeeOf=r=>r?{id:r.employeeId,employeeName:r.employeeName,employeeCode:r.employeeCode,departmentName:r.departmentName,positionName:r.positionName,jobTitle:r.jobTitle,canOverride:r.canOverride}:null;
const rateOf=r=>r?{id:r.rateId,version:r.rateVersion,destination:r.destination,travelType:r.travelType,dailyRateMinor:r.configuredRateMinor}:null;
function DraftEditor({request,onClose,onSaved}){
  const [employee,setEmployee]=useState(()=>employeeOf(request)),[rate,setRate]=useState(()=>rateOf(request));
  const [form,setForm]=useState(()=>draftForm(request)),[fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const parsed=parseDraft(form,employee,rate,request?.version??null);
  const set=(key,value)=>{setForm(f=>['departureDate','returnDate'].includes(key)?updateTripDate(f,key,value):({...f,[key]:value}));setFields({});};
  function chooseRate(value){setRate(value);setForm(f=>({...f,override:false,amount:value?moneyText(value.dailyRateMinor):'',overrideReason:''}));setFields({});}
  function chooseEmployee(value){setEmployee(value);setForm(f=>({...f,override:false,amount:rate?moneyText(rate.dailyRateMinor):'',overrideReason:''}));setFields({});}
  async function submit(e){
    e.preventDefault();if(busy)return;setFields(parsed.fields);setError('');
    if(Object.keys(parsed.fields).length)return;
    setBusy(true);
    try{onSaved(request?await patch(PATH+'/'+request.id,parsed.body):await post(PATH,parsed.body));}
    catch(e){setError(errorText(e));setFields(e.fields??{});setBusy(false);}
  }
  return <Modal wide open title={request?'Edit per diem draft':'Register travel request'} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" form="per-diem-draft" type="submit" busy={busy}>Save draft</Button>
  </>}>
    <form className="stack" noValidate id="per-diem-draft" onSubmit={submit}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <FormSection title="Employee"><Picker kind="employee" item={employee} locked={!!request} onChoose={chooseEmployee} disabled={busy} error={fields.employeeId}/></FormSection>
      <FormSection title="Destination and rate"><Picker kind="rate" item={rate} onChoose={chooseRate} disabled={busy} error={fields.rateId}/>
        {request&&rate&&rate.id===request.rateId&&rate.version===request.rateVersion&&<small className="muted">Saved rate version retained. Choose Change to select a current rate.</small>}
      </FormSection>
      <FormSection title="Travel details" grid>
        <Field label="Departure date" type="date" required value={form.departureDate} disabled={busy} error={fields.departureDate} onChange={e=>set('departureDate',e.target.value)}/>
        <Field label="Return date" type="date" required min={form.departureDate||undefined} value={form.returnDate} disabled={busy} error={fields.returnDate} onChange={e=>set('returnDate',e.target.value)}/>
        <Field label="Eligible days" type="number" min={1} step={1} required value={form.eligibleDays} disabled={busy} error={fields.eligibleDays} onChange={e=>set('eligibleDays',e.target.value)} hint="Whole days within the inclusive travel period."/>
        <Field label="Daily rate (ETB)" value={rate?moneyText(rate.dailyRateMinor):''} readOnly disabled={busy}/>
        <Field label="Travel purpose" as="textarea" className="full" rows={2} required maxLength={1000} value={form.purpose} disabled={busy} error={fields.purpose} onChange={e=>set('purpose',e.target.value)}/>
        <Field label="Remarks" as="textarea" className="full" rows={2} maxLength={1000} value={form.remarks} disabled={busy} error={fields.remarks} onChange={e=>set('remarks',e.target.value)}/>
      </FormSection>
      {rate&&(employee?.canOverride||form.override)&&<FormSection title="Rate override">
        <label className="row"><input type="checkbox" checked={form.override} disabled={busy||(!employee?.canOverride&&!form.override)} onChange={e=>{setForm(f=>({...f,override:e.target.checked,amount:moneyText(rate.dailyRateMinor),overrideReason:''}));setFields({});}}/> Use a different daily rate</label>
        {form.override&&<div className="form-grid">
          <Field label="Override daily rate (ETB)" inputMode="decimal" required value={form.amount} disabled={busy||!employee?.canOverride} error={fields.dailyRateMinor} onChange={e=>set('amount',e.target.value)}/>
          <Field label="Override reason" as="textarea" rows={2} required maxLength={1000} value={form.overrideReason} disabled={busy||!employee?.canOverride} error={fields.overrideReason} onChange={e=>set('overrideReason',e.target.value)}/>
        </div>}
        {form.override&&!employee?.canOverride&&<small className="muted">Remove the override or ask an authorized manager to edit it.</small>}
      </FormSection>}
      {parsed.quote&&<div className="card per-diem-result" aria-live="polite"><span className="muted">Total per diem · {parsed.quote.eligibleDays} days × {money(parsed.quote.dailyRateMinor)}</span><strong>{money(parsed.quote.totalMinor)}</strong></div>}
      {!form.override&&fields.dailyRateMinor&&<p className="form-error" role="alert">{fields.dailyRateMinor}</p>}
      <small className="muted">Saving a draft does not approve travel, release funds or affect payroll.</small>
    </form>
  </Modal>;
}
function RequestDetail({id,onClose,onEdit,onAction}){
  const resource=useResource(PATH+'/'+id),r=resource.data;
  const available=r&&!resource.loading&&!resource.error;
  return <Modal wide open title={r?.requestCode??'Per diem request'} onClose={onClose} footer={<>
    <Button onClick={onClose}>Close</Button>
    {available&&r.canCancel&&<Button variant="danger" onClick={()=>onAction('cancel',r)}>{r.status==='draft'?'Cancel draft':'Withdraw request'}</Button>}
    {available&&r.canReject&&<Button variant="danger" onClick={()=>onAction('reject',r)}>Reject</Button>}
    {available&&r.canEdit&&<Button onClick={()=>onEdit(r)}>Edit draft</Button>}
    {available&&r.canSubmit&&<Button variant="primary" onClick={()=>onAction('submit',r)}>Submit for approval</Button>}
    {available&&r.canApprove&&<Button variant="primary" onClick={()=>onAction('approve',r)}>Approve</Button>}
    {available&&r.canPay&&<Button variant="primary" onClick={()=>onAction('pay',r)}>Record advance</Button>}
    {available&&r.canReconcile&&<Button variant={r.canPay||r.canSettle?'default':'primary'} onClick={()=>onAction('reconcile',r)}>{r.reconciliation?'Edit reconciliation':'Prepare reconciliation'}</Button>}
    {available&&r.canSettle&&<Button variant="primary" onClick={()=>onAction('settle',r)}>Confirm settlement</Button>}
  </>}>
    <ResourceState {...resource} onRetry={resource.reload}/>
    {available&&<div className="stack">
      <div className="row between wrap"><div><h3>{r.employeeName}</h3><small className="muted">{r.employeeCode} · {r.departmentName??'Unassigned'} · {r.positionName||r.jobTitle||'Unassigned'}</small></div><Status value={r.status}/></div>
      <div className="card per-diem-result"><span className="muted">Total per diem</span><strong>{money(r.totalMinor)}</strong></div>
      <dl className="per-diem-details">
        {[['Travel type',travelLabel(r.travelType)],['Destination',r.destination],['Departure',r.departureDate],['Return',r.returnDate],['Eligible days',r.eligibleDays],['Configured rate',money(r.configuredRateMinor)],['Applied daily rate',money(r.dailyRateMinor)],['Rate version',r.rateVersion]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        {r.overrideReason&&<div className="full"><dt>Rate override reason</dt><dd>{r.overrideReason}</dd></div>}
        <div className="full"><dt>Travel purpose</dt><dd>{r.purpose}</dd></div>{r.remarks&&<div className="full"><dt>Remarks</dt><dd>{r.remarks}</dd></div>}
      </dl>
      {r.status==='approved'&&<FormSection title="Advance payment">
        <div className="row between wrap"><PaymentStatus value={r.paymentStatus}/>{r.advance&&<strong>{money(r.advance.amountMinor)}</strong>}</div>
        {r.advance&&<dl className="per-diem-details">
          {[['Payment date',r.advance.paidOn],['Method',paymentMethodLabel(r.advance.paymentMethod)],['Payment reference',r.advance.paymentReference],['Recorded by',r.advance.recordedBy]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          {r.advance.note&&<div className="full"><dt>Payment note</dt><dd>{r.advance.note}</dd></div>}
        </dl>}
        {!r.advance&&<small className="muted">No confirmed advance has been recorded.</small>}
      </FormSection>}
      {r.status==='approved'&&<SettlementDetail request={r}/>}
      {!!r.history?.length&&<FormSection title="Workflow history">
        <Table caption="Per diem workflow history" rows={r.history} columns={[
          {key:'action',header:'Action',render:e=>workflowLabels[e.action]||e.action},
          {key:'actorName',header:'By',render:e=>e.actorName||'System / not recorded'},
          {key:'occurredAt',header:'Recorded at (UTC)',render:e=>e.occurredAt?new Date(e.occurredAt).toISOString().slice(0,16).replace('T',' '):'—'},
          {key:'note',header:'Note',render:e=>e.note||'—'}
        ]}/>
      </FormSection>}
    </div>}
  </Modal>;
}
const workflowLabels={submit:'Submitted',approve:'Approved',reject:'Rejected',cancel:'Cancelled',pay:'Advance recorded',reconcile:'Reconciliation prepared or revised',settle:'Final settlement confirmed'};
function WorkflowDialog({action,request,onClose,onSaved}){
  const isPayment=action==='pay',reasonRequired=['cancel','reject'].includes(action);
  const [form,setForm]=useState(()=>isPayment?advanceForm(request):{note:''}),[fields,setFields]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const title=action==='cancel'?(request.status==='draft'?'Cancel draft':'Withdraw request'):
    {submit:'Submit for approval',approve:'Approve request',reject:'Reject request',pay:'Record confirmed advance'}[action];
  const instructions={submit:'Submitting locks the travel terms for independent review.',approve:'Approve these saved travel terms. Approval does not release funds.',
    reject:'Reject this request. The submitted terms and reason will be kept in history.',cancel:'The request will be cancelled and retained in history.',
    pay:'Confirm an actual payment already made outside the ERP. This does not initiate a bank transfer or affect payroll.'};
  const set=(key,value)=>{setForm(f=>({...f,[key]:value}));setFields({});};
  async function submit(e){
    e.preventDefault();if(busy)return;setError('');
    const parsed=isPayment?parseAdvance(form,request):{fields:reasonRequired&&!form.note.trim()?{note:'Enter a reason'}:{},
      body:{version:request.version,...(action==='cancel'?{reason:form.note.trim()}:{note:form.note.trim()})}};
    setFields(parsed.fields);if(Object.keys(parsed.fields).length)return;
    setBusy(true);
    try{onSaved(await post(PATH+'/'+request.id+'/'+action,parsed.body));}
    catch(e){setError(errorText(e));setFields(e.fields??{});setBusy(false);}
  }
  return <Modal wide={isPayment} confirmation={!isPayment} open title={title} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Back</Button>
    <Button variant={reasonRequired?'danger':'primary'} type="submit" form="per-diem-workflow" busy={busy}>{title}</Button>
  </>}>
    <form id="per-diem-workflow" className="stack" onSubmit={submit} noValidate>
      <p>{request.requestCode} · {request.employeeName}</p>
      <div className="card per-diem-result"><span className="muted">Request total</span><strong>{money(request.totalMinor)}</strong></div>
      <p>{instructions[action]}</p>
      {isPayment&&<div className="form-grid">
        <Field label="Advance amount (ETB)" inputMode="decimal" required value={form.amount} disabled={busy} error={fields.amountMinor} onChange={e=>set('amount',e.target.value)}/>
        <Field label="Payment date" type="date" required min={request.approvalDate??undefined} max={request.companyToday??undefined} value={form.paidOn} disabled={busy} error={fields.paidOn} onChange={e=>set('paidOn',e.target.value)}/>
        <Field as="select" label="Payment method" placeholder="Select method" options={paymentMethods} required value={form.paymentMethod} disabled={busy} error={fields.paymentMethod} onChange={e=>set('paymentMethod',e.target.value)}/>
        <Field label="Payment reference" required maxLength={200} value={form.paymentReference} disabled={busy} error={fields.paymentReference} onChange={e=>set('paymentReference',e.target.value)}/>
      </div>}
      <Field label={reasonRequired?'Reason':'Note'} required={reasonRequired} as="textarea" rows={3} maxLength={1000} value={form.note} disabled={busy} error={fields.note??fields.reason} onChange={e=>set('note',e.target.value)}/>
      {isPayment&&<><label className="row"><input type="checkbox" checked={form.confirmed} disabled={busy} onChange={e=>set('confirmed',e.target.checked)}/> I confirm that this advance has actually been paid.</label>
        {fields.confirmed&&<small className="field-error" role="alert">{fields.confirmed}</small>}</>}
      {error&&<p className="form-error" role="alert">{error}</p>}
    </form>
  </Modal>;
}
function SettlementDetail({request:r}){
  const s=r.reconciliation;
  return <FormSection title="Reconciliation and settlement">
    <div className="row between wrap"><SettlementStatus value={r.settlementStatus}/>{s&&<strong>{balanceLabel(s.balanceMinor)} · {money(Math.abs(s.balanceMinor))}</strong>}</div>
    {!s?<small className="muted">Actual travel and settlement have not been reconciled.</small>:<>
      <dl className="per-diem-details">
        {[['Actual departure',s.actualDepartureDate||'No travel'],['Actual return',s.actualReturnDate||'No travel'],['Actual eligible days',s.actualEligibleDays],
          ['Saved daily rate',money(s.dailyRateMinor)],['Actual entitlement',money(s.actualTotalMinor)],['Advance recorded',money(s.advanceMinor)],
          ['Prepared by',s.preparedBy],['Last prepared by',s.lastPreparedBy],['Supporting record reference',s.evidenceReference]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        <div className="full"><dt>Reason</dt><dd>{s.reason}</dd></div>
        {s.status==='settled'&&<>
          {[['Confirmed by',s.confirmedBy],['Settlement date',r.settlementDate||'—'],['Transfer method',s.balanceMinor===0?'No transfer':paymentMethodLabel(s.paymentMethod)],
            ['Payment / refund reference',s.paymentReference||'—']].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          {s.confirmationNote&&<div className="full"><dt>Confirmation note</dt><dd>{s.confirmationNote}</dd></div>}
        </>}
      </dl>
      {s.status==='pending'&&<small className="muted">An independent authorized user must confirm the exact balance. No further advance can be recorded.</small>}
    </>}
  </FormSection>;
}
function SettlementDialog({action,request,onClose,onSaved}){
  const prepare=action==='reconcile',saved=request.reconciliation;
  const [form,setForm]=useState(()=>prepare?reconciliationForm(request):settlementForm(request)),[fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const parsed=prepare?parseReconciliation(form,request):parseSettlement(form,request);
  const quote=prepare?parsed.quote:saved;
  const title=prepare?(saved?'Edit reconciliation':'Prepare reconciliation'):'Confirm settlement';
  const set=(key,value)=>{setForm(f=>prepare&&['actualDepartureDate','actualReturnDate'].includes(key)?updateActualTripDate(f,key,value):({...f,[key]:value}));setFields({});};
  async function submit(e){
    e.preventDefault();if(busy)return;setError('');setFields(parsed.fields);if(Object.keys(parsed.fields).length)return;
    setBusy(true);try{onSaved(await post(PATH+'/'+request.id+'/'+action,parsed.body));}
    catch(e){setError(errorText(e));setFields(e.fields??{});setBusy(false);}
  }
  return <Modal wide open title={title} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Back</Button><Button variant="primary" busy={busy} type="submit" form="per-diem-settlement">{prepare?'Save reconciliation':'Confirm final settlement'}</Button>
  </>}>
    <form className="stack" id="per-diem-settlement" onSubmit={submit} noValidate>
      <p>{request.requestCode} · {request.employeeName}</p>
      <dl className="per-diem-details">
        <div><dt>Approved amount</dt><dd>{money(request.totalMinor)}</dd></div>
        <div><dt>Advance recorded</dt><dd>{money(request.advanceMinor)}</dd></div>
        <div><dt>Approved daily rate</dt><dd>{money(request.dailyRateMinor)}</dd></div>
        <div><dt>Approved eligible days</dt><dd>{request.eligibleDays}</dd></div>
      </dl>
      {prepare&&<>
        <label className="row"><input type="checkbox" checked={form.noTravel} disabled={busy} onChange={e=>set('noTravel',e.target.checked)}/> No travel occurred</label>
        {!form.noTravel&&<div className="form-grid">
          <Field label="Actual departure" type="date" max={request.companyToday} required disabled={busy} value={form.actualDepartureDate} error={fields.actualDepartureDate} onChange={e=>set('actualDepartureDate',e.target.value)}/>
          <Field label="Actual return" type="date" min={form.actualDepartureDate||undefined} max={request.companyToday} required disabled={busy} value={form.actualReturnDate} error={fields.actualReturnDate} onChange={e=>set('actualReturnDate',e.target.value)}/>
          <Field label="Actual eligible days" type="number" min={0} step={1} required disabled={busy} value={form.actualEligibleDays} error={fields.actualEligibleDays} onChange={e=>set('actualEligibleDays',e.target.value)}/>
        </div>}
        <Field label="Reason / verification note" as="textarea" rows={2} required maxLength={1000} disabled={busy} value={form.reason} error={fields.reason} onChange={e=>set('reason',e.target.value)}/>
        <Field label="Supporting record reference" required maxLength={200} disabled={busy} value={form.evidenceReference} error={fields.evidenceReference} onChange={e=>set('evidenceReference',e.target.value)}/>
      </>}
      {quote&&<div className="card per-diem-reconciliation-preview" aria-live="polite">
        <div className="row between wrap"><span>Actual entitlement</span><strong>{money(quote.actualTotalMinor)}</strong></div>
        <div className="row between wrap"><span>Advance recorded</span><strong>{money(request.advanceMinor)}</strong></div>
        <div className="per-diem-result"><span>{balanceLabel(quote.balanceMinor)}</span><strong>{money(Math.abs(quote.balanceMinor))}</strong></div>
      </div>}
      {prepare&&<small className="muted">Uses the saved daily rate. Saving prevents further advances, even if no advance has been recorded. An independent authorized user must confirm the final balance.</small>}
      {!prepare&&<>
        {saved.balanceMinor!==0&&<div className="form-grid">
          <Field label={saved.balanceMinor>0?'Payment date':'Refund received date'} type="date" min={request.settlementEarliest??undefined} max={request.companyToday} required disabled={busy} value={form.settlementDate} error={fields.settlementDate} onChange={e=>set('settlementDate',e.target.value)}/>
          <Field as="select" label="Transfer method" options={paymentMethods} placeholder="Select method" required disabled={busy} value={form.paymentMethod} error={fields.paymentMethod} onChange={e=>set('paymentMethod',e.target.value)}/>
          <Field label="Payment / refund reference" required maxLength={200} disabled={busy} value={form.paymentReference} error={fields.paymentReference} onChange={e=>set('paymentReference',e.target.value)}/>
        </div>}
        <Field label="Confirmation note" as="textarea" rows={2} maxLength={1000} disabled={busy} value={form.note} error={fields.note} onChange={e=>set('note',e.target.value)}/>
        <label className="row"><input type="checkbox" checked={form.confirmed} disabled={busy} onChange={e=>set('confirmed',e.target.checked)}/> {saved.balanceMinor>0?'I confirm the exact additional payment has been made.':saved.balanceMinor<0?'I confirm the exact refund has been received.':'I confirm no additional payment or refund is needed.'}</label>
        {fields.confirmed&&<small className="field-error" role="alert">{fields.confirmed}</small>}
        <small className="muted">Confirmation records the completed settlement and does not initiate a transfer or change payroll. The record cannot be edited afterward.</small>
      </>}
      {fields.actualEligibleDays&&form.noTravel&&<p className="form-error" role="alert">{fields.actualEligibleDays}</p>}
      {error&&<p className="form-error" role="alert">{error}</p>}
    </form>
  </Modal>;
}
function Rates(){
  const [page,setPage]=useState(1),[search,setSearch]=useState(''),[type,setType]=useState(''),[dialog,setDialog]=useState(null);
  const rates=useResource(PATH+'/rates',{page,pageSize:PAGE,search,travelType:type});
  const columns=[{key:'destination',header:'Destination',render:r=><strong>{r.destination}</strong>},{key:'travelType',header:'Travel type',render:r=>travelLabel(r.travelType)},
    {key:'dailyRateMinor',header:'Daily rate (ETB)',align:'num',render:r=>moneyText(r.dailyRateMinor)},
    {key:'description',header:'Description',render:r=>r.description||'—'},{key:'active',header:'Status',render:r=><Badge tone={r.active?'ok':'neutral'}>{r.active?'Active':'Inactive'}</Badge>},
    ...(rates.data?.canManage?[{key:'actions',align:'action',header:<span className="sr-only">Actions</span>,render:r=><Button size="sm" onClick={()=>setDialog({rate:r})}>Edit</Button>}]:[])];
  return <div className="stack per-diem-rates">
    <PageToolbar label="Per diem rate filters and actions">
      <Field type="search" label="Search destination rates" placeholder="Search destination" maxLength={160} value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      <Field as="select" hideLabel label="Travel type" value={type} options={travelOptions} placeholder="All travel types" onChange={e=>{setType(e.target.value);setPage(1);}}/>
      {rates.data?.canManage&&<Button variant="primary" size="sm" onClick={()=>setDialog({rate:null})}><Plus size={16}/> Add rate</Button>}
    </PageToolbar>
    <Table caption="Per diem rates" columns={columns} rows={rates.data?.items??[]} loading={rates.loading} error={rates.error} onRetry={rates.reload} empty="No per diem rates found."/>
    <Pager page={page} pageSize={PAGE} total={rates.data?.total??0} onPage={setPage} loading={rates.loading} error={rates.error}/>
    {dialog&&<RateEditor rate={dialog.rate} onClose={()=>setDialog(null)} onSaved={()=>{rates.reload();setPage(1);setDialog(null);}}/>}
  </div>;
}
function RateEditor({rate,onClose,onSaved}){
  const [form,setForm]=useState(()=>rateForm(rate)),[fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const toast=useToast(),set=(key,value)=>{setForm(f=>({...f,[key]:value}));setFields({});};
  async function submit(e){
    e.preventDefault();if(busy)return;const parsed=parseRateForm(form,rate);setFields(parsed.fields);setError('');
    if(Object.keys(parsed.fields).length)return;setBusy(true);
    try{if(rate)await patch(PATH+'/rates/'+rate.id,parsed.body);else await post(PATH+'/rates',parsed.body);onSaved();}
    catch(e){if(e.code==='approval_pending'){toast.success(e.message);onSaved();return;}setError(errorText(e));setFields(e.fields??{});setBusy(false);}
  }
  return <Modal open title={rate?'Edit per diem rate':'Add per diem rate'} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" form="per-diem-rate" type="submit" busy={busy}>Save</Button>
  </>}>
    <form id="per-diem-rate" className="stack" onSubmit={submit} noValidate>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <Field label="Travel type" as="select" required options={travelOptions} value={form.travelType} disabled={busy} error={fields.travelType} onChange={e=>set('travelType',e.target.value)}/>
      <Field label="Destination" required maxLength={160} value={form.destination} disabled={busy} error={fields.destination} onChange={e=>set('destination',e.target.value)}/>
      <Field label="Daily rate (ETB)" inputMode="decimal" required value={form.amount} disabled={busy} error={fields.dailyRateMinor} onChange={e=>set('amount',e.target.value)}/>
      <Field label="Description" as="textarea" rows={2} maxLength={1000} value={form.description} disabled={busy} error={fields.description} onChange={e=>set('description',e.target.value)}/>
      {rate&&<label className="row"><input type="checkbox" checked={form.active} disabled={busy} onChange={e=>set('active',e.target.checked)}/> Active rate</label>}
      {rate&&<small className="muted">Rate changes do not recalculate existing requests.</small>}
    </form>
  </Modal>;
}
