import {useEffect,useRef,useState} from 'react';
import {Camera} from 'lucide-react';
import {getFile,put} from '../api/client.js';
import {prepareProfilePhoto,blobToBase64,PROFILE_PHOTO_ACCEPT} from '../api/image.js';
import {initials} from '../components/hrNav.js';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import {useToast} from '../components/Toast.jsx';

// Authenticated blob fetches stay out of browser and incremental JSON caches.
// Bind the URL to the exact record/version to avoid showing a stale employee.
function useSecurePhoto(path,version){
 const key=path?path+':'+version:null,[state,setState]=useState(null),[retry,setRetry]=useState(0);
 useEffect(()=>{
  if(!key)return;
  const ctrl=new AbortController();let url;
  getFile(path,{signal:ctrl.signal}).then(blob=>{
   if(ctrl.signal.aborted)return;
   if(blob.type!=='image/jpeg')throw new Error('Invalid profile photo');
   url=URL.createObjectURL(blob);setState({key,url});
  }).catch(e=>{if(!ctrl.signal.aborted)setState({key,error:e.message||'Could not load photo'});});
  return ()=>{ctrl.abort();if(url)URL.revokeObjectURL(url);};
 },[key,retry]);
 return {...(key&&state?.key===key?state:{loading:!!key}),retry:()=>{setState(null);setRetry(v=>v+1);}};
}
export function ProposedProfilePhoto({path}){
 const photo=useSecurePhoto(path,1);
 return <section className="stack profile-photo-proposal"><h3>Proposed profile photo</h3>
  {photo.url?<img className="profile-photo-large" src={photo.url} alt="Proposed employee profile photo"/>:photo.error?<div className="row"><span role="alert" className="muted">Photo unavailable</span><Button size="sm" onClick={photo.retry}>Retry</Button></div>:<small role="status" className="muted">Loading photo…</small>}
 </section>;
}
export function ProfilePortrait({profile,path,allowEdit=false,onSaved}){
 const [editing,setEditing]=useState(false),[viewing,setViewing]=useState(false),[failed,setFailed]=useState(null);
 const photo=useSecurePhoto(profile.photoVersion>0?path:null,profile.photoVersion);
 const visible=photo.url&&failed!==photo.url;
 const editLabel=profile.photoVersion>0?'Change photo':'Upload photo';
 return <><div className="employee-photo-portrait">
  <div className={`employee-photo-frame${allowEdit?' employee-photo-frame-editable':''}`}>
   {visible?<button type="button" className="employee-profile-avatar employee-photo-button" aria-label={`Preview profile photo of ${profile.fullName}`} onClick={()=>setViewing(true)}><img src={photo.url} alt="" onError={()=>setFailed(photo.url)}/></button>:<div className="employee-profile-avatar" aria-hidden="true">{initials(profile.fullName)}</div>}
   {allowEdit&&<button type="button" className="employee-photo-edit" aria-label={editLabel} title={editLabel} onClick={()=>setEditing(true)}><Camera size={14} aria-hidden="true"/></button>}
  </div>
  {(photo.error||photo.url&&!visible)&&<Button size="sm" onClick={()=>{setFailed(null);photo.retry();}}>Retry photo</Button>}
 </div>
 {viewing&&visible&&<Modal open title={<>Profile photo · <span className="employee-name">{profile.fullName}</span></>} onClose={()=>setViewing(false)} footer={<Button onClick={()=>setViewing(false)}>Close</Button>}><img className="profile-photo-large" src={photo.url} alt={`Profile photo of ${profile.fullName}`}/></Modal>}
 {editing&&allowEdit&&<PhotoEditor profile={profile} path={path} onClose={()=>setEditing(false)} onSaved={()=>{setEditing(false);onSaved?.();}}/>}</>;
}

function LocalPhotoPreview({blob}){
 const [url,setUrl]=useState(null);
 useEffect(()=>{const value=URL.createObjectURL(blob);setUrl(value);return ()=>URL.revokeObjectURL(value);},[blob]);
 return url?<img className="profile-photo-large" src={url} alt="Selected employee photo preview"/>:null;
}
function PhotoEditor({profile,path,onClose,onSaved}){
 const toast=useToast(),[blob,setBlob]=useState(null),[preparing,setPreparing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),request=useRef(0),ctrl=useRef(null);
 useEffect(()=>()=>{request.current++;ctrl.current?.abort();},[]);
 async function choose(e){
  const id=++request.current,file=e.target.files?.[0];setBlob(null);setError('');setPreparing(!!file);
  if(!file)return;
  try{const prepared=await prepareProfilePhoto(file);if(id===request.current)setBlob(prepared);}
  catch(err){if(id===request.current)setError(err.message||'Could not prepare the photo.');}
  finally{if(id===request.current)setPreparing(false);}
 }
 async function save(e){
  e.preventDefault();if(!blob||busy||preparing||ctrl.current)return;const signal=new AbortController();ctrl.current=signal;setBusy(true);setError('');
  try{
   await put(path,{version:profile.photoVersion??0,fileBase64:await blobToBase64(blob)},{signal:signal.signal});
   if(!signal.signal.aborted){toast.success('Profile photo saved');onSaved();}
  }catch(err){
   if(!signal.signal.aborted){if(err.code==='approval_pending'){toast.success('Photo submitted for approval');onClose();}else setError(err.message||'Could not save the photo.');}
  }finally{ctrl.current=null;if(!signal.signal.aborted)setBusy(false);}
 }
 return <Modal open title={profile.photoVersion>0?'Change profile photo':'Upload profile photo'} dismissible={!busy} onClose={onClose}
  footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="employee-photo-form" busy={busy} disabled={!blob||preparing}>Save photo</Button></>}>
  <form id="employee-photo-form" className="stack" onSubmit={save}>
   <Field label="Employee photo" type="file" accept={PROFILE_PHOTO_ACCEPT} disabled={busy} onChange={choose}/>
   <small className="muted">JPG, PNG or WebP · Max 10 MB. The image is compressed before saving.</small>
   {preparing&&<small role="status">Preparing preview…</small>}
   {blob&&<div key={request.current} className="stack"><strong>Preview</strong><LocalPhotoPreview blob={blob}/></div>}
   {error&&<p role="alert" className="form-error">{error}</p>}
  </form>
 </Modal>;
}
