import {useEffect,useRef,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import {Plus} from 'lucide-react';
import {useAuth,usePermission} from '../api/auth.jsx';
import {useRequestUnread,unreadLabel} from '../api/requestUnread.jsx';
import {post,patch} from '../api/client.js';
import {useResource,ResourceState} from './payrollResource.jsx';
import {PageHeading,PageToolbar,SectionTabs} from '../components/PageLayout.jsx';
import {EmptyState} from '../components/FeedbackState.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import FormSection from '../components/FormSection.jsx';
import Modal from '../components/Modal.jsx';
import AttachmentDownload from '../components/AttachmentDownload.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';
import {useToast} from '../components/Toast.jsx';
import {requestPriorities,requestStatuses,priorityLabel,requestStatusLabel,requestStatusTone,requestPriorityTone,newRequestForm,parseRequestForm,requestTypeForm,parseRequestTypeForm,requestActionInfo,visibleRequestActions,parseRequestAction} from './departmentRequestForm.js';

const PATH='/requests',PAGE=20;
const labelDepartment=d=>d.code+' · '+d.name;
const Status=({value})=><Badge tone={requestStatusTone(value)}>{requestStatusLabel(value)}</Badge>;
const Priority=({value})=><Badge tone={requestPriorityTone(value)}>{priorityLabel(value)}</Badge>;
const errorText=e=>Object.values(e.fields??{})[0]||e.message;
const numberOrDash=(value,loading)=>loading?'—':value??'—';

export default function DepartmentRequests(){
  const manageTypes=usePermission('requests.types.manage'),readInbox=usePermission('requests.inbox.read');
  const query=new URLSearchParams(useLocation().search);
  const linkedId=readInbox&&query.get('view')==='inbox'?positiveId(query.get('requestId')):null;
  const [tab,setTab]=useState(()=>linkedId?'inbox':'mine'),[initialId,setInitialId]=useState(linkedId);
  const changeTab=value=>{if(value!==tab){setInitialId(null);setTab(value);}};
  const {counts}=useRequestUnread();
  const tabLabel=(label,count)=>count>0?label+' ('+unreadLabel(count)+')':label;
  const tabs=[['mine',tabLabel('My requests',counts?.mine)],...(readInbox?[['inbox',tabLabel('Incoming requests',counts?.inbox)]]:[]),...(manageTypes?[['types','Request types']]:[])];
  const current=tabs.some(([key])=>key===tab)?tab:'mine';
  return <section className="stack department-requests-page">
    <PageHeading title="Requests" actions={tabs.length>1?<SectionTabs label="Request sections" value={current} onChange={changeTab} items={tabs}/>:null}/>
    {current==='types'?<TypeCatalog/>:<MyRequests key={current} inbox={current==='inbox'} initialId={current==='inbox'?initialId:null}/>}
  </section>;
}
function Summary({summary,loading,inbox=false}){
  return <div className="department-request-summary" aria-label={inbox?'Incoming requests summary':'My requests summary'} aria-busy={loading||undefined}>
    {[[inbox?'Incoming requests':'Total requests','total'],['Pending','pending'],['In progress','inProgress'],['Completed','completed']].map(([label,key])=>
      <div className="card department-request-metric" key={key}><small className="muted">{label}</small><strong>{numberOrDash(summary?.[key],loading)}</strong></div>)}
  </div>;
}
function MyRequests({inbox=false,initialId=null}){
  const [page,setPage]=useState(1),[search,setSearch]=useState(''),[department,setDepartment]=useState(''),[priority,setPriority]=useState(''),[status,setStatus]=useState(''),[activity,setActivity]=useState('all'),[dialog,setDialog]=useState(()=>initialId?{kind:'detail',id:initialId}:null);
  const {counts,refreshUnread}=useRequestUnread(),unreadCount=inbox?counts?.inbox:counts?.mine;
  const list=useResource(inbox?PATH+'/inbox':PATH,{page,pageSize:PAGE,search,departmentId:department,priority,status,unreadOnly:activity==='unread'});
  const lastCount=useRef(unreadCount);
  useEffect(()=>{if(lastCount.current!==unreadCount){lastCount.current=unreadCount;list.reload();}},[unreadCount,list.reload]);
  const {data,loading,error}=list;
  const change=(setter,value)=>{setter(value);setPage(1);};
  const columns=[
    {key:'requestCode',header:'Request ID',className:'nowrap',render:r=><span className="request-id-cell"><strong>{r.requestCode}</strong>{r.unread&&<Badge tone="warn">Unread</Badge>}</span>},
    ...(inbox?[
      {key:'requesterEmployeeCode',header:'Employee ID',className:'nowrap',render:r=>r.requesterEmployeeCode??'—'},
      {key:'requesterName',header:'Requester',render:r=><strong className="department-request-text">{r.requesterName}</strong>},
      {key:'requesterDepartmentName',header:'Requester’s department',render:r=>r.requesterDepartmentName??'—'}
    ]:[]),
    {key:'subject',header:'Subject',render:r=><strong className="department-request-text">{r.subject}</strong>},
    {key:'departmentName',header:'Receiving department',render:r=><span className="department-request-text">{r.departmentName}</span>},
    {key:'requestTypeName',header:'Request type',render:r=><span className="department-request-text">{r.requestTypeName}</span>},
    {key:'priority',header:'Priority',render:r=><Priority value={r.priority}/>},
    {key:'submittedOn',header:'Submitted',className:'nowrap'},
    {key:'requiredBy',header:'Required by',className:'nowrap',render:r=>r.requiredBy??'—'},
    {key:'status',header:'Status',render:r=><Status value={r.status}/>},
    {key:'actions',header:<span className="sr-only">Actions</span>,align:'action',render:r=><Button size="sm" onClick={()=>setDialog({kind:'detail',id:r.id})}>View</Button>}
  ];
  function saved(r){refreshUnread();list.reload();setPage(1);setDialog({kind:'detail',id:r.id});}
  return <div className="stack">
    <Summary summary={error?null:data?.summary} loading={loading} inbox={inbox}/>
    <PageToolbar label={inbox?'Incoming requests filters':'My requests filters and actions'}>
      <Field label={inbox?'Search incoming requests':'Search requests'} type="search" placeholder={inbox?'Request ID, employee ID, name or subject':'Request ID, subject or department'} maxLength={200} value={search} onChange={e=>change(setSearch,e.target.value)}/>
      <Field label="Receiving department filter" hideLabel as="select" placeholder="All departments" options={(data?.departments??[]).map(d=>({value:d.id,label:labelDepartment(d)}))} value={department} onChange={e=>change(setDepartment,e.target.value)}/>
      <Field label="Status filter" hideLabel as="select" placeholder="All statuses" options={requestStatuses} value={status} onChange={e=>change(setStatus,e.target.value)}/>
      <Field label="Priority filter" hideLabel as="select" placeholder="All priorities" options={requestPriorities} value={priority} onChange={e=>change(setPriority,e.target.value)}/>
      <Field as="select" label="Activity filter" hideLabel options={[{value:'all',label:'All activity'},{value:'unread',label:'Unread only'}]} value={activity} onChange={e=>change(setActivity,e.target.value)}/>
      {!inbox&&<Button variant="primary" size="sm" onClick={()=>setDialog({kind:'new'})}><Plus size={16} aria-hidden="true"/> New request</Button>}
    </PageToolbar>
    <Table caption={inbox?'Incoming requests':'My requests'} columns={columns} rows={data?.items??[]} loading={loading} error={error} onRetry={list.reload} empty={inbox?'No incoming requests found.':'No requests found.'}/>
    <Pager page={page} pageSize={PAGE} total={data?.total??0} onPage={setPage} loading={loading} error={error}/>
    {dialog?.kind==='new'&&!inbox&&<NewRequest today={data?.companyToday} onClose={()=>setDialog(null)} onSaved={saved}/>}
    {dialog?.kind==='detail'&&<RequestDetail key={dialog.id} inbox={inbox} id={dialog.id} onClose={()=>setDialog(null)} onChanged={list.reload}/>}
  </div>;
}
function DepartmentMatches({search,page,onPage,onChoose,manageOnly,disabled,error}){
  const result=useResource(PATH+'/departments',{page,pageSize:PAGE,search,manageTypesOnly:manageOnly});
  const items=result.data?.items??[];
  if(result.loading||result.error)return <ResourceState {...result} onRetry={result.reload}/>;
  return <>
    {items.length?<Field as="select" label="Receiving department" required placeholder="Select department" options={items.map(d=>({value:d.id,label:labelDepartment(d)}))}
      value="" disabled={disabled} error={error} onChange={e=>{const item=items.find(i=>String(i.id)===e.target.value);if(item)onChoose(item);}}/>:
      <EmptyState>{manageOnly?'No departments available for your request type management scope.':'No departments match your search.'}</EmptyState>}
    {(result.data?.total>PAGE||page>1)&&<Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={onPage} disabled={disabled}/>}
  </>;
}
function DepartmentPicker({department,onChoose,manageOnly=false,disabled=false,error}){
  const [search,setSearch]=useState(''),[page,setPage]=useState(1);
  return <div className="stack">
    {department?<div className="card row between wrap">
      <div><small className="muted block">Receiving department</small><strong className="department-request-text">{labelDepartment(department)}</strong></div>
      <Button size="sm" disabled={disabled} onClick={()=>{onChoose(null);setSearch('');setPage(1);}}>Change department</Button>
    </div>:<>
      <Field label="Search departments" type="search" placeholder="Find department by code or name" value={search} maxLength={160} disabled={disabled}
        onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      <DepartmentMatches key={JSON.stringify([search.trim(),page,manageOnly])} search={search.trim()} page={page} onPage={setPage} onChoose={onChoose} manageOnly={manageOnly} disabled={disabled} error={error}/>
    </>}
    {department&&error&&<small className="field-error" role="alert">{error}</small>}
  </div>;
}
function TypePicker({department,type,onChoose,disabled,error}){
  const [search,setSearch]=useState(''),[page,setPage]=useState(1);
  const result=useResource(PATH+'/types',{departmentId:department.id,page,pageSize:PAGE,search});
  const items=result.loading||result.error?[]:result.data?.items??[];
  // Keep the chosen snapshot visible even if the user searches another page.
  // Catalog changes are still rechecked by the server at submission.
  const options=[{value:'general',label:'General request'},...(type&&!items.some(i=>i.id===type.id)?[{value:type.id,label:type.name}]:[]),
    ...items.map(i=>({value:i.id,label:i.name}))];
  const refreshed=type&&items.find(i=>i.id===type.id&&(i.version!==type.version||!type.active));
  return <div className="stack">
    <Field label="Search request types" type="search" placeholder="Find a request type" maxLength={160} value={search} disabled={disabled}
      onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
    <Field label="Request type" as="select" options={options} value={type?.id??'general'} disabled={disabled} error={error}
      onChange={e=>{if(e.target.value==='general')onChoose(null);else{const item=items.find(i=>String(i.id)===e.target.value);if(item)onChoose(item);}}}/>
    {refreshed&&<Button size="sm" disabled={disabled} onClick={()=>onChoose(refreshed)}>Use updated request type</Button>}
    {type?.description&&<small className="muted department-request-text">{type.description}</small>}
    <ResourceState {...result} onRetry={result.reload}/>
    {(result.data?.total>PAGE||page>1)&&<Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={setPage} disabled={disabled}/>}
  </div>;
}
function NewRequest({today,onClose,onSaved}){
  const {user}=useAuth(),toast=useToast();
  const [department,setDepartment]=useState(null),[type,setType]=useState(null),[form,setForm]=useState(newRequestForm),
    [fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false),[catalogKey,setCatalogKey]=useState(0);
  function chooseDepartment(value){setDepartment(value);setType(null);setFields({});setError('');}
  function chooseType(value){setType(value);setFields(f=>({...f,requestTypeId:undefined}));setError('');}
  function set(key,value){setForm(f=>({...f,[key]:value}));setFields(f=>({...f,[key]:undefined}));}
  async function submit(e){
    e.preventDefault();if(busy)return;
    const parsed=parseRequestForm(form,department,type,today);setFields(parsed.fields);setError('');
    if(!parsed.body)return;
    setBusy(true);
    try{const saved=await post(PATH,parsed.body);toast.success('Request submitted');onSaved(saved);}
    catch(e){
      setFields(e.fields??{});setError(errorText(e));
      if(e.status===409&&e.fields?.requestTypeId){setType(t=>t?{...t,active:false}:null);setCatalogKey(k=>k+1);} // keep invalid snapshot explicit, not silently General
    }finally{setBusy(false);}
  }
  return <Modal wide open title="New request" onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} type="submit" form="department-request-form">Submit request</Button>
  </>}>
    <form className="stack" id="department-request-form" noValidate onSubmit={submit}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <div className="muted">Submitting as {user.fullName}</div>
      <FormSection title="Destination">
        <DepartmentPicker department={department} onChoose={chooseDepartment} disabled={busy} error={fields.departmentId}/>
        {department&&<TypePicker key={department.id+':'+catalogKey} department={department} type={type} onChoose={chooseType} disabled={busy} error={fields.requestTypeId}/>}
      </FormSection>
      <FormSection title="Request details" grid>
        <Field label="Subject" className="full" required maxLength={200} value={form.subject} error={fields.subject} disabled={busy} onChange={e=>set('subject',e.target.value)}/>
        <Field label="Priority" as="select" options={requestPriorities} value={form.priority} disabled={busy} error={fields.priority} onChange={e=>set('priority',e.target.value)}/>
        <Field label="Required-by date" type="date" min={today||undefined} value={form.requiredBy} disabled={busy} error={fields.requiredBy} onChange={e=>set('requiredBy',e.target.value)}/>
        <Field label="Details" as="textarea" className="full" rows={5} required maxLength={5000} value={form.description} error={fields.description} disabled={busy} onChange={e=>set('description',e.target.value)}/>
      </FormSection>
      <small className="muted">The receiving department will receive this request directly. Submitted details cannot be edited.</small>
    </form>
  </Modal>;
}
function RequestHistory({events=[]}){
  return <section className="stack department-request-history">
    <h3>Request history</h3>
    {events.length===0?<EmptyState>No status history recorded.</EmptyState>:<ol className="department-request-timeline">
      {events.map(e=><li key={e.id}>
        <div className="row between wrap">
          <Badge tone={requestStatusTone(e.toStatus)}>{e.fromStatus==null?'Submitted':requestStatusLabel(e.toStatus)}</Badge>
          <time className="muted" dateTime={e.occurredAt}>{e.occurredOn} · {e.occurredTime}</time>
        </div>
        <strong className="department-request-text">{e.actorName}</strong>
        {e.note&&<p className="department-request-note">{e.note}</p>}
      </li>)}
    </ol>}
  </section>;
}
function RequestActionForm({action,note,onChange,error,busy,onSubmit}){
  const info=requestActionInfo[action];
  return <form id="request-status-form" className="stack" onSubmit={onSubmit} noValidate>
    <p>{info.message}</p>
    <Field label={info.noteLabel} as="textarea" rows={3} maxLength={2000} required={!!info.required} hint="Visible to the requester and authorized receiving department officers." value={note} disabled={busy} error={error} onChange={e=>onChange(e.target.value)}/>
  </form>;
}
function RequestDetail({id,onClose,onChanged,inbox=false}){
  const path=PATH+(inbox?'/inbox/':'/')+id,resource=useResource(path),toast=useToast();
  const [selected,setSelected]=useState(null),[note,setNote]=useState(''),[noteError,setNoteError]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const r=resource.data,available=r&&!resource.error&&!resource.loading;
  const {refreshUnread}=useRequestUnread(),seen=useRef(0);
  const activityId=available?r.latestActivityId:0;
  useEffect(()=>{
    if(!activityId||activityId<=seen.current)return;
    let active=true;
    post(path+'/read',{activityId}).then(()=>{if(active){seen.current=Math.max(seen.current,activityId);onChanged();}refreshUnread();}).catch(()=>{});
    return()=>{active=false;};
  },[path,activityId,onChanged,refreshUnread]);
  const actions=available?visibleRequestActions(r,inbox):[];
  const action=selected&&actions.includes(selected.key)&&selected.version===r?.version?selected.key:null;
  function choose(key){setSelected(key?{key,version:r.version}:null);setNote('');setNoteError('');setError('');}
  async function submit(e){
    e.preventDefault();if(busy||!available||!action)return;
    const parsed=parseRequestAction(action,selected.version,note);setNoteError(parsed.fields.note??'');setError(parsed.fields.action??'');
    if(!parsed.body)return;
    setBusy(true);
    try{
      await post(path+'/'+action,parsed.body);refreshUnread();toast.success(requestActionInfo[action].success);choose(null);resource.reload();onChanged();
    }catch(e){
      setError(errorText(e));setNoteError(e.fields?.note??'');
      if([403,404,409].includes(e.status)){setSelected(null);resource.reload();onChanged();}
    }finally{setBusy(false);}
  }
  return <Modal open wide title={r?.requestCode??'Request details'} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Close</Button>
    {available&&!action&&<Button disabled={busy} onClick={()=>{resource.reload();refreshUnread();}}>Refresh</Button>}
    {available&&(action?<>
      <Button disabled={busy} onClick={()=>choose(null)}>Back</Button>
      <Button variant={requestActionInfo[action].danger?'danger':'primary'} busy={busy} type="submit" form="request-status-form">{requestActionInfo[action].confirm}</Button>
    </>:actions.map(key=><Button key={key} disabled={busy} variant={key==='reject'||key==='cancel'?'default':'primary'} onClick={()=>choose(key)}>{requestActionInfo[key].label}</Button>))}
  </>}>
    <ResourceState {...resource} onRetry={resource.reload}/>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {available&&<div className="stack">
      <div className="row between wrap"><h3 className="department-request-text">{r.subject}</h3><Status value={r.status}/></div>
      <dl className="department-request-details">
        {[[ 'Requester',r.requesterName ],[ 'Employee ID',r.requesterEmployeeCode ],[ 'Requester’s department',r.requesterDepartmentName ],
          [ 'Receiving department',r.departmentCode+' · '+r.departmentName ],[ 'Request type',r.requestTypeName ],[ 'Priority',<Priority value={r.priority}/> ],
          [ 'Submitted',r.submittedOn ],[ 'Required by',r.requiredBy ]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'—'}</dd></div>)}
        <div className="full"><dt>Details</dt><dd>{r.description}</dd></div>
        {r.statusNote&&!r.history?.length&&<div className="full"><dt>Decision / withdrawal note</dt><dd>{r.statusNote}</dd></div>}
      </dl>
      {inbox&&r.isOwnRequest&&['pending','accepted','in_progress'].includes(r.status)&&<small className="muted">You submitted this request. Another authorized officer must handle it.</small>}
      {selected&&!action&&<small className="muted" role="status">The request changed. Review the latest status before continuing.</small>}
      {action&&<RequestActionForm action={action} note={note} onChange={value=>{setNote(value);setNoteError('');}} error={noteError} busy={busy} onSubmit={submit}/>}
      <RequestHistory events={r.history??[]}/>
      {!action&&<RequestCommunication request={r} path={path} busy={busy} setBusy={setBusy} onChanged={()=>{resource.reload();onChanged();refreshUnread();}}/>}
    </div>}
  </Modal>;
}
const REQUEST_FILE_ACCEPT='.pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp';
function readFileBase64(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(new Error('Could not read the file'));
    reader.onabort=()=>reject(new Error('File reading cancelled'));
    reader.readAsDataURL(file);
  });
}
function RequestCommunication({request,path,busy,setBusy,onChanged}){
  const [comment,setComment]=useState(''),[file,setFile]=useState(null),[inputKey,setInputKey]=useState(0),[error,setError]=useState(''),[operation,setOperation]=useState('');
  const toast=useToast(),canWrite=request.canCommunicate===true;
  const comments=request.comments??[],attachments=request.attachments??[];
  async function save(kind,e){
    e.preventDefault();if(busy||!canWrite)return;setError('');
    if(kind==='comments'&&(!comment.trim()||comment.trim().length>2000)){setError('Enter a comment of 1–2,000 characters');return;}
    if(kind==='attachments'&&(!file||!file.size||file.size>5*1024*1024)){setError('Choose a file between 1 byte and 5 MB');return;}
    setBusy(true);setOperation(kind);
    try{
      const body=kind==='comments'?{comment:comment.trim()}:{fileName:file.name,fileBase64:await readFileBase64(file)};
      await post(path+'/'+kind,body);
      if(kind==='comments')setComment('');else{setFile(null);setInputKey(k=>k+1);}
      toast.success(kind==='comments'?'Comment added':'Attachment added');onChanged();
    }catch(e){setError(errorText(e));if([403,404,409].includes(e.status)){toast.error(errorText(e));onChanged();}}
    finally{setBusy(false);setOperation('');}
  }
  const columns=[
    {key:'fileName',header:'Document',render:a=><strong className="department-request-text">{a.fileName}</strong>},
    {key:'byteSize',header:'Size',className:'nowrap',render:a=>Math.max(1,Math.ceil(a.byteSize/1024))+' KB'},
    {key:'actorName',header:'Uploaded by',render:a=><span className="department-request-text">{a.actorName}</span>},
    {key:'occurredOn',header:'Uploaded',className:'nowrap'},
    {key:'download',header:<span className="sr-only">Download</span>,align:'action',render:a=><AttachmentDownload path={path+'/attachments/'+a.id+'/download'} fileName={a.fileName} disabled={busy}/>}
  ];
  return <section className="stack department-request-communication">
    <h3>Comments ({comments.length})</h3>
    {!comments.length?<EmptyState>No comments yet.</EmptyState>:<ol className="department-request-timeline department-request-comments">
      {comments.map(c=><li key={c.id}><div className="row between wrap"><strong className="department-request-text">{c.actorName}</strong><time className="muted" dateTime={c.occurredAt}>{c.occurredOn} · {c.occurredTime}</time></div><p className="department-request-note">{c.comment}</p></li>)}
    </ol>}
    {canWrite&&comments.length<200&&<form className="stack" onSubmit={e=>save('comments',e)}>
      <Field as="textarea" label="Add comment" rows={2} maxLength={2000} required value={comment} disabled={busy} onChange={e=>setComment(e.target.value)}/>
      <div className="row end"><Button variant="primary" size="sm" type="submit" disabled={busy||!comment.trim()} busy={operation==='comments'}>Post comment</Button></div>
    </form>}
    <h3>Attachments ({attachments.length})</h3>
    <Table density="embedded" caption="Request attachments" rows={attachments} columns={columns} empty="No attachments yet."/>
    {canWrite&&attachments.length<20&&<form className="department-request-upload" onSubmit={e=>save('attachments',e)}>
      <Field key={inputKey} type="file" label="Choose attachment" accept={REQUEST_FILE_ACCEPT} required disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)} hint="PDF, Word, Excel or image · Maximum 5 MB per file"/>
      <Button variant="primary" size="sm" type="submit" disabled={busy||!file} busy={operation==='attachments'}>Upload</Button>
    </form>}
    {canWrite&&<small className="muted">Shared only with the requester and authorized receiving department. Comments and documents cannot be edited or removed.</small>}
    {!canWrite&&<small className="muted">{['pending','accepted','in_progress'].includes(request.status)?'You have read-only communication access in this view.':'This request is closed. Comments and documents are read-only.'}</small>}
    {error&&<p className="form-error" role="alert">{error}</p>}
  </section>;
}
function TypeCatalog(){
  const [department,setDepartment]=useState(null);
  return <div className="stack">
    <DepartmentPicker department={department} onChoose={setDepartment} manageOnly/>
    {department&&<DepartmentTypes key={department.id} department={department}/>}
  </div>;
}
function DepartmentTypes({department}){
  const [search,setSearch]=useState(''),[page,setPage]=useState(1),[activeOnly,setActiveOnly]=useState(false),[editing,setEditing]=useState(null);
  const result=useResource(PATH+'/types',{departmentId:department.id,includeInactive:!activeOnly,search,page,pageSize:PAGE});
  const canManage=!result.loading&&!result.error&&result.data?.canManage;
  const columns=[
    {key:'name',header:'Request type',render:r=><strong className="department-request-text">{r.name}</strong>},
    {key:'description',header:'Description',render:r=><span className="department-request-text">{r.description||'—'}</span>},
    {key:'active',header:'Status',render:r=><Badge tone={r.active?'ok':'neutral'}>{r.active?'Active':'Inactive'}</Badge>},
    {key:'actions',header:<span className="sr-only">Actions</span>,align:'action',render:r=>canManage?<Button size="sm" onClick={()=>setEditing({type:r})}>Edit</Button>:null}
  ];
  return <div className="stack">
    <PageToolbar label="Request type filters and actions">
      <Field label="Search request types" type="search" placeholder="Search request types" value={search} maxLength={160} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      <Field as="select" label="Type status filter" hideLabel value={activeOnly?'active':'all'} options={[{value:'all',label:'All types'},{value:'active',label:'Active types'}]}
        onChange={e=>{setActiveOnly(e.target.value==='active');setPage(1);}}/>
      {canManage&&<Button size="sm" variant="primary" onClick={()=>setEditing({type:null})}><Plus size={16} aria-hidden="true"/> Add type</Button>}
    </PageToolbar>
    <small className="muted">General request is always available, even without a configured type.</small>
    <Table caption="Department request types" columns={columns} rows={result.data?.items??[]} loading={result.loading} error={result.error} onRetry={result.reload} empty="No customized request types found."/>
    <Pager page={page} pageSize={PAGE} total={result.data?.total??0} onPage={setPage} loading={result.loading} error={result.error}/>
    {editing&&<TypeEditor department={department} type={editing.type} onClose={()=>setEditing(null)} onSaved={()=>{setEditing(null);setPage(1);result.reload();}}/>}
  </div>;
}
function TypeEditor({department,type,onClose,onSaved}){
  const [form,setForm]=useState(()=>requestTypeForm(type)),[fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false),toast=useToast();
  function set(key,value){setForm(f=>({...f,[key]:value}));setFields(f=>({...f,[key]:undefined}));}
  async function save(e){
    e.preventDefault();if(busy)return;const parsed=parseRequestTypeForm(form,department,type);
    setFields(parsed.fields);setError('');if(!parsed.body)return;setBusy(true);
    try{if(type)await patch(PATH+'/types/'+type.id,parsed.body);else await post(PATH+'/types',parsed.body);toast.success('Request type saved');onSaved();}
    catch(e){setFields(e.fields??{});setError(errorText(e));}finally{setBusy(false);}
  }
  return <Modal open title={type?'Edit request type':'Add request type'} onClose={onClose} dismissible={!busy} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="request-type-form" busy={busy}>Save</Button>
  </>}>
    <form id="request-type-form" className="stack" noValidate onSubmit={save}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <Field label="Receiving department" value={labelDepartment(department)} readOnly/>
      <Field label="Request type name" required value={form.name} maxLength={120} disabled={busy} error={fields.name} onChange={e=>set('name',e.target.value)}/>
      <Field label="Description" as="textarea" rows={3} maxLength={1000} disabled={busy} value={form.description} error={fields.description} onChange={e=>set('description',e.target.value)}/>
      {type&&<label className="row"><input type="checkbox" checked={form.active} disabled={busy} onChange={e=>set('active',e.target.checked)}/> Active request type</label>}
      {type&&<small className="muted">Existing requests retain the original type name. Inactive types cannot be selected for new requests.</small>}
    </form>
  </Modal>;
}
