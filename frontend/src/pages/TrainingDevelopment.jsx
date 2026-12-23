import RowActions from '../components/RowActions.jsx';
import { PageHeading, PageToolbar, SectionTabs } from '../components/PageLayout.jsx';
import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import {useState} from 'react';
import {Plus} from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import FormSection from '../components/FormSection.jsx';
import Modal from '../components/Modal.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';
import {useToast} from '../components/Toast.jsx';
import {usePermission} from '../api/auth.jsx';
import {post,put,patch} from '../api/client.js';
import {useResource} from './payrollResource.jsx';
import {CALL_OPTIONS,RECORD_OPTIONS,TRAINING_TYPE_OPTIONS,trainingTypeLabel,MAX_SELECTED_EMPLOYEES,toggleSelectedEmployees,trainingStatus,statusTone,durationText,calendarDays,callForm,recordForm,validateTraining,callPayload,recordPayload} from './trainingForm.js';

const PAGE=20;
const dates=r=>r.startOn===r.endOn?r.startOn:`${r.startOn} – ${r.endOn}`;
const TrainingStatus=({value})=><Badge tone={statusTone(value)}>{trainingStatus(value)}</Badge>;
const localDate=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
function CourseName({row}){return <div><strong>{row.title}</strong><small className="muted block">{row.provider}</small></div>;}
function DateDuration({row}){return <div><span className="nowrap">{dates(row)}</span><small className="muted block">{durationText(row.durationDays)}</small></div>;}

export default function TrainingDevelopment({employee=false}){
 return employee?<EmployeeTraining/>:<ManagementTraining/>;
}
function ManagementTraining(){
 const canCalls=usePermission('training.calls.manage'),canRecords=usePermission('training.records.manage');
 const query=new URLSearchParams(useLocation().search),callId=positiveId(query.get('callId'));
 const [tab,setTab]=useState(()=>callId?'records':'calls'),[callFilter,setCallFilter]=useState(()=>callId?{id:callId,title:(query.get('title')??'Training call').slice(0,200)}:null);
 const [callEdit,setCallEdit]=useState(null),[recordEdit,setRecordEdit]=useState(null),[picker,setPicker]=useState(null),[detail,setDetail]=useState(null);
 const [callPage,setCallPage]=useState(1),[callSearch,setCallSearch]=useState(''),[callStatus,setCallStatus]=useState(''),[callType,setCallType]=useState('');
 const [recordPage,setRecordPage]=useState(1),[recordSearch,setRecordSearch]=useState(''),[recordStatus,setRecordStatus]=useState('');
 const calls=useResource(tab==='calls'?'/training/calls':null,{page:callPage,pageSize:PAGE,search:callSearch.trim(),status:callStatus||undefined,trainingType:callType||undefined});
 const records=useResource(tab==='records'?'/training/records':null,{page:recordPage,pageSize:PAGE,search:recordSearch.trim(),status:recordStatus||undefined,callId:callFilter?.id});
 const today=(tab==='calls'?calls.data?.today:records.data?.today)??localDate();
 const callColumns=[
  {key:'title',header:'Training / provider',render:r=><CourseName row={r}/>},
  {key:'dates',header:'Training dates',render:r=><DateDuration row={r}/>},
  {key:'trainingType',header:'Training type',render:r=>trainingTypeLabel(r.trainingType)},
  {key:'nominationDeadline',header:'Nomination deadline'},
  {key:'selectedEmployees',header:'Selected employees',align:'num',render:r=>r.selectedEmployees?.length??0},
  {key:'status',header:'Status',render:r=><TrainingStatus value={r.status}/>},
  {key:'actions', align: 'action',header:<span className="sr-only">Actions</span>,render:r=><RowActions label={`Actions for training call ${r.title}`}
    primary={{label:'Details',onClick:()=>setDetail({call:r})}}
    actions={[
      {label:'Participants',onClick:()=>{setCallFilter(r);setRecordPage(1);setTab('records');}},
      canCalls&&{label:'Edit',disabled:calls.loading,onClick:()=>setCallEdit({call:r})}
    ]}/>},
 ];
 const recordColumns=[
  {key:'employee',header:'Employee',render:r=><div><strong>{r.fullName}</strong><small className="muted block">{r.employeeCode}</small></div>},
  {key:'title',header:'Training / provider',render:r=><CourseName row={r}/>},
  {key:'dates',header:'Training dates',render:r=><DateDuration row={r}/>},
  {key:'trainingType',header:'Training type',render:r=>r.callId?trainingTypeLabel(r.trainingType):'—'},
  {key:'status',header:'Status',render:r=><TrainingStatus value={r.status}/>},
  {key:'actions', align: 'action',header:<span className="sr-only">Actions</span>,render:r=><RowActions label={`Actions for training record ${r.fullName} · ${r.title}`}
    primary={{label:'Details',onClick:()=>setDetail({record:r})}}
    actions={[canRecords&&r.canManage&&{label:'Edit record',disabled:records.loading,onClick:()=>setRecordEdit({record:r})}]}/>},
 ];
 function recordSaved(){setRecordEdit(null);setRecordPage(1);records.reload();calls.reload();}
 return <section className="stack">
  <PageHeading title="Training and HCD" actions={<SectionTabs label="Training sections" items={[[ 'calls','Training calls' ],[ 'records','Training records' ]]} value={tab}
    onChange={next=>{if(next==='records'){setCallFilter(null);setRecordPage(1);}setTab(next);}}/>}/>
  {tab==='calls'?<>
    <PageToolbar label="Training call filters and actions"><Field type="search" label="Search training calls" placeholder="Title or provider" value={callSearch} onChange={e=>{setCallSearch(e.target.value);setCallPage(1);}}/>
      <Field as="select" hideLabel label="Call status" placeholder="All statuses" options={CALL_OPTIONS} value={callStatus} onChange={e=>{setCallStatus(e.target.value);setCallPage(1);}}/>
      <Field as="select" hideLabel label="Training type" placeholder="All training types" options={TRAINING_TYPE_OPTIONS} value={callType} onChange={e=>{setCallType(e.target.value);setCallPage(1);}}/>
      {canCalls&&<Button size="sm" variant="primary" onClick={()=>setCallEdit({call:null})}><Plus size={16}/> Post training call</Button>}
    </PageToolbar>
    <Table caption="Training calls" rows={calls.data?.items??[]} columns={callColumns} loading={calls.loading} error={calls.error} onRetry={calls.reload} empty="No training calls found."/>
    <Pager page={callPage} pageSize={PAGE} total={calls.data?.total??0} onPage={setCallPage} loading={calls.loading} error={calls.error}/>
  </>:<>
    <PageToolbar label="Training record filters and actions"><Field type="search" label="Search training records" placeholder="Employee, title or provider" value={recordSearch} onChange={e=>{setRecordSearch(e.target.value);setRecordPage(1);}}/>
      <Field as="select" hideLabel label="Training status" placeholder="All statuses" options={RECORD_OPTIONS} value={recordStatus} onChange={e=>{setRecordStatus(e.target.value);setRecordPage(1);}}/>
      {canRecords&&<Button variant="primary" size="sm" onClick={()=>setPicker({call:null})}><Plus size={16}/> Record training</Button>}
    </PageToolbar>
    {callFilter&&<div className="row wrap"><strong>Participants: {callFilter.title}</strong><Button size="sm" onClick={()=>{setCallFilter(null);setRecordPage(1);}}>Show all records</Button></div>}
    <Table caption="Employee training records" rows={records.data?.items??[]} columns={recordColumns} loading={records.loading} error={records.error} onRetry={records.reload} empty="No training records found."/>
    <Pager page={recordPage} pageSize={PAGE} total={records.data?.total??0} onPage={setRecordPage} loading={records.loading} error={records.error}/>
  </>}
  {callEdit&&<TrainingCallDialog call={callEdit.call} today={today} onClose={()=>setCallEdit(null)} onSaved={()=>{setCallEdit(null);calls.reload();}}/>}
  {picker&&<ChooseParticipant call={picker.call} onClose={()=>setPicker(null)} onChoose={employee=>{setRecordEdit({employee,call:picker.call});setPicker(null);}}/>}
  {recordEdit&&<TrainingRecordDialog {...recordEdit} today={today} onClose={()=>setRecordEdit(null)} onSaved={recordSaved}/>}
  {detail&&<TrainingDetail {...detail} onClose={()=>setDetail(null)}/>}
 </section>;
}
function ChooseParticipant({call,onChoose,onClose}){
 const [search,setSearch]=useState(''),[page,setPage]=useState(1);
 const result=useResource('/employees',{scope:'training.records.manage',status:call?'active':undefined,search:search.trim(),page,pageSize:PAGE});
 const columns=[{key:'employeeCode',header:'Employee ID'},{key:'fullName',header:'Name'},{key:'department',header:'Department'},{key:'select',header:<span className="sr-only">Choose</span>,render:r=><Button size="sm" disabled={result.loading} onClick={()=>onChoose(r)} aria-label={`Choose ${r.fullName}`}>Choose</Button>}];
 return <Modal open wide title={call?'Choose employee to nominate':'Choose employee'} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
  <div className="stack">{call&&<strong>{call.title}</strong>}<Field type="search" label="Search employees" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
   <Table caption="Eligible employees" rows={result.data?.items??[]} columns={columns} loading={result.loading} error={result.error} onRetry={result.reload} empty="No employees found."/>
   <Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={setPage} loading={result.loading} error={result.error}/></div>
 </Modal>;
}
function CourseFields({form,fields,change,busy,fixed}){
 const props=key=>({value:form[key],onChange:e=>change(key,e.target.value),error:fields[key],disabled:busy,readOnly:fixed});
 return <><Field label="Training title" required maxLength={160} {...props('title')}/><Field label="Provider" required maxLength={160} {...props('provider')}/>
  <div className="form-grid"><Field type="date" label="Start date" required {...props('startOn')}/><Field type="date" label="End date" required {...props('endOn')}/></div>
  <small className="muted">Duration: {durationText(calendarDays(form.startOn,form.endOn))} (calendar days)</small></>;
}
function useTrainingEditor(initial){
 const [form,setForm]=useState(initial),[fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false),toast=useToast();
 const change=(key,value)=>{setForm(f=>({...f,[key]:value}));setFields(f=>({...f,[key==='selectedEmployees'?'employeeIds':key]:undefined}));};
 const submit=async(e,problems,save,onSaved,message)=>{
  e.preventDefault();if(busy)return;setFields(problems);setError('');if(Object.keys(problems).length)return;setBusy(true);
  try{await save();toast.success(message);onSaved();}catch(err){if(err.code==='approval_pending'){toast.success(err.message);onSaved();return;}setFields(err.fields??{});setError(err.message);setBusy(false);}
 };
 return {form,fields,error,busy,change,submit};
}
export function TrainingEmployeeSelector({selected,onChange,disabled=false,error}){
 const [search,setSearch]=useState(''),[page,setPage]=useState(1);
 const result=useResource(disabled?null:'/training/employee-options',{search:search.trim(),page,pageSize:10});
 const checked=id=>selected.some(e=>e.id===id);
 const columns=[
  {key:'select',header:<span className="sr-only">Select employee</span>,render:r=><label className="training-checkbox"><input type="checkbox" aria-label={`Select ${r.fullName} (${r.employeeCode})`} checked={checked(r.id)}
   disabled={disabled||result.loading||(!checked(r.id)&&selected.length>=MAX_SELECTED_EMPLOYEES)} onChange={()=>onChange(toggleSelectedEmployees(selected,r))}/></label>},
  {key:'employeeCode',header:'Employee ID'},{key:'fullName',header:'Employee'},{key:'department',header:'Department',render:r=>r.department??'—'}
 ];
 return <fieldset className="training-selection">
  <legend>Selected employees ({selected.length})</legend>
  {error&&<p className="field-error" role="alert">{error}</p>}
  {selected.length>0?<ul className="training-selected-list">
   {selected.map(e=><li key={e.id}><span><strong>{e.fullName}</strong> <small className="muted">{e.employeeCode}{e.status&&e.status!=='active'?' · Inactive':''}</small></span>
    {!disabled&&<Button size="sm" aria-label={`Remove ${e.fullName} from selection`} onClick={()=>onChange(selected.filter(item=>item.id!==e.id))}>Remove</Button>}</li>)}
  </ul>:<p className="muted">No employees selected.</p>}
  {!disabled&&<><Field type="search" label="Search active employees" placeholder="Name, employee ID or department" maxLength={100} value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
   <Table caption="Choose employees for the training call" columns={columns} rows={result.data?.items??[]} loading={result.loading} error={result.error} onRetry={result.reload} empty="No active employees found."/>
   <Pager page={page} pageSize={10} total={result.data?.total??0} onPage={setPage} loading={result.loading} error={result.error}/>
  </>}
 </fieldset>;
}
export function TrainingCallDialog({call,today,onClose,onSaved}){
 const {form,fields,error,busy,change,submit}=useTrainingEditor(()=>callForm(call,today));
 const props=key=>({value:form[key],onChange:e=>change(key,e.target.value),error:fields[key],disabled:busy});
 return <Modal open wide title={call?'Edit training call':'Post training call'} dismissible={!busy} onClose={onClose} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" form="training-call-form" busy={busy}>{call?'Save changes':'Save call'}</Button></>}>
  <form id="training-call-form" className="stack" noValidate onSubmit={e=>submit(e,validateTraining(form,today,{call:true}),()=>call?put('/training/calls/'+call.id,callPayload(form,call)):post('/training/calls',callPayload(form)),onSaved,call?'Training call updated':'Training call saved')}>
   {error&&<p role="alert" className="form-error">{error}</p>}
   <FormSection title="Training details">
    <CourseFields {...{form,fields,change,busy}}/>
    <Field label="Training type" as="select" placeholder="Select training type" required options={TRAINING_TYPE_OPTIONS} {...props('trainingType')}/>
    <div className="form-grid"><Field label="Nomination deadline" type="date" required {...props('nominationDeadline')}/><Field label="Status" as="select" options={CALL_OPTIONS.filter(o=>!call||call.status==='draft'||o.value!=='draft')} {...props('status')}/></div>
    <Field label="Description / eligibility" as="textarea" rows={4} maxLength={5000} {...props('description')}/>
   </FormSection>
   <TrainingEmployeeSelector selected={form.selectedEmployees} onChange={value=>change('selectedEmployees',value)} disabled={busy||form.status==='closed'} error={fields.employeeIds}/>
   <small className="muted">Only selected employees receive the call. Publishing automatically nominates them. Removing a selected employee cancels an unstarted nomination; existing training history is kept.</small>
  </form>
 </Modal>;
}
export function TrainingRecordDialog({record,employee,call,today,onClose,onSaved}){
 const {form,fields,error,busy,change,submit}=useTrainingEditor(()=>recordForm(record,call,today));
 const title=record?'Edit training record':call?'Nominate participant':'Record training';
 const fixed=!!(call||record?.callId);
 return <Modal open title={title} dismissible={!busy} onClose={onClose} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" form="training-record-form" variant="primary" busy={busy}>{call?'Nominate':'Save record'}</Button></>}>
  <form id="training-record-form" className="stack" noValidate onSubmit={e=>submit(e,validateTraining(form,today),()=>record?patch('/training/records/'+record.id,recordPayload(form,employee,call,record)):post('/training/records',recordPayload(form,employee,call)),onSaved,call?'Employee nominated':'Training record saved')}>
   {error&&<p role="alert" className="form-error">{error}</p>}
   <div><strong>{record?.fullName??employee?.fullName}</strong><small className="muted block">{record?.employeeCode??employee?.employeeCode}</small></div>
   <CourseFields {...{form,fields,change,busy,fixed}}/>
   {(call||record?.callId)&&<Field label="Training type" readOnly value={trainingTypeLabel(call?.trainingType??record?.trainingType)}/>}
   <Field label="Training status" as="select" options={call?RECORD_OPTIONS.filter(o=>o.value==='nominated'):RECORD_OPTIONS} value={form.status} onChange={e=>change('status',e.target.value)} disabled={busy||!!call} error={fields.status}/>
   <Field label="Remarks (visible to employee)" as="textarea" rows={3} maxLength={2000} value={form.remarks} onChange={e=>change('remarks',e.target.value)} disabled={busy} error={fields.remarks}/>
  </form>
 </Modal>;
}
export function TrainingDetail({call,record,onClose}){
 const row=call??record;
 return <Modal open title={row.title} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
  <div className="stack"><div className="row between"><strong>{row.provider}</strong><TrainingStatus value={row.status}/></div>
   <dl className="training-detail-grid"><dt>Training dates</dt><dd>{dates(row)}</dd><dt>Duration</dt><dd>{durationText(row.durationDays)}</dd>{(call||record?.callId)&&<><dt>Training type</dt><dd>{trainingTypeLabel(row.trainingType)}</dd></>}{call?<><dt>Nomination deadline</dt><dd>{row.nominationDeadline}</dd></>:row.fullName?<><dt>Participant</dt><dd>{row.fullName} ({row.employeeCode})</dd></>:null}</dl>
   {call&&Array.isArray(call.selectedEmployees)&&<div><h3>Selected employees ({call.selectedEmployees.length})</h3>{call.selectedEmployees.length?<ul className="training-selected-list">{call.selectedEmployees.map(e=><li key={e.id}>{e.fullName} ({e.employeeCode})</li>)}</ul>:<p className="muted">No employees selected.</p>}</div>}
   {call?.description&&<div><h3>Description / eligibility</h3><p className="training-note">{call.description}</p></div>}
   {record?.remarks&&<div><h3>Remarks</h3><p className="training-note">{record.remarks}</p></div>}
  </div>
 </Modal>;
}
function EmployeeTraining(){
 const [tab,setTab]=useState('calls'),[page,setPage]=useState(1),[detail,setDetail]=useState(null);
 const result=useResource(tab==='calls'?'/training/my-calls':'/training/my-records',{page,pageSize:PAGE});
 const columns=[{key:'title',header:'Training / provider',render:r=><CourseName row={r}/>},{key:'dates',header:'Dates',render:r=><DateDuration row={r}/>},{key:'trainingType',header:'Training type',render:r=>tab==='calls'||r.callId?trainingTypeLabel(r.trainingType):'—'},
  ...(tab==='calls'?[{key:'nominationDeadline',header:'Nomination deadline'}]:[{key:'status',header:'Status',render:r=><TrainingStatus value={r.status}/>}]),
  {key:'actions', align: 'action',header:<span className="sr-only">Details</span>,render:r=><Button size="sm" onClick={()=>setDetail(tab==='calls'?{call:r}:{record:r})}>Details</Button>}];
 return <section className="stack"><PageHeading title="Training and HCD" actions={<SectionTabs label="Training sections" items={[[ 'calls','Training calls' ],[ 'records','My training records' ]]} value={tab} onChange={next=>{setTab(next);setPage(1);}}/>}/>{tab==='calls'&&<p className="muted">These are the training calls for which HR has selected you.</p>}
 <Table caption={tab==='calls'?'Open training calls':'My training records'} rows={result.data?.items??[]} columns={columns} loading={result.loading} error={result.error} onRetry={result.reload} empty={tab==='calls'?'No open training calls.':'No training records yet.'}/>
 <Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={setPage} loading={result.loading} error={result.error}/>
 {detail&&<TrainingDetail {...detail} onClose={()=>setDetail(null)}/>}</section>;
}
