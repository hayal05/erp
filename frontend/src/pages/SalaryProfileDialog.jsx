import {usePageRefresh} from '../api/pageRefresh.jsx';
import Skeleton from '../components/Skeleton.jsx';
import {usePermission} from '../api/auth.jsx';
import { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import AllowanceEditor from './AllowanceEditor.jsx';
import { editableAllowanceRows } from './allowanceForm.js';
import { MAX_PROFILE_ALLOWANCES } from '../../../shared/allowances.mjs';
import { get, put } from '../api/client.js';
import { useToast } from '../components/Toast.jsx';
import { profileForm, profilePayload } from './salaryProfileForm.js';
export default function SalaryProfileDialog({ employee, onClose }) {
  const pageRefresh = usePageRefresh();
  const permission=usePermission('salary_profiles.manage'),[inScope,setInScope]=useState(false);
  const canManage=permission&&inScope;
  const toast = useToast();
  const [form, setForm] = useState(null), [error, setError] = useState(''), [fields, setFields] = useState({}), [busy, setBusy] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setError('');
    get(`/salary-profiles/${employee.id}`, {}, { signal: ctrl.signal }).then((p) => {setInScope(p.canManage!==false);setForm(profileForm(p));}).catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
    return () => ctrl.abort();
  }, [employee.id, retry, pageRefresh]);
  async function submit(e) {
    e.preventDefault();
    if (!canManage || busy || !form) return;
    const result = profilePayload(form); setFields(result.errors ?? {}); setError('');
    if (result.errors) return;
    setBusy(true);
    try { await put(`/salary-profiles/${employee.id}`, result.value); toast.success('Salary profile saved'); onClose(); }
    catch (e) { if(e.code==='approval_pending'){toast.success(e.message);onClose();return;} const f = e.fields ?? {}; setFields({ ...f, basic: f.basicMinor, allowance: f.allowanceMinor }); setError(e.message); }
    finally { setBusy(false); }
  }
  return <Modal open wide title={<>Salary — <span className="employee-name">{employee.fullName}</span></>} onClose={() => !busy && onClose()} footer={<>
    <Button onClick={onClose} disabled={busy}>{canManage?'Cancel':'Close'}</Button>{canManage && <Button variant="primary" type="submit" form="salary-profile" busy={busy} disabled={!form}>Save salary</Button>}
  </>}>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!form ? error ? <Button onClick={() => setRetry((n) => n + 1)}>Retry</Button> : <Skeleton label="Loading salary…" /> :
      <form id="salary-profile" className="stack salary-profile-form" onSubmit={submit} noValidate>
        <Field label="Basic salary" inputMode="decimal" value={form.basic} error={fields.basic} disabled={busy||!canManage} onChange={e=>setForm(f=>({...f,basic:e.target.value}))}/>
        <AllowanceEditor rows={editableAllowanceRows(form)} max={MAX_PROFILE_ALLOWANCES} disabled={busy||!canManage} error={fields.allowances||fields.allowance} onChange={allowances=>setForm(f=>({...f,allowances}))}/>
    <AllowanceEditor kind="benefit" title="Monthly benefits" rows={form.benefits??[]} onChange={benefits=>{setForm(f=>({...f,benefits}));setFields(x=>({...x,benefits:undefined}));}} error={fields.benefits} max={MAX_PROFILE_ALLOWANCES} disabled={busy||!canManage}/>
        <fieldset className="salary-profile-flags"><legend>Tax &amp; pension</legend>{[['allowancePensionable', 'Pensionable allowances and benefits'], ['pensionApplies', 'Employee pension']].map(([key, label]) =>
          <label key={key}><input type="checkbox" checked={form[key]} disabled={busy||!canManage} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.checked }))} /> {label}</label>)}</fieldset>
        <small className="muted">Taxability follows each allowance and benefit type when payroll uses basic plus taxable allowances and benefits.</small>
      </form>}
    </Modal>;
}
