import {usePageRefresh} from '../api/pageRefresh.jsx';
import {usePermission} from '../api/auth.jsx';
import { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import { useToast } from '../components/Toast.jsx';
import { get, patch, post } from '../api/client.js';
import { EMPLOYMENT_TYPES, GENDER_OPTIONS, MIN_PASSWORD, MAX_PROBATION_DAYS, probationRequired, buildCreate, buildPatch, changeDepartment, emptyForm, employeeSaveError, formFromEmployee, needsCurrentSalary, positionOptions, salaryPlan, savedMessage, validateForm } from './employeeForm.js';
import { MARITAL_STATUS_OPTIONS } from './employeePersonalData.js';
import { JobGradePicker } from './PositionGrades.jsx';
import PositionSalaryPreview from './PositionSalaryPreview.jsx';

const POSITION_LIMIT = 100; // the API caps pageSize at 100

// Add (employee = null) or edit. Mount with a `key` so the form resets each time it opens.
export default function EmployeeDialog({ employee, departments, shifts, onClose, onSaved }) {
  const pageRefresh = usePageRefresh();
  const canManage=usePermission('employees.manage');
  const readOnly=!canManage;
  const mode = employee ? 'edit' : 'create';
  const toast = useToast();
  const [form, setForm] = useState(() => (employee ? formFromEmployee(employee) : { ...emptyForm(), shiftId: shifts[0] ? String(shifts[0].id) : '' }));
  const [grade, setGrade] = useState(null);
  const [fields, setFields] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [positions, setPositions] = useState({ status: 'idle', items: [], total: 0, error: '' }); // of the chosen department
  const [profile, setProfile] = useState({ status: 'idle', value: null, error: '' });             // current salary of the employee
  const [retry, setRetry] = useState({ positions: 0, profile: 0 });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const bind = (k) => ({ value: form[k], onChange: set(k), error: fields[k] });

  // The position list follows the chosen department; no department, no list.
  useEffect(() => {
    if (!form.departmentId) { setPositions({ status: 'idle', items: [], total: 0, error: '' }); return undefined; }
    const ctrl = new AbortController();
    setPositions((p) => ({ ...p, status: 'loading', error: '' }));
    get('/employees/positions', { departmentId:form.departmentId, pageSize: POSITION_LIMIT }, { signal: ctrl.signal })
      .then((res) => setPositions({ status: 'ready', items: res.items, total: res.total, error: '' }))
      .catch((e) => { if (e.name !== 'AbortError') setPositions({ status: 'error', items: [], total: 0, error: e.message }); });
    return () => ctrl.abort();
  }, [form.departmentId, retry.positions, pageRefresh]);

  // The current salary is only needed to compare it with a newly chosen position.
  const wantProfile = needsCurrentSalary(form, employee);
  useEffect(() => {
    if (!wantProfile) return undefined;
    const ctrl = new AbortController();
    setProfile({ status: 'loading', value: null, error: '' });
    get(`/employees/${employee.id}/salary-preview`, {}, { signal: ctrl.signal })
      .then((value) => setProfile({ status: 'ready', value, error: '' }))
      .catch((e) => { if (e.name !== 'AbortError') setProfile({ status: 'error', value: null, error: e.message }); });
    return () => ctrl.abort();
  }, [wantProfile, employee?.id, retry.profile, pageRefresh]);

  const plan = salaryPlan({ form, original: employee, positions: positions.items, grade, profile: profile.status === 'ready' ? profile.value : null });
  const departmentChosen = Boolean(form.departmentId);
  const positionHint = !departmentChosen ? 'Choose a department first.'
    : positions.status === 'error' ? `Could not load positions: ${positions.error}`
    : positions.status === 'ready' && positions.total === 0 ? 'Add positions under Departments.'
    : positions.total > POSITION_LIMIT ? `Showing the first ${POSITION_LIMIT} of ${positions.total} positions.`
    : undefined;

  async function submit(e) {
    e.preventDefault();
    if (busy || readOnly) return;
    const problems = validateForm(form, mode, employee);
    const selectedPosition = positions.items.find(item => String(item.id) === form.positionId);
    if (selectedPosition?.requiresJobGrade && !form.jobGradeId) problems.jobGradeId = 'Choose a job grade for this position';
    setFields(problems);
    setError('');
    if (Object.keys(problems).length) return;

    setBusy(true);
    try {
      if (mode === 'create') {
        const body = buildCreate(form);
        const saved = await post('/employees', body);
        toast.success(savedMessage('create', body, saved));
      } else {
        const changes = buildPatch(form, employee);
        if (Object.keys(changes).length) await patch(`/employees/${employee.id}`, changes);
        toast.success(savedMessage('edit', changes, employee));
      }
      onSaved();
    } catch (err) {
      const v = employeeSaveError(err);
      setFields(v.fields);
      setError(v.message);
      setBusy(false);
    }
  }

  return (
    <Modal open wide title={readOnly?'Employee details':mode === 'create' ? 'Add employee' : 'Edit employee'} onClose={onClose}
      footer={<>
        <Button onClick={onClose} disabled={busy}>{readOnly?'Close':'Cancel'}</Button>
        {!readOnly && <Button variant="primary" type="submit" form="employee-form" busy={busy}>{mode === 'create' ? 'Add employee' : 'Save changes'}</Button>}
      </>}>
      <form id="employee-form" onSubmit={submit} noValidate><fieldset disabled={readOnly} className="employee-form stack">
        {error && <div className="form-error" role="alert">{error}</div>}
        <fieldset className="employee-form-group form-grid"><legend>Identity &amp; account</legend>
        <Field label="Employee ID" maxLength={40} autoComplete="off" {...bind('employeeCode')} />
        <Field label="Full name" maxLength={120} autoComplete="off" {...bind('fullName')} />
        <Field as="select" label="Gender" required placeholder="Select gender" options={GENDER_OPTIONS} {...bind('gender')} />
        <Field label="Date of birth" required type="date" min="0001-01-01" {...bind('dateOfBirth')} />
        <Field className="full" label="Field of study" required maxLength={150} placeholder="e.g. Economics" {...bind('fieldOfStudy')} />
        <Field label="Username" required minLength={3} maxLength={254} autoComplete="off" autoCapitalize="none" {...bind('username')} />
        {mode === 'create' && (
          <Field label="Temporary password" type="password" autoComplete="new-password" hint={`${MIN_PASSWORD}+ characters; change at first sign-in.`} {...bind('password')} />
        )}
        </fieldset>
        <fieldset className="employee-form-group form-grid"><legend>Contact</legend>
        <Field label="Email (optional)" type="email" maxLength={254} autoComplete="off" inputMode="email" autoCapitalize="none" {...bind('email')} />
        <Field label="Phone" type="tel" maxLength={30} autoComplete="off" {...bind('phone')} />
        </fieldset>
        <fieldset className="employee-form-group form-grid"><legend>Family information (optional)</legend>
        <Field as="select" label="Marital status" placeholder="Not provided" options={MARITAL_STATUS_OPTIONS} {...bind('maritalStatus')} />
        <Field label="Spouse full name" maxLength={120} autoComplete="off" {...bind('spouseName')} />
        <div className="full stack">
          {form.childrenNames.map((name, i) => (
            <div className="row employee-child-row" key={i}>
              <Field label={`Child ${i + 1} – full name`} maxLength={120} autoComplete="off" value={name}
                onChange={e => setForm(f => ({ ...f, childrenNames: f.childrenNames.map((v, j) => j === i ? e.target.value : v) }))} />
              {!readOnly && <Button size="sm" type="button" disabled={busy} onClick={() => setForm(f => ({ ...f, childrenNames: f.childrenNames.filter((_, j) => i !== j) }))} aria-label={`Remove child ${i + 1}`}>Remove</Button>}
            </div>
          ))}
          {fields.childrenNames && <small className="field-error" role="alert">{fields.childrenNames}</small>}
          {!readOnly && <div><Button size="sm" type="button" disabled={busy} onClick={() => setForm(f => ({ ...f, childrenNames: [...f.childrenNames, ''] }))}>Add child</Button></div>}
        </div>
        </fieldset>
        <fieldset className="employee-form-group form-grid"><legend>Emergency contact (optional)</legend>
        <Field label="Contact full name" maxLength={120} autoComplete="off" {...bind('emergencyContactName')} />
        <Field label="Relationship" maxLength={100} placeholder="e.g. Parent, spouse, sibling" {...bind('emergencyContactRelationship')} />
        <Field label="Contact phone number" type="tel" maxLength={30} autoComplete="off" {...bind('emergencyContactPhone')} />
        <Field className="full" as="textarea" label="Contact address" maxLength={500} rows={2} {...bind('emergencyContactAddress')} />
        </fieldset>
        <fieldset className="employee-form-group form-grid"><legend>Residential address (optional)</legend>
        <Field label="Region" maxLength={100} {...bind('addressRegion')} />
        <Field label="City / Town" maxLength={100} {...bind('addressCity')} />
        <Field label="Sub-city / Zone" maxLength={100} {...bind('addressSubCity')} />
        <Field label="Woreda" maxLength={50} {...bind('addressWoreda')} />
        <Field label="Kebele" maxLength={50} {...bind('addressKebele')} />
        <Field label="House number" maxLength={50} {...bind('addressHouseNumber')} />
        <Field className="full" as="textarea" label="Additional address details" maxLength={500} rows={2} {...bind('addressDetails')} />
        </fieldset>
        <fieldset className="employee-form-group form-grid"><legend>Government identification (optional)</legend>
        <Field label="Pension registration number" maxLength={50} autoComplete="off" {...bind('pensionNumber')} />
        <Field label="Tax Identification Number (TIN)" maxLength={50} autoComplete="off" {...bind('tinNumber')} />
        </fieldset>
        <fieldset className="employee-form-group form-grid"><legend>Employment</legend>
        <Field as="select" label="Department" placeholder="No department" options={departments.map((d) => ({ value: d.id, label: d.name }))}
          value={form.departmentId} error={fields.departmentId} onChange={(e) => { setForm((f) => changeDepartment(f, e.target.value, employee)); setFields((x) => ({ ...x, departmentId: undefined, positionId: undefined, jobGradeId: undefined })); }} />
        <Field as="select" label="Position" placeholder="No position" options={positionOptions(positions.items)} disabled={!departmentChosen || busy}
          hint={positionHint} value={form.positionId} error={fields.positionId}
          onChange={(e) => { setForm((f) => ({ ...f, positionId: e.target.value, jobGradeId: e.target.value === String(employee?.positionId ?? '') ? String(employee?.jobGradeId ?? '') : '', applyPositionSalary: true })); setFields((x) => ({ ...x, positionId: undefined, jobGradeId: undefined })); }} />
        {readOnly && employee?.jobGradeName && <Field label="Job grade" value={employee.jobGradeName} readOnly />}
        {!readOnly && form.positionId && <JobGradePicker key={form.positionId} positionId={form.positionId}
          required={positions.items.some(item => String(item.id) === form.positionId && item.requiresJobGrade)}
          value={form.jobGradeId} current={String(grade?.id) === form.jobGradeId ? grade : { name: employee?.jobGradeName }}
          disabled={busy || readOnly} error={fields.jobGradeId}
          onChange={(jobGradeId, selected) => {
            setGrade(selected ?? null);
            setForm(f => ({ ...f, jobGradeId, applyPositionSalary: true }));
            setFields(f => ({ ...f, jobGradeId: undefined }));
          }} />}
        {form.positionId === '' && employee?.jobTitle && (
          <Field className="full" label="Current job title" value={employee.jobTitle} readOnly
            hint="Replaced when a position is selected." />
        )}
        <Field label="Start date" type="date" {...bind('startDate')} />
        <Field as="select" label="Employment type" options={EMPLOYMENT_TYPES} {...bind('employmentType')} />
        {form.employmentType === 'intern' && <Field label="Probation period (days)" type="number" min={1} max={MAX_PROBATION_DAYS} step={1}
          required={probationRequired(employee)} placeholder="e.g. 90" {...bind('probationDays')} />}
        <Field as="select" label="Shift" options={shifts.map((s) => ({ value: s.id, label: `${s.name} (${s.startTime}–${s.endTime})` }))} {...bind('shiftId')} />
        <PositionSalaryPreview plan={plan} profile={profile} busy={busy} gradeName={String(grade?.id) === form.jobGradeId ? grade.name : undefined}
          onApplyChange={(apply) => setForm((f) => ({ ...f, applyPositionSalary: apply }))}
          onRetry={() => setRetry((r) => ({ ...r, profile: r.profile + 1 }))} />
        </fieldset>
      </fieldset></form>
    </Modal>
  );
}
