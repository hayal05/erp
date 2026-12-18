import {useState} from 'react';
import {Plus} from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';
import {useToast} from '../components/Toast.jsx';
import {usePermission} from '../api/auth.jsx';
import {post,put,patch} from '../api/client.js';
import {useResource} from './payrollResource.jsx';
import {CALL_OPTIONS,RECORD_OPTIONS,trainingStatus,statusTone,durationText,calendarDays,callForm,recordForm,validateTraining,callPayload,recordPayload} from './trainingForm.js';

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
 const [tab,setTab]=useState('calls'),[callFilter,setCallFilter]=useState(null);
 const [callEdit,setCallEdit]=useState(null),[recordEdit,setRecordEdit]=useState(null),[picker,setPicker]=useState(null),[detail,setDetail]=useState(null);
 const [callPage,setCallPage]=useState(1),[callSearch,setCallSearch]=useState(''),[callStatus,setCallStatus]=useState('');
 const [recordPage,setRecordPage]=useState(1),[recordSearch,setRecordSearch]=useState(''),[recordStatus,setRecordStatus]=useState('');
 const calls=useResource(tab==='calls'?'/training/calls':null,{page:callPage,pageSize:PAGE,search:callSearch.trim(),status:callStatus||undefined});
 const records=useResource(tab==='records'?'/training/records':null,{page:recordPage,pageSize:PAGE,search:recordSearch.trim(),status:recordStatus||undefined,callId:callFilter?.id});
 const today=(tab==='calls'?calls.data?.today:records.data?.today)??localDate();
 const callColumns=[
  {key:'title',header:'Training / provider',render:r=><CourseName row={r}/>},
  {key:'dates',header:'Training dates',render:r=><DateDuration row={r}/>},
  {key:'nominationDeadline',header:'Nomination deadline'},
  {key:'status',header:'Status',render:r=><TrainingStatus value={r.status}/>},
  {key:'actions',header:<span className="sr-only">Actions</span>,render:r=><div className="row wrap">
    <Button size="sm" onClick={()=>setDetail({call:r})}>Details</Button>
    <Button size="sm" onClick={()=>{setCallFilter(r);setRecordPage(1);setTab('records');}}>Participants</Button>
    {canRecords&&r.canNominate&&<Button size="sm" variant="primary" disabled={calls.loading} onClick={()=>setPicker({call:r})}>Nominate</Button>}
    {canCalls&&<Button size="sm" disabled={calls.loading} onClick={()=>setCallEdit({call:r})}>Edit</Button>}
  </div>},
 ];
 const recordColumns=[
  {key:'employee',header:'Employee',render:r=><div><strong>{r.fullName}</strong><small className="muted block">{r.employeeCode}</small></div>},
  {key:'title',header:'Training / provider',render:r=><CourseName row={r}/>},
  {key:'dates',header:'Training dates',render:r=><DateDuration row={r}/>},
  {key:'status',header:'Status',render:r=><TrainingStatus value={r.status}/>},
  {key:'actions',header:<span className="sr-only">Actions</span>,render:r=><div className="row wrap"><Button size="sm" onClick={()=>setDetail({record:r})}>Details</Button>
    {canRecords&&r.canManage&&<Button size="sm" disabled={records.loading} onClick={()=>setRecordEdit({record:r})}>Edit record</Button>}</div>},
 ];
 function recordSaved(){setRecordEdit(null);setRecordPage(1);records.reload();calls.reload();}
 return <section className="stack">
  <div className="row between"><h1>Training and Development</h1><div className="row" role="group" aria-label="Training sections">
    <Button size="sm" variant={tab==='calls'?'primary':'default'} aria-pressed={tab==='calls'} onClick={()=>setTab('calls')}>Training calls</Button>
    <Button size="sm" variant={tab==='records'?'primary':'default'} aria-pressed={tab==='records'} onClick={()=>{setCallFilter(null);setRecordPage(1);setTab('records');}}>Training records</Button>
  </div></div>
  {tab==='calls'?<>
    <div className="toolbar"><Field type="search" label="Search training calls" placeholder="Title or provider" value={callSearch} onChange={e=>{setCallSearch(e.target.value);setCallPage(1);}}/>
      <Field as="select" hideLabel label="Call status" placeholder="All statuses" options={CALL_OPTIONS} value={callStatus} onChange={e=>{setCallStatus(e.target.value);setCallPage(1);}}/>
      {canCalls&&<Button size="sm" variant="primary" onClick={()=>setCallEdit({call:null})}><Plus size={16}/> Post training call</Button>}
    </div>
    <Table caption="Training calls" rows={calls.data?.items??[]} columns={callColumns} loading={calls.loading} error={calls.error} onRetry={calls.reload} empty="No training calls found."/>
    <Pager page={callPage} pageSize={PAGE} total={calls.data?.total??0} onPage={setCallPage} disabled={calls.loading}/>
  </>:<>
    <div className="toolbar"><Field type="search" label="Search training records" placeholder="Employee, title or provider" value={recordSearch} onChange={e=>{setRecordSearch(e.target.value);setRecordPage(1);}}/>
      <Field as="select" hideLabel label="Training status" placeholder="All statuses" options={RECORD_OPTIONS} value={recordStatus} onChange={e=>{setRecordStatus(e.target.value);setRecordPage(1);}}/>
      {canRecords&&<Button variant="primary" size="sm" onClick={()=>setPicker({call:null})}><Plus size={16}/> Record training</Button>}
    </div>
    {callFilter&&<div className="row wrap"><strong>Participants: {callFilter.title}</strong><Button size="sm" onClick={()=>{setCallFilter(null);setRecordPage(1);}}>Show all records</Button>{canRecords&&callFilter.canNominate&&<Button size="sm" onClick={()=>setPicker({call:callFilter})}>Nominate</Button>}</div>}
    <Table caption="Employee training records" rows={records.data?.items??[]} columns={recordColumns} loading={records.loading} error={records.error} onRetry={records.reload} empty="No training records found."/>
    <Pager page={recordPage} pageSize={PAGE} total={records.data?.total??0} onPage={setRecordPage} disabled={records.loading}/>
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
   <Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={setPage} disabled={result.loading}/></div>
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
 const change=(key,value)=>{setForm(f=>({...f,[key]:value}));setFields(f=>({...f,[key]:undefined}));};
 const submit=async(e,problems,save,onSaved,message)=>{
  e.preventDefault();if(busy)return;setFields(problems);setError('');if(Object.keys(problems).length)return;setBusy(true);
  try{await save();toast.success(message);onSaved();}catch(err){if(err.code==='approval_pending'){toast.success(err.message);onSaved();return;}setFields(err.fields??{});setError(err.message);setBusy(false);}
 };
 return {form,fields,error,busy,change,submit};
}
export function TrainingCallDialog({call,today,onClose,onSaved}){
 const {form,fields,error,busy,change,submit}=useTrainingEditor(()=>callForm(call,today));
 const props=key=>({value:form[key],onChange:e=>change(key,e.target.value),error:fields[key],disabled:busy});
 return <Modal open title={call?'Edit training call':'Post training call'} dismissible={!busy} onClose={onClose} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" form="training-call-form" busy={busy}>{call?'Save changes':'Save call'}</Button></>}>
  <form id="training-call-form" className="stack" noValidate onSubmit={e=>submit(e,validateTraining(form,today,{call:true}),()=>call?put('/training/calls/'+call.id,callPayload(form,call)):post('/training/calls',callPayload(form)),onSaved,call?'Training call updated':'Training call saved')}>
   {error&&<p role="alert" className="form-error">{error}</p>}
   <CourseFields {...{form,fields,change,busy}}/>
   <div className="form-grid"><Field label="Nomination deadline" type="date" required {...props('nominationDeadline')}/><Field label="Status" as="select" options={CALL_OPTIONS.filter(o=>!call||call.status==='draft'||o.value!=='draft')} {...props('status')}/></div>
   <Field label="Description / eligibility" as="textarea" rows={4} maxLength={5000} {...props('description')}/>
   <small className="muted">Open calls are visible to employees. HR nominates participants directly; employees do not apply.</small>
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
   <Field label="Training status" as="select" options={call?RECORD_OPTIONS.filter(o=>o.value==='nominated'):RECORD_OPTIONS} value={form.status} onChange={e=>change('status',e.target.value)} disabled={busy||!!call} error={fields.status}/>
   <Field label="Remarks (visible to employee)" as="textarea" rows={3} maxLength={2000} value={form.remarks} onChange={e=>change('remarks',e.target.value)} disabled={busy} error={fields.remarks}/>
  </form>
 </Modal>;
}
export function TrainingDetail({call,record,onClose}){
 const row=call??record;
 return <Modal open title={row.title} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
  <div className="stack"><div className="row between"><strong>{row.provider}</strong><TrainingStatus value={row.status}/></div>
   <dl className="training-detail-grid"><dt>Training dates</dt><dd>{dates(row)}</dd><dt>Duration</dt><dd>{durationText(row.durationDays)}</dd>{call?<><dt>Nomination deadline</dt><dd>{row.nominationDeadline}</dd></>:row.fullName?<><dt>Participant</dt><dd>{row.fullName} ({row.employeeCode})</dd></>:null}</dl>
   {call?.description&&<div><h3>Description / eligibility</h3><p className="training-note">{call.description}</p></div>}
   {record?.remarks&&<div><h3>Remarks</h3><p className="training-note">{record.remarks}</p></div>}
  </div>
 </Modal>;
}
function EmployeeTraining(){
 const [tab,setTab]=useState('calls'),[page,setPage]=useState(1),[detail,setDetail]=useState(null);
 const result=useResource(tab==='calls'?'/training/my-calls':'/training/my-records',{page,pageSize:PAGE});
 const columns=[{key:'title',header:'Training / provider',render:r=><CourseName row={r}/>},{key:'dates',header:'Dates',render:r=><DateDuration row={r}/>},
  ...(tab==='calls'?[{key:'nominationDeadline',header:'Nomination deadline'}]:[{key:'status',header:'Status',render:r=><TrainingStatus value={r.status}/>}]),
  {key:'actions',header:<span className="sr-only">Details</span>,render:r=><Button size="sm" onClick={()=>setDetail(tab==='calls'?{call:r}:{record:r})}>Details</Button>}];
 return <section className="stack"><h1>Training and Development</h1><div className="row" role="group" aria-label="Training sections">
  <Button size="sm" variant={tab==='calls'?'primary':'default'} aria-pressed={tab==='calls'} onClick={()=>{setTab('calls');setPage(1);}}>Training calls</Button>
  <Button size="sm" variant={tab==='records'?'primary':'default'} aria-pressed={tab==='records'} onClick={()=>{setTab('records');setPage(1);}}>My training records</Button>
 </div>{tab==='calls'&&<p className="muted">Contact HR about training nominations.</p>}
 <Table caption={tab==='calls'?'Open training calls':'My training records'} rows={result.data?.items??[]} columns={columns} loading={result.loading} error={result.error} onRetry={result.reload} empty={tab==='calls'?'No open training calls.':'No training records yet.'}/>
 <Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={setPage} disabled={result.loading}/>
 {detail&&<TrainingDetail {...detail} onClose={()=>setDetail(null)}/>}</section>;
}
