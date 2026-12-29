import RowActions from '../components/RowActions.jsx';
import { PageHeading, PageToolbar, SectionTabs } from '../components/PageLayout.jsx';
import {useVacancyUnread} from '../api/vacancyUnread.jsx';
import {useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import {usePermission} from '../api/auth.jsx';
import {post,put,patch} from '../api/client.js';
import {useResource,ResourceState} from './payrollResource.jsx';
import {tenure,employmentLabel} from './portal/profileView.js';
import {EmployeeProfileDetails} from './EmployeeProfile.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';
import { vacancyApplicationTone } from '../components/statusTone.js';
import {useToast} from '../components/Toast.jsx';
const SIZE=15;
const label=value=>String(value||'').replaceAll('_',' ').replace(/^./,s=>s.toUpperCase());
const stamp=value=>value?new Date(value).toLocaleString():'—';
const payload=f=>({title:f.title.trim(),description:f.description||'',departmentId:Number(f.departmentId),positionId:Number(f.positionId),closingOn:f.closingOn,status:f.status,...(f.id?{version:f.version}:{})});
export default function Vacancies({employee=false}){
 const {openVacancy,refreshUnread}=useVacancyUnread();
 const canManage=usePermission('vacancies.manage'),canReadApplications=usePermission('vacancies.applications.read'),toast=useToast();
 const [page,setPage]=useState(1),[view,setView]=useState('open'),[status,setStatus]=useState(''),[editing,setEditing]=useState(null),[details,setDetails]=useState(null),[applicants,setApplicants]=useState(null),[applying,setApplying]=useState(null);
 const [params,setParams]=useSearchParams();
 const linkedVacancy=positiveId(params.get('vacancyId')),linkedApplication=positiveId(params.get('applicationId'));
 const direct=!employee&&canReadApplications&&linkedVacancy&&linkedApplication?{id:linkedVacancy,applicationId:linkedApplication}:null;
 const reviewing=direct??applicants;
 function closeApplications(){
  setApplicants(null);
  if(direct){const next=new URLSearchParams(params);next.delete('vacancyId');next.delete('applicationId');setParams(next,{replace:true});}
 }
 const r=useResource('/vacancies',{page,pageSize:SIZE,view:employee?view:'manage',status:employee?undefined:status});
 async function apply(item){
  if(applying!==null)return;setApplying(item.id);
  try{await post(`/vacancies/${item.id}/apply`);toast.success('Application submitted');r.reload();setDetails(null);refreshUnread();}
  catch(e){toast.error(e.message);if(e.status===409){r.reload();refreshUnread();}}finally{setApplying(null);}
 }
 function open(item){
  setDetails(item);
  if(employee)openVacancy(item.id).then(()=>r.reload()).catch(e=>toast.error(e.message));
 }
 const applyButton=item=>item.applicationId?<Badge tone={vacancyApplicationTone(item.applicationStatus)}>{label(item.applicationStatus)}</Badge>:item.acceptingApplications?<Button size="sm" variant="primary" busy={applying===item.id} disabled={applying!==null} onClick={()=>apply(item)}>Apply</Button>:<Badge>Closed</Badge>;
 const columns=[{key:'title',header:'Vacancy',render:item=><button type="button" className="salary-cell" onClick={()=>open(item)}>{item.title}</button>},
  {key:'department',header:'Department'},{key:'position',header:'Position'},{key:'closingOn',header:'Closing date',className:'nowrap'},
  ...(employee?[{key:'unopened',header:'Read status',render:item=>item.unopened?<Badge tone="info">New</Badge>:item.unopened===false?'Viewed':'—'}]:[]),
  {key:'status',header:'Status',render:item=><Badge tone={item.acceptingApplications?'ok':'neutral'}>{item.status==='open'&&!item.acceptingApplications?'Expired':label(item.status)}</Badge>},
  ...(!employee?[{key:'applicationCount',header:'Applications',align:'num'}]:[]),
  {key:'actions', align: 'action',header:employee?'Application':'Actions',render:item=>employee?applyButton(item):<RowActions label={`Actions for vacancy ${item.title}`}
   primary={canReadApplications?{label:'Applications',onClick:()=>setApplicants(item)}:null}
   actions={[
     canManage&&{label:'Edit',onClick:()=>setEditing(item)},
     !canManage&&!canReadApplications&&{label:'View',onClick:()=>setDetails(item)}
   ]}/>}];
 return <section className="stack vacancies-page">
  <PageHeading title="Internal vacancies" actions={employee&&<SectionTabs label="Vacancies" items={[[ 'open','Open vacancies' ],[ 'mine','My applications' ]]} value={view} onChange={next=>{setView(next);setPage(1);}}/>}/>
  {!employee&&<PageToolbar label="Vacancy filters and actions"><Field as="select" hideLabel label="Status" placeholder="All statuses" value={status} options={['draft','open','closed'].map(value=>({value,label:label(value)}))} onChange={e=>{setStatus(e.target.value);setPage(1);}}/>{canManage&&<Button size="sm" variant="primary" onClick={()=>setEditing({title:'',description:'',departmentId:'',positionId:'',closingOn:'',status:'draft'})}>Post vacancy</Button>}</PageToolbar>}
  <Table caption={employee&&view==='mine'?'My vacancy applications':'Internal vacancies'} columns={columns} rows={r.data?.items??[]} loading={r.loading} error={r.error} onRetry={r.reload} empty={employee&&view==='mine'?'No applications yet':'No vacancies found'}/>
  <Pager page={page} pageSize={SIZE} total={r.data?.total??0} onPage={setPage} loading={r.loading} error={r.error}/>
  {editing&&<VacancyEditor key={editing.id||'new'} item={editing} today={r.data?.today} onClose={()=>setEditing(null)} onSaved={()=>{setEditing(null);r.reload();}}/>}
  {details&&<Modal open title={details.title} onClose={()=>setDetails(null)} footer={<>{employee&&applyButton(details)}<Button onClick={()=>setDetails(null)}>Close</Button></>}><div className="stack vacancy-details">
   <div className="row"><strong>{details.department}</strong><span>{details.position}</span></div><small className="muted">Closing date: {details.closingOn}</small>{details.description&&<p className="profile-summary">{details.description}</p>}
  </div></Modal>}
  {reviewing&&canReadApplications&&<Applications key={`${reviewing.id}:${direct?.applicationId??''}`} vacancy={reviewing} initialApplicationId={direct?.applicationId} onClose={closeApplications} onChanged={r.reload}/>}
 </section>;
}
function VacancyEditor({item,today,onClose,onSaved}){
 const [form,setForm]=useState(item),[busy,setBusy]=useState(false),[error,setError]=useState(''),[fields,setFields]=useState({});const toast=useToast();
 const departments=useResource('/departments',{pageSize:100}),positions=useResource(form.departmentId?`/departments/${form.departmentId}/positions`:null,{pageSize:100});
 const change=key=>e=>setForm(f=>({...f,[key]:e.target.value}));
 async function save(e){
  e.preventDefault();if(busy)return;setBusy(true);setError('');setFields({});
  try{await (form.id?put(`/vacancies/${form.id}`,payload(form)):post('/vacancies',payload(form)));toast.success('Vacancy saved');onSaved();}
  catch(e){if(e.status===202){toast.success('Vacancy submitted for approval');onSaved();}else{setError(e.message);setFields(e.fields||{});}}finally{setBusy(false);}
 }
 return <Modal open wide title={item.id?'Edit vacancy':'Post vacancy'} dismissible={!busy} onClose={()=>!busy&&onClose()} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="vacancy-form" busy={busy} disabled={departments.loading||positions.loading}>Save</Button></>}>
  <form id="vacancy-form" className="form-grid" onSubmit={save}>
   {error&&<p role="alert" className="form-error full">{error}</p>}
   {departments.error&&<div className="full"><ResourceState error={departments.error} onRetry={departments.reload}/></div>}{positions.error&&<div className="full"><ResourceState error={positions.error} onRetry={positions.reload}/></div>}
   <Field className="full" label="Vacancy title" value={form.title} onChange={change('title')} maxLength={160} required disabled={busy} error={fields.title}/>
   <Field as="select" label="Department" placeholder="Choose department" value={form.departmentId} options={(departments.data?.items??[]).map(d=>({value:d.id,label:d.name}))} onChange={e=>setForm(f=>({...f,departmentId:e.target.value,positionId:''}))} required disabled={busy} error={fields.departmentId}/>
   <Field as="select" label="Position" placeholder="Choose position" value={form.positionId} options={(positions.data?.items??[]).map(p=>({value:p.id,label:p.name}))} onChange={change('positionId')} required disabled={busy||!form.departmentId||positions.loading} error={fields.positionId}/>
   <Field label="Closing date" type="date" min={form.status==='open'?today:undefined} value={form.closingOn} onChange={change('closingOn')} required disabled={busy} error={fields.closingOn}/>
   <Field as="select" label="Status" value={form.status} options={['draft','open','closed'].filter(s=>s!=='draft'||!item.publishedAt).map(value=>({value,label:label(value)}))} onChange={change('status')} disabled={busy} error={fields.status}/>
   <Field as="textarea" className="full" rows={4} label="Details (optional)" value={form.description} onChange={change('description')} maxLength={5000} disabled={busy} error={fields.description}/>
  </form>
 </Modal>;
}
function Applications({vacancy,initialApplicationId=null,onClose,onChanged}){
 const listRef=useRef(null),profileRef=useRef(null),lastSelected=useRef(null);

 const [page,setPage]=useState(1),[selected,setSelected]=useState(initialApplicationId),[chosenStatus,setReviewStatus]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');const toast=useToast();
 useEffect(()=>{
  if(selected){lastSelected.current=selected;profileRef.current?.focus();}
  else if(lastSelected.current){(listRef.current?.querySelector(`[data-application-id="${lastSelected.current}"]`)??listRef.current?.querySelector('[role="region"]'))?.focus();}
 },[selected]);
 const list=useResource(`/vacancies/${vacancy.id}/applications`,{page,pageSize:SIZE});
 const detail=useResource(selected?`/vacancies/${vacancy.id}/applications/${selected}`:null);
 const reviewStatus=chosenStatus||(detail.data?.status==='applied'?'shortlisted':detail.data?.status)||'shortlisted';
 async function review(){
  if(busy||!detail.data?.canReview||detail.data.id!==selected)return;setBusy(true);setError('');
  try{await patch(`/vacancies/${vacancy.id}/applications/${selected}`,{status:reviewStatus,version:detail.data.version});toast.success('Application updated');setSelected(null);list.reload();onChanged();}
  catch(e){if(e.status===202){toast.success('Review submitted for approval');setSelected(null);list.reload();onChanged();}else{setError(e.message);if(e.status===409){detail.reload();list.reload();}}}finally{setBusy(false);}
 }
 return <Modal open wide title={vacancy.title||list.data?.vacancy?.title?`Applications · ${vacancy.title||list.data.vacancy.title}`:'Vacancy applications'} dismissible={!busy} onClose={()=>!busy&&onClose()} footer={<Button disabled={busy} onClick={onClose}>Close</Button>}><div className="stack vacancy-applications">
  {error&&<p role="alert" className="form-error">{error}</p>}
  {!selected&&<div className="stack" ref={listRef}><Table caption="Vacancy applications" columns={[{key:'employeeCode',header:'Employee ID'},{key:'fullName',header:'Employee'},
   {key:'appliedAt',header:'Applied on',render:r=>stamp(r.appliedAt)},{key:'status',header:'Status',render:r=><Badge tone={vacancyApplicationTone(r.status)}>{label(r.status)}</Badge>},
   {key:'reviewedBy',header:'Reviewed by',render:r=>r.reviewedBy||'—'},{key:'reviewedAt',header:'Reviewed on',render:r=>stamp(r.reviewedAt)},
   {key:'profile',align:'action',header:'Profile',render:r=><Button data-application-id={r.id} size="sm" disabled={busy} onClick={()=>{setSelected(r.id);setReviewStatus(r.status==='applied'?'shortlisted':r.status);setError('');}}>View profile</Button>}]} rows={list.data?.items??[]} loading={list.loading} error={list.error} onRetry={list.reload} empty="No applications yet"/>
  <Pager page={page} pageSize={SIZE} total={list.data?.total??0} onPage={setPage} loading={list.loading} error={list.error} disabled={busy}/></div>}
  {selected&&<div className="profile-back" ref={profileRef} tabIndex={-1} aria-label="Applicant profile"><Button size="sm" disabled={busy} onClick={()=>setSelected(null)}>← Applications</Button></div>}
  {selected&&((!detail.data||detail.data.id!==selected)?<ResourceState loading={detail.loading||!detail.error} error={detail.error} onRetry={detail.reload}/>:<section className="stack applicant-review">
   <small className="muted">Applied on {stamp(detail.data.appliedAt)}</small>
   <CandidateProfile key={detail.data.id} application={detail.data}/>
   {detail.data.canReview?<div className="applicant-review-actions"><Field as="select" label="Application status" value={reviewStatus} options={['shortlisted','selected','rejected'].map(value=>({value,label:label(value)}))} onChange={e=>setReviewStatus(e.target.value)} disabled={busy}/>
   <Button variant="primary" onClick={review} busy={busy} size="sm" disabled={detail.loading||reviewStatus===detail.data.status}>Save review</Button></div>:<div className="row"><span>Application status:</span><Badge tone={vacancyApplicationTone(detail.data.status)}>{label(detail.data.status)}</Badge></div>}
  </section>)}
 </div></Modal>;
}
// Current employee information is separate from the immutable application snapshot.
function CandidateProfile({application}){
 const employeeId=application.employeeProfileId,[page,setPage]=useState(1);
 const current=useResource(employeeId?`/employees/${employeeId}/profile`:null,{page,pageSize:10});
 return <>
  {employeeId?<div className="stack candidate-current-profile">
   <h2>Current employee profile</h2>
   {current.error?<ResourceState error={current.error} onRetry={current.reload}/>:current.data?.id!==employeeId?<ResourceState variant="profile" loading={current.loading}/>:<>
    {current.data.canManage===false&&<small className="muted">Some personal details are restricted by your employee permissions.</small>}
    <EmployeeProfileDetails profile={current.data} page={page} onPage={setPage} loading={current.loading} readOnly/>
   </>}
  </div>:<small className="muted">The current employee profile and attachments are restricted by your employee permissions.</small>}
  {employeeId?<details className="applicant-extra applicant-snapshot"><summary>Profile at application</summary><ApplicantProfile profile={application.profile}/></details>:<div className="applicant-snapshot"><h2>Profile at application</h2><ApplicantProfile profile={application.profile}/></div>}
 </>;
}
function ApplicantProfile({profile:p}){
 const facts=[['Name',p.fullName],['Employee ID',p.employeeCode],['Username',p.username],['Gender',p.gender?label(p.gender):null],['Date of birth',p.dateOfBirth],['Field of study',p.fieldOfStudy],['Department',p.department],['Position',p.position],['Email',p.email],['Phone',p.phone],['Employment type',employmentLabel(p.employmentType)],['Joined',p.startDate],['Experience in company',tenure(p.startDate,p.today)],['Shift',p.shift]];
 return <><dl className="profile-facts">{facts.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value||'—'}</dd></div>)}</dl>
  <details className="applicant-extra"><summary>Experience</summary><p className="profile-summary">{p.experienceSummary||'Not provided'}</p></details><details className="applicant-extra"><summary>Position history</summary>
  <Table caption="Applicant position history" columns={[{key:'department',header:'Department'},{key:'position',header:'Position'},{key:'recordedOn',header:'Recorded on'}]} rows={p.positionHistory} empty="No position history"/></details>
 </>;
}
