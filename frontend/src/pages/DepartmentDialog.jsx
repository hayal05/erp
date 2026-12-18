import { useState } from 'react';
import Modal from '../components/Modal.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import AllowanceEditor from './AllowanceEditor.jsx';
import { useToast } from '../components/Toast.jsx';
import { patch, post } from '../api/client.js';
import { EMPTY_DEPARTMENT, NAME_MAX, buildDepartment, departmentChanged, departmentForm, saveErrorView, validateDepartment } from './departmentView.js';

// Add (department = null) or rename. Mount with a `key` so the form resets each time it opens.
// Positions and salaries are managed inside the department (task 6.9), not here.
export default function DepartmentDialog({ department, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(department ? departmentForm(department) : EMPTY_DEPARTMENT);
  const [fields, setFields] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const problems = validateDepartment(form);
    setFields(problems);
    setError('');
    if (Object.keys(problems).length) return;
    if (department && !departmentChanged(form, department)) { setError('Nothing was changed.'); return; }

    setBusy(true);
    try {
      const body = buildDepartment(form);
      const saved = department ? await patch(`/departments/${department.id}`, body) : await post('/departments', body);
      toast.success(department ? 'Department saved' : `${saved.name} was added`);
      onSaved(saved);
    } catch (err) {
      if (err.code==='approval_pending') { toast.success(err.message); onSaved(); return; }
      const v = saveErrorView(err);
      setFields(v.fields);
      setError(v.message || 'Please fix the highlighted field.');
      setBusy(false);
    }
  }

  return (
    <Modal open wide title={department ? 'Edit department' : 'Add department'} onClose={() => !busy && onClose()}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" form="department-form" busy={busy}>{department ? 'Save' : 'Add department'}</Button>
      </>}>
      <form id="department-form" className="stack" onSubmit={submit} noValidate>
        {error && <div className="form-error" role="alert">{error}</div>}
        <Field label="Name" maxLength={NAME_MAX} autoComplete="off" value={form.name} error={fields.name}
          onChange={(e) => { setForm(f=>({...f,name:e.target.value})); setFields(x=>({...x,name:undefined})); }} />
        <AllowanceEditor rows={form.allowances??[]} onChange={allowances=>{setForm(f=>({...f,allowances}));setFields(x=>({...x,allowances:undefined}));}} disabled={busy} error={fields.allowances} title="Department allowances" />
        <small className="muted">Defaults for new position salary assignments. A position or grade may override the same allowance type. Existing employee salaries do not change.</small>
      </form>
    </Modal>
  );
}
