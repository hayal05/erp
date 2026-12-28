import {useEffect,useRef,useState} from 'react';
import {Paperclip} from 'lucide-react';
import {usePermission} from '../api/auth.jsx';
import {post} from '../api/client.js';
import {useResource} from './payrollResource.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Table,{Pager} from '../components/Table.jsx';
import AttachmentDownload from '../components/AttachmentDownload.jsx';
import {useToast} from '../components/Toast.jsx';
const SIZE=5,MAX=5*1024*1024,TYPE_MAX=100;
export const ATTACHMENT_ACCEPT='.pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp';
const titles={incoming:'Incoming attachments',outgoing:'Outgoing attachments'};
function base64(file,signal){return new Promise((resolve,reject)=>{
 const reader=new FileReader(),abort=()=>reader.abort();
 const finish=fn=>value=>{signal.removeEventListener('abort',abort);fn(value);};
 reader.onload=finish(()=>resolve(String(reader.result).split(',')[1]));reader.onerror=finish(()=>reject(new Error('Could not read the file')));reader.onabort=finish(()=>reject(new DOMException('Cancelled','AbortError')));
 if(signal.aborted){reject(new DOMException('Cancelled','AbortError'));return;}
 signal.addEventListener('abort',abort,{once:true});reader.readAsDataURL(file);
});}
export default function EmployeeAttachments({employeeId,direction,allowManage=true}){
 const canManage=usePermission('employees.manage')&&allowManage,[page,setPage]=useState(1),[documentType,setDocumentType]=useState(''),[file,setFile]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[inputKey,setInputKey]=useState(0);
 const request=useRef(null),toast=useToast();
 useEffect(()=>()=>request.current?.abort(),[]);
 const r=useResource(`/employees/${employeeId}/attachments`,{direction,page,pageSize:SIZE});
 const trimmedType=documentType.trim(),validType=trimmedType.length>0&&trimmedType.length<=TYPE_MAX&&!/\p{Cc}/u.test(trimmedType);
 function clearMessages(){setError('');setNotice('');}
 async function upload(e){
  e.preventDefault();if(!canManage||request.current)return;clearMessages();
  if(!validType){setError('Enter a document type of 1–100 characters');return;}
  if(!file||file.size>MAX||!file.size){setError('Choose a file between 1 byte and 5 MB');return;}
  const ctrl=new AbortController();request.current=ctrl;setBusy(true);
  const reset=()=>{setDocumentType('');setFile(null);setInputKey(n=>n+1);};
  try{await post(`/employees/${employeeId}/attachments`,{direction,documentType:trimmedType,fileName:file.name,fileBase64:await base64(file,ctrl.signal)},{signal:ctrl.signal});reset();setPage(1);r.reload();toast.success('Attachment added');}
  catch(e){if(e.name!=='AbortError'){if(e.code==='approval_pending'){setNotice('Submitted for approval');reset();}else setError(e.message);}}
  finally{request.current=null;if(!ctrl.signal.aborted)setBusy(false);}
 }
 const draft=canManage?<tr className="attachment-draft">
  <td className="attachment-type"><Field label={`${titles[direction]} document type`} hideLabel placeholder="Enter type" value={documentType} maxLength={TYPE_MAX} required disabled={busy} onChange={e=>{setDocumentType(e.target.value);clearMessages();}}/></td>
  <td className="attachment-document" colSpan={5}><div className="attachment-upload">
   <Field key={inputKey} type="file" label={`${titles[direction]} document`} hideLabel accept={ATTACHMENT_ACCEPT} required disabled={busy} onChange={e=>{setFile(e.target.files?.[0]??null);clearMessages();}}/>
   <Button size="sm" variant="primary" type="submit" busy={busy} disabled={!file||!validType}>Upload</Button>
  </div>{file&&<small className="attachment-selected">{file.name}</small>}<small className="muted attachment-limit">PDF, Word, Excel or picture · Max 5 MB</small></td>
 </tr>:null;
 const list=<AttachmentList employeeId={employeeId} items={r.data?.items??[]} loading={r.loading} error={r.error} onRetry={r.reload} caption={titles[direction]} draft={draft}/>;
 return <section className="card stack employee-profile-section employee-attachments"><h2><Paperclip size={16} aria-hidden="true"/>{titles[direction]}</h2>
  {error&&<p className="form-error" role="alert">{error}</p>}{notice&&<p className="muted" role="status">{notice}</p>}
  {canManage?<form className="attachment-form" onSubmit={upload}>{list}</form>:list}
  {(r.data?.total>SIZE||page>1)&&<Pager page={page} pageSize={SIZE} total={r.data?.total??0} onPage={setPage} loading={r.loading} error={r.error}/>}
 </section>;
}
export function AttachmentList({employeeId,items,loading=false,error='',onRetry,caption='Attachments',draft=null}){
 return <Table density="embedded" caption={caption} rows={items} loading={loading} error={error} onRetry={onRetry} empty="No attachments" leadingRow={draft} columns={[
  {key:'documentType',header:'Document type',className:'attachment-type',render:r=>r.documentType?<strong>{r.documentType}</strong>:<span className="muted">Not specified</span>},
  {key:'fileName',header:'Document',className:'attachment-document',render:r=><strong>{r.fileName}</strong>},
  {key:'byteSize',header:'Size (KB)',align:'num',render:r=>Math.max(1,Math.ceil(r.byteSize/1024))},
  {key:'uploadedBy',header:'Uploaded by',render:r=>r.uploadedBy||'—'},
  {key:'uploadedAt',header:'Uploaded on',render:r=>r.uploadedAt?<time dateTime={r.uploadedAt}>{new Date(r.uploadedAt).toLocaleDateString()}</time>:'—'},
  {key:'download',header:'Download',align:'action',render:r=><AttachmentDownload path={`/employees/${employeeId}/attachments/${r.id}/download`} fileName={r.fileName}/>},
 ]}/>;
}
