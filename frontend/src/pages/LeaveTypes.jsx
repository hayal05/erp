import { PageToolbar } from '../components/PageLayout.jsx';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Table, { Badge } from '../components/Table.jsx';
import { useToast } from '../components/Toast.jsx';
import { post, patch } from '../api/client.js';
import { useResource } from './payrollResource.jsx';
import { typeForm, typePayload, validateTypeForm } from './leaveTypesView.js';

export default function LeaveTypes(){
  const result=useResource('/leave-admin/types');
  const [editor,setEditor]=useState(null);
  const columns=[
    {key:'name',header:'Leave name',render:r=><strong>{r.name}</strong>},
    {key:'defaultDays',header:'Yearly entitlement',align:'num',render:r=>r.hasBalance?r.defaultDays:'No limit'},
    {key:'isPaid',header:'Pay',render:r=>r.isPaid?'Paid':'Unpaid'},
    {key:'active',header:'Status',render:r=><Badge tone={r.active?'ok':'neutral'}>{r.active?'Active':'Retired'}</Badge>},
    {key:'actions', align: 'action',header:<span className="sr-only">Actions</span>,render:r=><Button size="sm" disabled={result.loading} onClick={()=>setEditor({type:r})} aria-label={`Edit ${r.name}`}>Edit</Button>},
  ];
  return <section className="stack">
    <PageToolbar label="Leave type actions"><h2>Leave types</h2><Button variant="primary" size="sm" onClick={()=>setEditor({type:null})}><Plus size={16} aria-hidden="true"/> Add leave type</Button></PageToolbar>
    <p className="muted">Default entitlements apply to {result.data?.year??'the current year'} and future years. Individual employee entitlements and existing approved or pending requests are preserved.</p>
    <Table caption="Leave types" columns={columns} rows={result.data?.items??[]} loading={result.loading} error={result.error} onRetry={result.reload} empty="No leave types configured."/>
    {editor&&<LeaveTypeDialog key={editor.type?.id??'new'} type={editor.type} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);result.reload();}}/>}
  </section>;
}

export function LeaveTypeDialog({type,onClose,onSaved}){
  const toast=useToast(),[form,setForm]=useState(()=>typeForm(type)),[fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const set=(key,value)=>{setForm(f=>({...f,[key]:value}));setFields(f=>({...f,[key]:undefined}));};
  async function submit(e){
    e.preventDefault();if(busy)return;
    const problems=validateTypeForm(form);setFields(problems);setError('');
    if(Object.keys(problems).length)return;
    setBusy(true);
    try{
      if(type)await patch(`/leave-admin/types/${type.id}`,typePayload(form,type));
      else await post('/leave-admin/types',typePayload(form,null));
      toast.success(type?'Leave type updated':'Leave type added');onSaved();
    }catch(err){
      if(err.code==='approval_pending'){toast.success(err.message);onSaved();return;}
      setFields(err.fields??{});setError(err.message);setBusy(false);
    }
  }
  return <Modal open title={type?'Edit leave type':'Add leave type'} onClose={()=>!busy&&onClose()} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button>
    <Button variant="primary" type="submit" form="leave-type-form" busy={busy}>{type?'Save changes':'Add leave type'}</Button>
  </>}>
    <form id="leave-type-form" className="stack" onSubmit={submit} noValidate>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <Field label="Leave name" required value={form.name} maxLength={100} disabled={busy} onChange={e=>set('name',e.target.value)} error={fields.name}/>
      <div className="form-grid">
        {type?<><Field label="Pay" value={form.isPaid?'Paid':'Unpaid'} readOnly/><Field label="Entitlement type" value={form.hasBalance?'Yearly limit':'No limit'} readOnly/></>:<>
          <Field as="select" label="Pay" options={[{value:'paid',label:'Paid'},{value:'unpaid',label:'Unpaid'}]} value={form.isPaid?'paid':'unpaid'} disabled={busy} onChange={e=>set('isPaid',e.target.value==='paid')} error={fields.isPaid}/>
          <Field as="select" label="Entitlement type" options={[{value:'limited',label:'Yearly limit'},{value:'unlimited',label:'No limit'}]} value={form.hasBalance?'limited':'unlimited'} disabled={busy}
            onChange={e=>set('hasBalance',e.target.value==='limited')} error={fields.hasBalance}/>
        </>}
        {form.hasBalance&&<Field label="Default yearly days" required type="number" inputMode="numeric" min={0} max={366} step={1} value={form.defaultDays} disabled={busy}
          onChange={e=>set('defaultDays',e.target.value)} error={fields.defaultDays}/>}
      </div>
      {type&&<>
        <label><input type="checkbox" checked={form.active} disabled={busy} onChange={e=>set('active',e.target.checked)}/> Available for new requests</label>
        <small className="muted">Retiring a type leaves its past requests and balances intact. Pay and entitlement type cannot be changed; create a new type instead.</small>
      </>}
      <small className="muted">Working days per calendar year. Existing individual entitlements are not overwritten.</small>
    </form>
  </Modal>;
}
