import { EmptyState } from '../components/FeedbackState.jsx';
import { PageHeading, PageToolbar, SectionTabs } from '../components/PageLayout.jsx';
import {useState} from 'react';
import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import {Plus} from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import FormSection from '../components/FormSection.jsx';
import Modal from '../components/Modal.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';
import { loanStatusTone } from '../components/statusTone.js';
import {usePermission} from '../api/auth.jsx';
import {useToast} from '../components/Toast.jsx';
import {post,patch} from '../api/client.js';
import {formatMoney} from '../api/money.js';
import {useResource,ResourceState} from './payrollResource.jsx';
import {loanStatusOptions,loanStatusLabel,loanForm,parseLoanForm,formatLoanTotal,previewRows,loanActions,loanActionLabels,loanWorkflowLabels,loanPaymentMethods,loanActionPayload} from './staffLoanForm.js';

const PATH='/staff-loans',PAGE=20;
const money=(n,currency='ETB')=>currency+' '+formatMoney(n);
const Status=({value})=><Badge tone={loanStatusTone(value)}>{loanStatusLabel(value)}</Badge>;
const errorText=e=>Object.values(e.fields??{})[0]||e.message;
const scheduleColumns=[
  {key:'installmentNo',header:'No.'},
  {key:'dueMonth',header:'Repayment month',render:r=>r.dueMonth.slice(0,7)},
  {key:'amountMinor',header:'Scheduled amount (ETB)',align:'num',render:r=>formatMoney(r.amountMinor)}
];
function LoanSummary({summary,loading}){
  const s=summary??{};
  return <div className="loan-summary" aria-label="Summary for filtered loans" aria-busy={loading||undefined}>
    {[['Registered loans',s.total,s.drafts==null?null:s.drafts+' drafts'],['Active loans',s.active,s.paused==null?null:s.paused+' paused'],
      ['Overdue loans',s.overdue,'Unpaid prior-month installments'],['Outstanding (ETB)',s.outstandingMinor==null?null:formatLoanTotal(s.outstandingMinor),
      s.reservedMinor==null?null:'ETB '+formatLoanTotal(s.reservedMinor)+' reserved']].map(([label,value,detail])=>
      <div className="card loan-metric" key={label}><small className="muted">{label}</small><strong>{loading?'—':value??'—'}</strong>{!loading&&detail&&<small className="muted">{detail}</small>}</div>)}
  </div>;
}
export default function StaffLoans(){
  const manage=usePermission('staff_loans.manage');
  const linkedId=positiveId(new URLSearchParams(useLocation().search).get('loanId'));
  const [tab,setTab]=useState('loans'),[page,setPage]=useState(1),[search,setSearch]=useState(''),[status,setStatus]=useState(''),[typeId,setTypeId]=useState(''),[monitor,setMonitor]=useState(''),[dialog,setDialog]=useState(()=>linkedId?{kind:'detail',id:linkedId}:null);
  const types=useResource(PATH+'/types');
  const list=useResource(tab==='loans'?PATH:null,{page,pageSize:PAGE,search,status,loanTypeId:typeId,monitor});
  const items=types.data?.items??[];
  const typeOptions=items.map(t=>({value:t.id,label:t.name+(t.active?'':' (inactive)')}));
  // Historical type choices remain available across all pages of scoped loans.
  for(const t of list.data?.types??[])if(!typeOptions.some(o=>Number(o.value)===t.id))typeOptions.push({value:t.id,label:t.name+' (historical)'});
  const columns=[
    {key:'loanCode',header:'Loan ID',render:r=><strong className="nowrap">{r.loanCode}</strong>},
    {key:'employeeCode',header:'Employee ID',className:'nowrap'},
    {key:'employeeName',header:'Employee',render:r=><strong>{r.employeeName}</strong>},
    {key:'departmentName',header:'Department',render:r=>r.departmentName||'—'},
    {key:'positionName',header:'Position',render:r=>r.positionName||r.jobTitle||'—'},
    {key:'loanTypeName',header:'Loan type'},
    {key:'principalMinor',header:'Principal (ETB)',align:'num',render:r=>r.currencyCode==='ETB'?formatMoney(r.principalMinor):money(r.principalMinor,r.currencyCode)},
    {key:'disbursedOn',header:'Disbursed date',className:'nowrap',render:r=>r.disbursedOn??'—'},
    {key:'repaymentMonths',header:'Repayment',render:r=><>{r.repaymentMonths} months<small className="muted block">From {r.repaymentStartMonth.slice(0,7)}</small></>},
    {key:'outstandingMinor',header:'Outstanding (ETB)',align:'num',render:r=><>{r.currencyCode==='ETB'?formatMoney(r.outstandingMinor):money(r.outstandingMinor,r.currencyCode)}{r.reservedMinor>0&&<small className="muted block">{money(r.reservedMinor,r.currencyCode)} reserved</small>}</>},
    {key:'status',header:'Status',render:r=><><Status value={r.status}/>{r.overdueMinor>0&&<small className="muted block">{money(r.overdueMinor,r.currencyCode)} overdue</small>}</>},
    {key:'actions', align: 'action',header:<span className="sr-only">Actions</span>,render:r=><Button size="sm" onClick={()=>setDialog({kind:'detail',id:r.id})}>{r.canApprove?'Review':r.canDisburse?'View / disburse':r.canEdit?'View / edit':'View'}</Button>}
  ];
  const typeColumns=[
    {key:'name',header:'Loan type',render:r=><strong>{r.name}</strong>},{key:'description',header:'Description',render:r=>r.description||'—'},
    {key:'active',header:'Status',render:r=><Badge tone={r.active?'ok':'neutral'}>{r.active?'Active':'Inactive'}</Badge>},
    ...(types.data?.canManage?[{key:'actions', align: 'action',header:<span className="sr-only">Actions</span>,render:r=><Button size="sm" onClick={()=>setDialog({kind:'type',type:r})}>Edit</Button>}]:[])
  ];
  function saved(loan){list.reload();setPage(1);setDialog({kind:'detail',id:loan.id});}
  return <section className="stack staff-loans-page">
    <PageHeading title="Staff Loans" actions={<SectionTabs label="Staff loan sections" items={[[ 'loans','Loans' ],[ 'types','Loan types' ]]} value={tab} onChange={setTab}/>}/>
    {tab==='loans'?<>
      <LoanSummary summary={list.data?.summary} loading={list.loading}/>
      <PageToolbar label="Staff loan filters and actions">
        <Field label="Search staff loans" type="search" placeholder="Loan ID, employee ID or name" value={search} maxLength={120} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
        <Field as="select" hideLabel label="Loan type" placeholder="All loan types" options={typeOptions} value={typeId} onChange={e=>{setTypeId(e.target.value);setPage(1);}}/>
        <Field as="select" hideLabel label="Loan status" placeholder="All statuses" options={loanStatusOptions} value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}/>
        <Field as="select" hideLabel label="Repayment monitoring" placeholder="All repayment states" options={[{value:'overdue',label:'Overdue installments'},{value:'reserved',label:'Approved unpaid payroll'}]} value={monitor} onChange={e=>{setMonitor(e.target.value);setPage(1);}}/>
        {manage&&<Button variant="primary" size="sm" onClick={()=>setDialog({kind:'new'})}><Plus size={16}/> New loan</Button>}
      </PageToolbar>
      <Table caption="Staff loans" columns={columns} rows={list.data?.items??[]} loading={list.loading} error={list.error} onRetry={list.reload} empty="No staff loans found."/>
      <Pager page={page} pageSize={PAGE} total={list.data?.total??0} onPage={setPage} loading={list.loading} error={list.error}/>
    </>:<>
      {types.data?.canManage&&<PageToolbar label="Loan type actions"><h2>Loan types</h2><Button variant="primary" size="sm" onClick={()=>setDialog({kind:'type',type:null})}><Plus size={16}/> Add loan type</Button></PageToolbar>}
      <Table caption="Loan types" columns={typeColumns} rows={items} loading={types.loading} error={types.error} onRetry={types.reload} empty="No loan types configured."/>
    </>}
    {dialog?.kind==='new'&&<LoanEditor types={types} onClose={()=>setDialog(null)} onSaved={saved}/>}
    {dialog?.kind==='edit'&&<LoanEditor loan={dialog.loan} types={types} onClose={()=>setDialog({kind:'detail',id:dialog.loan.id})} onSaved={saved}/>}
    {dialog?.kind==='detail'&&<LoanDetail key={dialog.id} id={dialog.id} onEdit={loan=>setDialog({kind:'edit',loan})} onChanged={list.reload} onClose={()=>setDialog(null)}/>}
    {dialog?.kind==='type'&&<LoanTypeEditor key={dialog.type?.id??'new'} type={dialog.type} onClose={()=>setDialog(null)} onSaved={()=>{types.reload();list.reload();setDialog(null);}}/>}
  </section>;
}
function EmployeeMatches({search,page,onPage,onChoose,disabled}){
  const result=useResource(PATH+'/employees',{search,page,pageSize:PAGE});
  if(result.loading||result.error)return <ResourceState {...result} onRetry={result.reload}/>;
  const items=result.data?.items??[];
  return <>{items.length?<Field as="select" label="Matching employees" value="" placeholder="Select employee" disabled={disabled}
    options={items.map(e=>({value:e.id,label:[e.employeeCode,e.employeeName,e.departmentName].filter(Boolean).join(' · ')}))}
    onChange={e=>{const selected=items.find(i=>String(i.id)===e.target.value);if(selected)onChoose(selected);}}/>:<EmptyState>No active employees match this search.</EmptyState>}
    {(result.data?.total>PAGE||page>1)&&<Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={onPage} disabled={disabled}/>}</>;
}
function EmployeePicker({employee,onChoose,disabled,error}){
  const [search,setSearch]=useState(''),[page,setPage]=useState(1);
  return <div className="stack">
    {employee?<div className="card row between wrap"><div><strong>{employee.employeeName}</strong><small className="muted block">{employee.employeeCode}{employee.departmentName?' · '+employee.departmentName:''}</small></div><Button size="sm" disabled={disabled} onClick={()=>{onChoose(null);setSearch('');setPage(1);}}>Change</Button></div>:<>
      <Field label="Search by Employee ID or name" type="search" placeholder="Search by Employee ID or name" value={search} disabled={disabled} maxLength={120} error={error} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      {search.trim()&&<EmployeeMatches key={JSON.stringify([search.trim(),page])} search={search.trim()} page={page} onPage={setPage} onChoose={onChoose} disabled={disabled}/>}
    </>}
  </div>;
}
function QuotePreview({quote,currency="ETB",description="Principal-only schedule. Saving a draft does not disburse funds or deduct payroll."}){
  if(!quote)return null;
  const rows=previewRows(quote);
  return <div className="stack">
    <h3>Repayment preview</h3>
    <div className="loan-summary loan-preview-metrics">
      <div className="card loan-metric"><small className="muted">Regular installment</small><strong>{money(quote.monthlyMinor,currency)}</strong></div>
      <div className="card loan-metric"><small className="muted">Final installment</small><strong>{money(quote.finalMinor,currency)}</strong></div>
      <div className="card loan-metric"><small className="muted">Final repayment month</small><strong>{quote.repaymentEndMonth.slice(0,7)}</strong></div>
    </div>
    <Table caption="Proposed repayment schedule" columns={scheduleColumns.map(c=>c.key==='amountMinor'?{...c,header:'Scheduled amount ('+currency+')'}:c)} rows={rows} rowKey="installmentNo"/>
    {quote.repaymentMonths>7&&<small className="muted">First six and final installments shown. The full schedule will be available after saving.</small>}
    <small className="muted">{description}</small>
  </div>;
}
function LoanEditor({loan,types,onClose,onSaved}){
  const [employee,setEmployee]=useState(loan?{id:loan.employeeId,employeeName:loan.employeeName,employeeCode:loan.employeeCode,departmentName:loan.departmentName}:null);
  const [form,setForm]=useState(()=>loanForm(loan)),[fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const parsed=parseLoanForm(form,employee?.id,loan?.version??null);
  const options=(types.data?.items??[]).filter(t=>t.active||t.id===loan?.loanTypeId).map(t=>({value:t.id,label:t.name+(t.active?'':' (inactive)')}));
  if(loan&&!options.some(t=>t.value===loan.loanTypeId))options.push({value:loan.loanTypeId,label:loan.loanTypeName+' (historical)'});
  const set=(key,value)=>{setForm(f=>({...f,[key]:value}));setFields({});};
  async function submit(e){
    e.preventDefault();if(busy)return;setFields(parsed.fields);setError('');
    if(Object.keys(parsed.fields).length)return;
    setBusy(true);
    try{const item=loan?await patch(PATH+'/'+loan.id,parsed.body):await post(PATH,parsed.body);onSaved(item);}
    catch(err){setError(errorText(err));setFields(err.fields??{});setBusy(false);}
  }
  return <Modal wide open title={loan?'Edit loan draft':'Register staff loan'} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" form="staff-loan-form" type="submit" busy={busy}
      disabled={types.loading||!!types.error||!options.length}>Save draft</Button>
  </>}>
    <form className="stack" id="staff-loan-form" noValidate onSubmit={submit}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      {loan?<div className="card"><strong>{employee.employeeName}</strong><small className="muted block">{employee.employeeCode} · {employee.departmentName??'Not assigned'}</small></div>
      :<EmployeePicker employee={employee} onChoose={setEmployee} disabled={busy} error={fields.employeeId}/>}
      <ResourceState {...types} onRetry={types.reload}/>
      {!types.loading&&!types.error&&!options.length&&<p className="muted">Configure an active loan type before registering a loan.</p>}
      <FormSection title="Loan details" grid>
        <Field as="select" label="Loan type" required placeholder="Choose a loan type" options={options} value={form.loanTypeId} disabled={busy} error={fields.loanTypeId} onChange={e=>set('loanTypeId',e.target.value)}/>
        <Field label="Loan amount (ETB)" inputMode="decimal" required placeholder="0.00" value={form.amount} disabled={busy} error={fields.principalMinor} onChange={e=>set('amount',e.target.value)}/>
        <Field label="Repayment period (months)" type="number" min={1} step={1} required value={form.repaymentMonths} disabled={busy} error={fields.repaymentMonths} onChange={e=>set('repaymentMonths',e.target.value)}/>
        <Field label="First repayment month" type="month" required value={form.startMonth} disabled={busy} error={fields.repaymentStartMonth} onChange={e=>set('startMonth',e.target.value)}/>
        <Field label="Loan purpose" as="textarea" rows={2} className="full" required maxLength={1000} value={form.purpose} disabled={busy} error={fields.purpose} onChange={e=>set('purpose',e.target.value)}/>
        <Field label="Remarks" as="textarea" rows={2} className="full" maxLength={1000} value={form.remarks} disabled={busy} error={fields.remarks} onChange={e=>set('remarks',e.target.value)}/>
      </FormSection>
      <QuotePreview quote={parsed.quote}/>
    </form>
  </Modal>;
}
function LoanDetail({id,onClose,onEdit,onChanged}){
  const loan=useResource(PATH+'/'+id),[page,setPage]=useState(1);
  const [version,setVersion]=useState('');
  const schedule=useResource(PATH+'/'+id+'/installments',{page,pageSize:PAGE,scheduleVersion:version});
  const [repaymentPage,setRepaymentPage]=useState(1);
  const repayments=useResource(PATH+'/'+id+'/repayments',{page:repaymentPage,pageSize:PAGE});
  const [adjustPage,setAdjustPage]=useState(1);
  const adjustments=useResource(PATH+'/'+id+'/adjustments',{page:adjustPage,pageSize:PAGE});
  const [action,setAction]=useState(null);
  const r=loan.data;
  const available=!loan.loading&&!loan.error?loanActions(r):[];
  if(action)return <LoanActionDialog key={action.kind} loan={action.loan} action={action.kind} onClose={()=>setAction(null)}
    onSaved={()=>{setAction(null);loan.reload();setVersion('');setPage(1);schedule.reload();repayments.reload();adjustments.reload();onChanged();}} onReload={()=>{setAction(null);loan.reload();setVersion('');setPage(1);schedule.reload();repayments.reload();adjustments.reload();onChanged();}}/>;
  return <Modal wide open title={r?.loanCode??'Staff loan details'} onClose={onClose} footer={<>
    <Button onClick={onClose}>Close</Button>
    {r?.canEdit&&!loan.loading&&!loan.error&&<Button onClick={()=>onEdit(r)}>Edit draft</Button>}
    {available.map(a=><Button key={a} variant={['reject','cancel'].includes(a)?'default':'primary'} onClick={()=>setAction({kind:a,loan:r})}>{loanActionLabels[a]}</Button>)}
  </>}>
    <div className="stack">
      <ResourceState {...loan} onRetry={loan.reload}/>
      {r&&!loan.error&&!loan.loading&&<>
        <div className="row between wrap"><div><h2>{r.employeeName}</h2><small className="muted">{r.employeeCode} · {r.departmentName??'Not assigned'}</small></div><Status value={r.status}/></div>
        <div className="loan-summary loan-preview-metrics">
          {[['Principal',r.principalMinor],['Disbursed',r.disbursedMinor],['Repaid',r.repaidMinor],['Outstanding',r.outstandingMinor]].map(([label,n])=><div className="card loan-metric" key={label}><small className="muted">{label}</small><strong>{money(n,r.currencyCode)}</strong></div>)}
        </div>
        <dl className="loan-detail-grid">
          <div><dt>Loan type</dt><dd>{r.loanTypeName}</dd></div><div><dt>Current repayment period</dt><dd>{r.repaymentMonths} months</dd></div>
          <div><dt>Current schedule start</dt><dd>{r.repaymentStartMonth.slice(0,7)}</dd></div><div><dt>Regular installment</dt><dd>{money(r.quote.monthlyMinor,r.currencyCode)}</dd></div>
          {r.status==='active'&&<><div><dt>Overdue through prior month</dt><dd>{money(r.overdueMinor,r.currencyCode)}</dd></div><div><dt>Unreserved installments due</dt><dd>{money(r.dueMinor,r.currencyCode)}</dd></div></>}
          {r.scheduleRepaidMinor>0&&<div><dt>Current schedule principal</dt><dd>{money(r.schedulePrincipalMinor,r.currencyCode)}</dd></div>}
          <div className="full"><dt>Purpose</dt><dd>{r.purpose}</dd></div>{r.remarks&&<div className="full"><dt>Remarks</dt><dd>{r.remarks}</dd></div>}
        </dl>
        {r.disbursement&&<><h3>Disbursement</h3><dl className="loan-detail-grid">
          <div><dt>Payment date</dt><dd>{r.disbursement.paidOn}</dd></div>
          <div><dt>Recorded by</dt><dd>{r.disbursement.recordedBy}</dd></div>
          <div><dt>Payment method</dt><dd>{loanPaymentMethods.find(m=>m.value===r.disbursement.paymentMethod)?.label??'—'}</dd></div>
          <div><dt>Payment reference</dt><dd>{r.disbursement.paymentReference??'—'}</dd></div>
        </dl></>}
        {!!r.history?.length&&<><h3>Loan workflow history</h3><Table caption="Loan workflow history" rows={r.history}
          columns={[{key:'action',header:'Action',render:e=>loanWorkflowLabels[e.action]??e.action},{key:'actorName',header:'By'},
            {key:'occurredAt',header:'Recorded at',render:e=>new Date(e.occurredAt).toLocaleString()},{key:'note',header:'Note / reason',render:e=>e.note||'—'}]}/></>}
        {r.reservedMinor>0&&<p className="muted">Loan adjustments are unavailable while approved unpaid payroll reserves {money(r.reservedMinor,r.currencyCode)}.</p>}
        <h3>Repayment history</h3>
        {!repayments.loading&&!repayments.error&&repayments.data&&<p className="muted">Approved unpaid payroll: <strong>{money(repayments.data.reservedMinor,r.currencyCode)}</strong> reserved, not yet repaid.</p>}
        <Table caption="Actual repayments" rows={repayments.data?.items??[]} loading={repayments.loading} error={repayments.error} onRetry={repayments.reload} empty="No repayments recorded." columns={[
          {key:'paidOn',header:'Payment date'},{key:'payrollMonth',header:'Payroll month',render:e=>e.payrollMonth??'—'},
          {key:'kind',header:'Method / reference',render:e=>e.kind==='payroll_repayment'?'Payroll':<>{loanPaymentMethods.find(m=>m.value===e.paymentMethod)?.label??'Direct'}{e.paymentReference&&<small className="muted block">{e.paymentReference}</small>}</>},
          {key:'amountMinor',header:'Amount ('+r.currencyCode+')',align:'num',render:e=>formatMoney(e.amountMinor)},{key:'recordedBy',header:'Recorded by'}
        ]}/>
        <Pager page={repaymentPage} pageSize={PAGE} total={repayments.data?.total??0} onPage={setRepaymentPage} loading={repayments.loading} error={repayments.error}/>
        {(adjustments.loading||adjustments.error||adjustments.data?.total>0)&&<>
          <h3>Repayment adjustments</h3>
          <Table caption="Repayment adjustments" rows={adjustments.data?.items??[]} loading={adjustments.loading} error={adjustments.error} onRetry={adjustments.reload} columns={[
            {key:'kind',header:'Adjustment',render:e=>loanWorkflowLabels[e.kind]??e.kind},
            {key:'terms',header:'Change',render:e=>e.kind==='reschedule'?e.previousTerms.repaymentMonths+' → '+e.newTerms.repaymentMonths+' months · '+e.newTerms.repaymentStartMonth.slice(0,7)+' · '+money(e.newTerms.schedulePrincipalMinor,r.currencyCode):loanStatusLabel(e.previousTerms.status)+' → '+loanStatusLabel(e.newTerms.status)},
            {key:'reason',header:'Reason'},{key:'recordedBy',header:'Recorded by',render:e=><>{e.recordedBy}{e.approvedBy&&<small className="muted block">Approved by {e.approvedBy}</small>}</>},
            {key:'recordedAt',header:'Date',render:e=>new Date(e.recordedAt).toLocaleDateString()}
          ]}/>
          <Pager page={adjustPage} pageSize={PAGE} total={adjustments.data?.total??0} onPage={setAdjustPage} loading={adjustments.loading} error={adjustments.error}/>
        </>}
        <div className="row between wrap"><h3>Repayment schedule</h3>
          {schedule.data?.versions?.length>1&&<Field as="select" hideLabel label="Schedule version" value={version||String(r.scheduleVersion)} options={schedule.data.versions.map(v=>({value:v.version,label:'Version '+v.version+(v.version===r.scheduleVersion?' (current)':' (historical)')}))} onChange={e=>{setVersion(e.target.value);setPage(1);}}/>}
        </div>
        {schedule.data?.scheduleVersion!==schedule.data?.currentScheduleVersion&&!schedule.loading&&<small className="muted">Historical schedule preserved for reference. Payroll uses only the current version.</small>}
        {!schedule.loading&&schedule.data&&schedule.data.currentScheduleVersion!==r.scheduleVersion?
          <div className="row wrap" role="alert">This schedule has changed. <Button size="sm" onClick={()=>{loan.reload();schedule.reload();setVersion('');setPage(1);}}>Reload loan</Button></div>:<>
          <Table caption="Repayment schedule" columns={scheduleColumns.map(c=>c.key==='amountMinor'?{...c,header:'Scheduled amount ('+r.currencyCode+')'}:c)} rows={schedule.data?.items??[]} rowKey="installmentNo" loading={schedule.loading} error={schedule.error} onRetry={schedule.reload} empty="No installments recorded."/>
          <Pager page={page} pageSize={PAGE} total={schedule.data?.total??0} onPage={setPage} loading={schedule.loading} error={schedule.error}/>
        </>}
      </>}
    </div>
  </Modal>;
}
function LoanActionDialog({loan,action,onClose,onSaved,onReload}){
  const toast=useToast();
  const [form,setForm]=useState({note:'',paidOn:loan.companyToday??'',paymentMethod:'',paymentReference:'',amount:'',repaymentMonths:String(loan.repaymentMonths),startMonth:loan.companyToday.slice(0,7)});
  const [fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false),[stale,setStale]=useState(false);
  const set=(key,value)=>{setForm(f=>({...f,[key]:value}));setFields(f=>({...f,[key]:undefined}));};
  const isPayment=action==='disburse'||action==='repay',isReschedule=action==='reschedule',requiresReason=['reject','cancel','pause','resume','reschedule'].includes(action);
  const parsed=loanActionPayload(loan,action,form);
  const messages={
    submit:'Submit these terms for independent review. The loan will remain unfunded.',
    approve:'Approve these terms for a separate authorized disbursement recorder. Approval does not release funds.',
    reject:'Reject this application. The draft and decision history will be preserved.',
    cancel:'Cancel this undisbursed loan. Its history will be retained.',
    disburse:'Record a payment that has already been made to the employee. This does not initiate a bank transfer or payroll deduction.',
    repay:'Record money already received outside payroll. The outstanding balance will decrease immediately; approved unpaid payroll deductions remain reserved.',
    pause:'Stop new automatic payroll deductions. The existing schedule and outstanding principal will remain unchanged. HR adjustments may require independent review.',
    resume:'Resume the existing schedule, including any unpaid installments accrued during the pause. Reschedule first if a new installment plan is needed.',
    reschedule:'Create a new principal-only schedule for the remaining balance. Previously approved terms and repayments remain in history. The loan keeps its current active or paused status.'
  };
  async function submit(e){
    e.preventDefault();if(busy||stale)return;
    setFields(parsed.fields);setError('');
    if(Object.keys(parsed.fields).length)return;
    setBusy(true);
    try{await post(PATH+'/'+loan.id+'/'+action,parsed.body);toast.success(loanWorkflowLabels[action]+' successfully');onSaved();}
    catch(e){if(e.code==='approval_pending'){toast.success(e.message);onSaved();return;}setError(errorText(e));setFields(e.fields??{});setStale(e.status===409);setBusy(false);}
  }
  return <Modal confirmation wide={isReschedule} open title={loanActionLabels[action]} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Back</Button>
    {stale?<Button variant="primary" onClick={onReload}>Reload loan</Button>:
      <Button variant="primary" type="submit" form="staff-loan-action" busy={busy}>{loanActionLabels[action]}</Button>}
  </>}>
    <form id="staff-loan-action" className="stack" noValidate onSubmit={submit}>
      <div className="card stack"><strong>{loan.loanCode} · {loan.employeeName}</strong>
        <div className="row between wrap"><span>Loan principal</span><strong>{money(loan.principalMinor,loan.currencyCode)}</strong></div>
        <small className="muted">{loan.repaymentMonths} months · From {loan.repaymentStartMonth.slice(0,7)}</small>{['repay','reschedule'].includes(action)&&<div className="row between wrap"><span>Available unpaid balance</span><strong>{money(loan.outstandingMinor-loan.reservedMinor,loan.currencyCode)}</strong></div>}</div>
      <p>{messages[action]}</p>
      {error&&<p className="form-error" role="alert">{error}</p>}
      {isPayment&&<div className="form-grid">
        {action==='repay'&&<Field label={'Repayment amount ('+loan.currencyCode+')'} inputMode="decimal" className="full" required value={form.amount} disabled={busy} error={fields.amountMinor} onChange={e=>set('amount',e.target.value)}/>}
        <Field label="Payment date" type="date" min={(action==='repay'?loan.disbursement?.paidOn:loan.approvalDate)??undefined} max={loan.companyToday} value={form.paidOn} required disabled={busy} error={fields.paidOn} onChange={e=>set('paidOn',e.target.value)}/>
        <Field as="select" label="Payment method" options={loanPaymentMethods} placeholder="Choose method" value={form.paymentMethod} required disabled={busy} error={fields.paymentMethod} onChange={e=>set('paymentMethod',e.target.value)}/>
        <Field label="Payment / voucher reference" className="full" required maxLength={200} value={form.paymentReference} disabled={busy} error={fields.paymentReference} onChange={e=>set('paymentReference',e.target.value)}/>
      </div>}
      {isReschedule&&<><div className="form-grid">
        <Field type="number" min={1} step={1} label="New repayment period (months)" required value={form.repaymentMonths} error={fields.repaymentMonths} disabled={busy} onChange={e=>set('repaymentMonths',e.target.value)}/>
        <Field type="month" min={loan.companyToday.slice(0,7)} label="New first repayment month" required value={form.startMonth} error={fields.repaymentStartMonth} disabled={busy} onChange={e=>set('startMonth',e.target.value)}/>
      </div><QuotePreview quote={parsed.quote} currency={loan.currencyCode} description="Revised installments cover only the unpaid balance. The original loan principal will not change."/></>}
      <Field label={requiresReason?'Reason':'Note (optional)'} as="textarea" rows={3} required={requiresReason} maxLength={1000} value={form.note} disabled={busy} error={fields.note} onChange={e=>set('note',e.target.value)}/>
    </form>
  </Modal>;
}
function LoanTypeEditor({type,onClose,onSaved}){
  const toast=useToast(),[name,setName]=useState(type?.name??''),[description,setDescription]=useState(type?.description??''),[active,setActive]=useState(type?.active??true),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function submit(e){
    e.preventDefault();if(busy)return;setError('');
    if(!name.trim()){setError('Enter a loan type name');return;}
    setBusy(true);
    try{
      if(type)await patch(PATH+'/types/'+type.id,{name,description:description.trim()||null,active,version:type.version});
      else await post(PATH+'/types',{name,description});
      toast.success(type?'Loan type updated':'Loan type added');onSaved();
    }catch(err){
      if(err.code==='approval_pending'){toast.success(err.message);onSaved();return;}
      setError(errorText(err));setBusy(false);
    }
  }
  return <Modal open title={type?'Edit loan type':'Add loan type'} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="loan-type-form" busy={busy}>Save loan type</Button>
  </>}>
    <form className="stack" id="loan-type-form" onSubmit={submit}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <Field label="Loan type name" required value={name} maxLength={100} disabled={busy} onChange={e=>setName(e.target.value)}/>
      <Field label="Description" as="textarea" rows={3} value={description} maxLength={1000} disabled={busy} onChange={e=>setDescription(e.target.value)}/>
      {type&&<label><input type="checkbox" checked={active} disabled={busy} onChange={e=>setActive(e.target.checked)}/> Available for new loans</label>}
    </form>
  </Modal>;
}
