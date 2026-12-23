import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import {useState} from 'react';
import {Plus,Download} from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';
import { letterStatusTone } from '../components/statusTone.js';
import {usePermission} from '../api/auth.jsx';
import {getFile,post,put} from '../api/client.js';
import {useResource,ResourceState} from './payrollResource.jsx';
import {LETTER_KINDS,LETTER_LABELS,requiresLetterSource,letterTokens,templateProblem} from '../../../shared/letters.mjs';

const kinds=LETTER_KINDS.map(([value,label])=>({value,label}));
const statuses=[{value:'draft',label:'Draft'},{value:'pending',label:'Pending approval'},{value:'issued',label:'Issued'}];
const statusLabel=s=>statuses.find(x=>x.value===s)?.label??s;
const contents=l=>({subject:l.subject,body:l.body,signatoryName:l.signatoryName,signatoryTitle:l.signatoryTitle});
const errorText=e=>Object.values(e.fields??{})[0]||e.message;
const PAGE=20;
function Status({value}){return <Badge tone={letterStatusTone(value)}>{statusLabel(value)}</Badge>;}
function ErrorText({error}){return error?<p className="form-error" role="alert">{error}</p>:null;}
function ContentFields({value,onChange,disabled}){
 const field=(key,label,props={})=><Field label={label} value={value[key]??''} disabled={disabled} onChange={e=>onChange({...value,[key]:e.target.value})} {...props}/>;
 return <div className="form-grid">{field('subject','Subject',{className:'full',maxLength:240,required:true})}
 {field('body','Letter body',{as:'textarea',rows:12,className:'full',maxLength:12000,required:true})}
 {field('signatoryName','Signatory name',{maxLength:120})}{field('signatoryTitle','Designation',{maxLength:120})}</div>;
}
function Preview({letter}){
 return <article className="card stack" aria-label="Letter preview" style={{overflowWrap:'anywhere'}}>
  <div style={{textAlign:'center',whiteSpace:'pre-wrap'}}><h2>{letter.companyName}</h2>{letter.letterhead&&<p>{letter.letterhead}</p>}</div>
  <hr/><div className="row between wrap"><span>{letter.reference||'Reference assigned on approval'}</span><span>{letter.issuedOn||'Draft – not issued'}</span></div>
  <p>To: {letter.employeeName} ({letter.employeeCode})</p><strong>{letter.subject}</strong>
  <div style={{whiteSpace:'pre-wrap'}}>{letter.body}</div>
  <div>Sincerely,<p><strong>{letter.signatoryName||'Signatory name'}</strong><br/>{letter.signatoryTitle||'Designation'}</p></div>
 </article>;
}
export default function Letters(){
 const read=usePermission('letters.read'),manage=usePermission('letters.manage'),configure=usePermission('letters.templates.manage');
 const query=new URLSearchParams(useLocation().search),letterId=positiveId(query.get('letterId'));
 const [tab,setTab]=useState(read?'letters':'templates'),[page,setPage]=useState(1),[search,setSearch]=useState(''),[kind,setKind]=useState(''),[status,setStatus]=useState(()=>query.get('status')==='pending'?'pending':'');
 const [dialog,setDialog]=useState(()=>read&&letterId?{type:'detail',id:letterId}:null);
 const list=useResource(read&&tab==='letters'?'/letters':null,{page,pageSize:PAGE,search,kind,status});
 const templates=useResource((manage||configure)&&(tab==='templates'||dialog?.type==='new')?'/letters/templates':null);
 const settings=useResource(configure&&tab==='settings'?'/letters/settings':null);
 const columns=[
  {key:'employee',header:'Employee',render:r=><><strong>{r.employeeName}</strong><small className="muted block">{r.employeeCode}</small></>},
  {key:'kind',header:'Letter type / subject',render:r=><><strong>{LETTER_LABELS[r.kind]}</strong><small className="muted block">{r.subject}</small></>},
  {key:'reference',header:'Reference',render:r=>r.reference||'—'},
  {key:'issuedOn',header:'Issued on',render:r=>r.issuedOn||'—'},
  {key:'status',header:'Status',render:r=><Status value={r.status}/>},
  {key:'actions',header:<span className="sr-only">Actions</span>,render:r=><Button size="sm" onClick={()=>setDialog({type:'detail',id:r.id})}>{r.canApprove?'Review':r.canEdit?'Edit / view':'View'}</Button>}
 ];
 const templateColumns=[{key:'name',header:'Template'},{key:'kind',header:'Letter type',render:r=>LETTER_LABELS[r.kind]},{key:'version',header:'Version'},{key:'active',header:'Status',render:r=><Badge tone={r.active?'ok':'neutral'}>{r.active?'Active':'Inactive'}</Badge>},{key:'actions',header:<span className="sr-only">Actions</span>,render:r=><Button size="sm" onClick={()=>setDialog({type:'template',template:r})}>Edit</Button>}];
 return <section className="stack">
  <div className="row between wrap"><h1>Letters</h1><div className="row wrap" role="group" aria-label="Letter sections">
   {read&&<Button size="sm" variant={tab==='letters'?'primary':'default'} aria-pressed={tab==='letters'} onClick={()=>setTab('letters')}>Letters</Button>}
   {configure&&<><Button size="sm" variant={tab==='templates'?'primary':'default'} aria-pressed={tab==='templates'} onClick={()=>setTab('templates')}>Templates</Button><Button size="sm" variant={tab==='settings'?'primary':'default'} aria-pressed={tab==='settings'} onClick={()=>setTab('settings')}>Letterhead</Button></>}
  </div></div>
  {tab==='letters'&&read&&<>
   <div className={manage?'toolbar letters-toolbar':'toolbar'}><Field type="search" label="Search letters" placeholder="Employee, subject or reference" value={search} maxLength={120} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
    <Field as="select" hideLabel label="Letter type" placeholder="All types" options={kinds} value={kind} onChange={e=>{setKind(e.target.value);setPage(1);}}/>
    <Field as="select" hideLabel label="Letter status" placeholder="All statuses" options={statuses} value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}/>
    {manage&&<Button variant="primary" size="sm" onClick={()=>setDialog({type:'new'})}><Plus size={16}/> New letter</Button>}
   </div>
   <Table caption="Employee letters" columns={columns} rows={list.data?.items??[]} loading={list.loading} error={list.error} onRetry={list.reload} empty="No letters found."/>
   <Pager page={page} pageSize={PAGE} total={list.data?.total??0} onPage={setPage} disabled={list.loading}/>
  </>}
  {tab==='templates'&&configure&&<><div className="row between wrap"><h2>Letter templates</h2><Button variant="primary" size="sm" onClick={()=>setDialog({type:'template'})}><Plus size={16}/> Add template</Button></div><Table caption="Letter templates" columns={templateColumns} rows={templates.data?.items??[]} loading={templates.loading} error={templates.error} onRetry={templates.reload} empty="No letter templates."/></>}
  {tab==='settings'&&configure&&<><ResourceState {...settings} onRetry={settings.reload}/>{!settings.loading&&!settings.error&&settings.data?.version&&<SettingsForm key={settings.data.version} settings={settings.data} onSaved={settings.reload}/>}</>}
  {dialog?.type==='new'&&<NewLetter templates={templates} onClose={()=>setDialog(null)} onSaved={l=>{list.reload();setPage(1);setDialog({type:'detail',id:l.id});}}/>}
  {dialog?.type==='detail'&&<Detail id={dialog.id} onClose={()=>setDialog(null)} onChanged={list.reload}/>}
  {dialog?.type==='template'&&<TemplateForm template={dialog.template} onClose={()=>setDialog(null)} onSaved={()=>{templates.reload();setDialog(null);}}/>}
 </section>;
}
// No directory request is made until a nonblank employee ID or name is entered.
function EmployeeSearch({disabled,onChoose}){
 const [search,setSearch]=useState(''),[page,setPage]=useState(1);
 const term=search.trim();
 return <div className="stack">
  <Field type="search" label="Search by Employee ID or name" placeholder="Search by Employee ID or name" value={search} maxLength={120} disabled={disabled} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
  {term&&<EmployeeMatches key={JSON.stringify([term,page])} search={term} page={page} onPage={setPage} onChoose={onChoose} disabled={disabled}/>}
 </div>;
}
// Key the results by query and page so a previous search cannot offer stale matches.
function EmployeeMatches({search,page,onPage,onChoose,disabled}){
 const result=useResource('/letters/employees',{search,page,pageSize:PAGE});
 const items=result.data?.items??[],total=result.data?.total??0;
 if(result.loading)return <p className="muted" role="status">Searching employees…</p>;
 if(result.error)return <ResourceState {...result} onRetry={result.reload}/>;
 return <>{items.length?<Field as="select" label="Matching employees" placeholder="Select employee" value="" disabled={disabled}
  options={items.map(r=>({value:r.id,label:[r.employeeCode,r.employeeName,r.position].filter(Boolean).join(' · ')}))}
  onChange={e=>{const match=items.find(r=>String(r.id)===e.target.value);if(match)onChoose(match);}}/>:<p className="muted" role="status">No employees match your search.</p>}
  {(total>PAGE||page>1)&&<Pager page={page} pageSize={PAGE} total={total} onPage={onPage} disabled={disabled}/>}
 </>;
}
function NewLetter({templates,onClose,onSaved}){
 const [templateId,setTemplateId]=useState(''),[employee,setEmployee]=useState(null),[source,setSource]=useState(''),[preview,setPreview]=useState(null),[content,setContent]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const available=(templates.data?.items??[]).filter(t=>t.active);
 const selected=available.find(t=>String(t.id)===templateId);
 const kind=selected?.kind??'';
 const groups=kinds.map(k=>({label:k.label,options:available.filter(t=>t.kind===k.value).map(t=>({value:t.id,label:t.name}))})).filter(g=>g.options.length);
 const sources=useResource(!preview&&employee&&requiresLetterSource(kind)?'/letters/employees/'+employee.id+'/sources':null,{kind});
 const sourceOptions=(sources.data?.items??[]).map(s=>({value:s.id,label:s.label}));
 const sourceId=sourceOptions.some(s=>String(s.value)===source)?Number(source):null;
 async function generate(){
  setBusy(true);setError('');
  try{const p=await post('/letters/preview',{employeeId:employee.id,templateId:selected.id,sourceId:requiresLetterSource(kind)?sourceId:null});setPreview(p);setContent(contents(p));}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 async function save(){
  setBusy(true);setError('');
  try{const {employeeId,templateId,sourceId,templateVersion,settingsVersion,sourceFingerprint}=preview;const l=await post('/letters',{employeeId,templateId,sourceId,templateVersion,settingsVersion,sourceFingerprint,...content});onSaved(l);}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 return <Modal open wide title={preview?'Review and edit letter':'Generate employee letter'} onClose={onClose} dismissible={!busy} footer={<>
  <Button disabled={busy} onClick={onClose}>Cancel</Button>
  {preview?<><Button disabled={busy} onClick={()=>{setPreview(null);setError('');}}>Back</Button><Button variant="primary" busy={busy} disabled={!content.subject.trim()||!content.body.trim()} onClick={save}>Save draft</Button></>:<Button variant="primary" busy={busy} disabled={!employee||!selected||templates.loading||!!templates.error||(requiresLetterSource(kind)&&(sources.loading||!!sources.error||!sourceId))} onClick={generate}>Generate preview</Button>}
 </>}>
 <div className="stack">
 {preview?<><ContentFields value={content} onChange={setContent} disabled={busy}/><Preview letter={{...preview,...content}}/></>:<>
  <ResourceState {...templates} onRetry={templates.reload}/>
  <Field as="select" label="Letter template" disabled={busy||templates.loading||!!templates.error||!available.length} value={selected?.id??''} placeholder="Choose an active template" groups={groups} onChange={e=>{setTemplateId(e.target.value);setSource('');setError('');}}/>
  {employee?<div className="row between wrap"><strong>{employee.employeeName} · {employee.employeeCode}</strong><Button size="sm" disabled={busy} onClick={()=>{setEmployee(null);setSource('');setError('');}}>Change employee</Button></div>:<EmployeeSearch disabled={busy} onChoose={r=>{setEmployee(r);setSource('');setError('');}}/>}
  {employee&&requiresLetterSource(kind)&&<><ResourceState {...sources} onRetry={sources.reload}/><Field as="select" label="Recorded employee action" disabled={busy||sources.loading||!sourceOptions.length} placeholder="Choose an approved or applicable record" options={sourceOptions} value={source} onChange={e=>setSource(e.target.value)}/>{!sources.loading&&!sources.error&&!sourceOptions.length&&<p className="muted">No eligible recorded action. Complete the related employee action before generating this letter.</p>}</>}
 </>}
 <ErrorText error={error}/>
 </div></Modal>;
}
function Detail({id,onClose,onChanged}){
 const result=useResource('/letters/'+id);
 return result.loading||result.error||!result.data?<Modal open wide title="Employee letter" onClose={onClose}><ResourceState {...result} onRetry={result.reload}/></Modal>:<LetterDetail key={id} initial={result.data} onClose={onClose} onChanged={onChanged}/>;
}
function LetterDetail({initial,onClose,onChanged}){
 const [letter,setLetter]=useState(initial),[content,setContent]=useState(contents(initial)),[busy,setBusy]=useState(false),[error,setError]=useState(''),[returning,setReturning]=useState(false),[reason,setReason]=useState('');
 const dirty=JSON.stringify(content)!==JSON.stringify(contents(letter));
 function update(l){setLetter(l);setContent(contents(l));onChanged();}
 async function act(action){
  setBusy(true);setError('');
  try{
   let current=letter;
   if((action==='save'||action==='submit')&&dirty){current=await put('/letters/'+letter.id,{version:letter.version,...content});update(current);}
   if(action!=='save'){current=await post('/letters/'+letter.id+'/'+action,{version:current.version,...(action==='return'?{reason}: {})});update(current);}
   setReturning(false);setReason('');
  }catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 async function download(format){
  setBusy(true);setError('');
  try{const blob=await getFile('/letters/'+letter.id+'/download/'+format),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='letter-'+letter.id+'.'+format;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 return <Modal open wide title={LETTER_LABELS[letter.kind]} dismissible={!busy} onClose={onClose} footer={<>
  <Button disabled={busy} onClick={onClose}>Close</Button>
  {letter.canEdit&&<Button disabled={busy||!dirty||!content.subject.trim()||!content.body.trim()} onClick={()=>act('save')}>Save draft</Button>}
  {letter.canSubmit&&<Button variant="primary" busy={busy} disabled={!content.subject.trim()||!content.body.trim()||!content.signatoryName.trim()||!content.signatoryTitle.trim()} onClick={()=>act('submit')}>Submit for approval</Button>}
  {letter.canApprove&&(returning?<Button variant="primary" busy={busy} disabled={!reason.trim()} onClick={()=>act('return')}>Return draft</Button>:<><Button disabled={busy} onClick={()=>setReturning(true)}>Return for changes</Button><Button variant="primary" busy={busy} onClick={()=>act('approve')}>Approve & issue</Button></>)}
  {letter.status==='issued'&&<><Button disabled={busy} onClick={()=>download('pdf')}><Download size={16}/> PDF</Button><Button disabled={busy} onClick={()=>download('docx')}><Download size={16}/> Word</Button></>}
 </>}>
 <div className="stack"><div className="row between wrap"><Status value={letter.status}/><small className="muted">Created by {letter.createdBy}{letter.issuedBy?' · Issued by '+letter.issuedBy:''}</small></div>
 {letter.sourceLabel&&<p className="muted">Source: {letter.sourceLabel}</p>}
 {letter.returnNote&&<p className="form-error">Returned: {letter.returnNote}</p>}
 {letter.canEdit&&<ContentFields value={content} onChange={setContent} disabled={busy}/>}
 <Preview letter={{...letter,...content}}/>
 {returning&&<><Field as="textarea" label="Reason for returning" value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} disabled={busy}/><Button size="sm" disabled={busy} onClick={()=>setReturning(false)}>Cancel return</Button></>}
 {letter.canApprove&&!returning&&<p className="muted">Approval assigns the official reference and permanently locks the ERP copy.</p>}
 <ErrorText error={error}/></div></Modal>;
}
function TemplateForm({template,onClose,onSaved}){
 const [value,setValue]=useState(template??{kind:'custom',name:'',subject:'',body:'',active:true}),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const field=(key,label,props={})=><Field label={label} value={value[key]} disabled={busy} onChange={e=>setValue({...value,[key]:e.target.value})} {...props}/>;
 async function save(){
  const problem=templateProblem(value.kind,value.subject)||templateProblem(value.kind,value.body);
  if(problem){setError(problem);return;}
  setBusy(true);setError('');
  const {kind,name,subject,body,active,version}=value;
  try{if(template)await put('/letters/templates/'+template.id,{kind,name,subject,body,active,version});else await post('/letters/templates',{kind,name,subject,body,active});onSaved();}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 return <Modal open wide title={template?'Edit template':'Add template'} onClose={onClose} dismissible={!busy} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!value.name.trim()||!value.subject.trim()||!value.body.trim()} onClick={save}>Save template</Button></>}>
 <div className="stack">{field('kind','Letter type',{as:'select',options:kinds})}{field('name','Template name',{maxLength:100})}{field('subject','Subject',{maxLength:240})}{field('body','Default letter body',{as:'textarea',rows:12,maxLength:10000})}
 <div><strong>Available placeholders</strong><p className="muted" style={{overflowWrap:'anywhere'}}>{letterTokens(value.kind).map(t=>'{{'+t+'}}').join(' · ')}</p></div>
 <label className="row"><input type="checkbox" checked={value.active} disabled={busy} onChange={e=>setValue({...value,active:e.target.checked})}/> Active template</label><ErrorText error={error}/></div></Modal>;
}
function SettingsForm({settings,onSaved}){
 const [value,setValue]=useState(settings),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false);
 const field=(key,label,props={})=><Field label={label} value={value[key]} disabled={busy} onChange={e=>{setValue({...value,[key]:e.target.value});setSaved(false);}} {...props}/>;
 async function save(){setBusy(true);setError('');try{const updated=await put('/letters/settings',value);setValue(updated);setSaved(true);onSaved();}catch(e){setError(errorText(e));}finally{setBusy(false);}}
 return <div className="card stack"><h2>Company letterhead & reference</h2><div className="form-grid">
 {field('companyName','Company name',{maxLength:120})}{field('referencePrefix','Reference prefix',{maxLength:16,hint:'Uppercase letters, numbers and hyphens'})}
 {field('letterhead','Address and contact details',{as:'textarea',className:'full',rows:4,maxLength:500})}{field('signatoryName','Default signatory name',{maxLength:120})}{field('signatoryTitle','Default designation',{maxLength:120})}</div>
 <p className="muted">Reference example: {value.referencePrefix||'HR'}/YYYY/000001. Changes apply to new drafts, not issued letters.</p><ErrorText error={error}/>{saved&&<p role="status">Letterhead saved.</p>}<div><Button variant="primary" busy={busy} disabled={!value.companyName.trim()||!/^[A-Z0-9-]{1,16}$/.test(value.referencePrefix)} onClick={save}>Save letterhead</Button></div></div>;
}
