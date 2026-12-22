import {createContext,useContext,useState} from 'react';
import {post,put,del,getFile} from '../api/client.js';
import Field from '../components/Field.jsx';
import Button from '../components/Button.jsx';
import Modal from '../components/Modal.jsx';
import {monthLabel} from './analyticsView.js';

export const AnalyticsDrillContext=createContext(null);
export function DrillLabel({kind,value,children}){
  const drill=useContext(AnalyticsDrillContext);
  if(!drill?.can(kind,value))return <span>{children}</span>;
  return <button className="analytics-drill-label" type="button" onClick={()=>drill.open(kind,value,children)}
    title={'Explore '+(kind==='month'?monthLabel(value):String(children))} aria-label={'Drill down: '+String(children)}>{children}</button>;
}

export function SavedViewsControls({items,resource,selectedId,onSelect,onDeleted}){
  const [manage,setManage]=useState(false),[target,setTarget]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const views=resource.data?.items??[];
  const title=id=>items.find(item=>item.id===id)?.title??'Unavailable analysis';
  async function remove(){
    if(!target||busy)return;setBusy(true);setError('');
    try{await del('/reports/analytics/views/'+target.id);onDeleted(target.id);setTarget(null);resource.reload();}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  return <>
    <Field label="Saved view" as="select" value={String(selectedId??'')} placeholder="Choose saved view"
      disabled={resource.loading||!!resource.error}
      options={views.filter(view=>view.available).map(view=>({value:String(view.id),label:view.name+' · '+title(view.analysisId)}))}
      onChange={e=>{const view=views.find(v=>String(v.id)===e.target.value&&v.available);if(view)onSelect(view);else onSelect(null);}}/>
    <Button size="sm" disabled={resource.loading||!!resource.error||!views.length} onClick={()=>{setTarget(null);setError('');setManage(true);}}>Manage views</Button>
    {resource.error&&<div className="row analytics-saved-error" role="alert"><small>{resource.error}</small><Button size="sm" onClick={resource.reload}>Retry saved views</Button></div>}
    <Modal open={manage} title="Manage saved views" dismissible={!busy} onClose={()=>{setTarget(null);setManage(false);}}
      footer={<Button onClick={()=>{setTarget(null);setManage(false);}} disabled={busy}>Close</Button>}>
      <small className="muted">{views.length} of {resource.data?.limit??30} private views</small>
      <div className="stack analytics-saved-list">
        {views.map(view=><div className="row between" key={view.id}>
          <div><strong>{view.name}</strong><small className="muted">{title(view.analysisId)}{!view.available?' · Access removed':''}</small></div>
          <Button size="sm" variant="danger" disabled={busy} onClick={()=>{setTarget(view);setError('');}}>Delete</Button>
        </div>)}
        {!views.length&&<p className="muted">No saved views.</p>}
      </div>
      {target&&<div className="stack"><p>Delete “{target.name}” from your saved views?</p><div className="row"><Button size="sm" onClick={()=>setTarget(null)} disabled={busy}>Cancel</Button><Button size="sm" variant="danger" busy={busy} onClick={remove}>Delete view</Button></div></div>}
      {error&&<p role="alert" className="form-error">{error}</p>}
    </Modal>
  </>;
}

export function SaveAnalyticsDialog({analysis,filters,datasetKey,existing,onClose,onSaved}){
  const [name,setName]=useState(existing?.name??''),[mode,setMode]=useState(existing?'update':'new'),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function submit(event){
    event.preventDefault();if(!name.trim()||busy)return;setBusy(true);setError('');
    const payload={name:name.trim(),analysisId:analysis.id,filters,currencyKey:datasetKey||null};
    try{
      const view=mode==='update'&&existing?await put('/reports/analytics/views/'+existing.id,payload):await post('/reports/analytics/views',payload);
      onSaved(view);onClose();
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  return <Modal open title="Save analytics view" dismissible={!busy} onClose={onClose}>
    <form className="stack" onSubmit={submit}>
      <Field label="View name" value={name} onChange={e=>setName(e.target.value)} required maxLength={80} disabled={busy}/>
      {existing&&<Field label="Save as" as="select" value={mode} options={[{value:'update',label:'Update selected saved view'},{value:'new',label:'Create a new view'}]} onChange={e=>setMode(e.target.value)} disabled={busy}/>}
      <small className="muted">{analysis.title}{filters.fromMonth?' · '+monthLabel(filters.fromMonth)+' – '+monthLabel(filters.toMonth):filters.year?' · '+filters.year:''}</small>
      <small className="muted">Only the selected filters{datasetKey?' and currency preference':''} will be saved for your account. Dates stay fixed; current data and access permissions are checked whenever the view is opened.</small>
      {error&&<p role="alert" className="form-error">{error}</p>}
      <div className="row"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" busy={busy} disabled={!name.trim()}>Save view</Button></div>
    </form>
  </Modal>;
}

export function AnalyticsExportControl({analysisId,filters,datasetKey,disabled,today}){
  const [format,setFormat]=useState('xlsx'),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function download(){
    if(disabled||busy)return;
    setBusy(true);setError('');
    try{
      const file=await getFile('/reports/analytics/'+analysisId+'/export.'+format,{query:{...filters,datasetKey:datasetKey||undefined}});
      const url=URL.createObjectURL(file),link=document.createElement('a');
      link.href=url;link.download=analysisId+'-analytics-'+(filters.fromMonth?filters.fromMonth+'-to-'+filters.toMonth:filters.year??today)+'.'+format;
      document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  return <>
    <Field label="Export format" as="select" value={format} options={[{value:'xlsx',label:'Excel'},{value:'pdf',label:'PDF'}]}
      disabled={disabled||busy} onChange={e=>setFormat(e.target.value)}/>
    <Button size="sm" disabled={disabled} busy={busy} title={datasetKey?"Export selected currency with the applied filters":"Export applied analytics filters"} onClick={download}>Export analytics</Button>
    {error&&<small role="alert" className="form-error analytics-saved-error">{error}</small>}
  </>;
}
