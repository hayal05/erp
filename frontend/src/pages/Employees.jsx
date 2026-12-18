import {Link,useLocation} from 'react-router-dom';
import {workspacePath} from '../api/workspaces.js';
import {usePageRefresh} from '../api/pageRefresh.jsx';
import {usePermission} from '../api/auth.jsx';
import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Table, { Badge, Pager } from '../components/Table.jsx';
import { useToast } from '../components/Toast.jsx';
import { get, post } from '../api/client.js';
import SalaryProfileDialog from './SalaryProfileDialog.jsx';
import EmployeeDialog from './EmployeeDialog.jsx';

const PAGE_SIZE = 20;
const TYPE_LABEL = { full_time: 'Full time', part_time: 'Part time', contract: 'Contract', intern: 'Intern' };

function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export default function Employees() {
  const pageRefresh = usePageRefresh();
  const canManage=usePermission('employees.manage'),canReadSalary=usePermission('payroll.read');
  const toast = useToast();
  const [filters, setFilters] = useState({ search: '', status: '', departmentId: '' });
  const [page, setPage] = useState(1);
  const search = useDebounced(filters.search);
  const [data, setData] = useState({ items: [], total: 0 });
  const [state, setState] = useState({ loading: true, error: '' });
  const [lookups, setLookups] = useState({ departments: [], shifts: [] });
  const [dialog, setDialog] = useState(null);       // null | { employee: null | row }
  const [salaryEmployee, setSalaryEmployee] = useState(null);
  const [confirm, setConfirm] = useState(null);     // null | { employee, reason, busy }
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  // Dropdown sources. Both lists are small; the API caps pageSize at 100.
  useEffect(() => {
    const ctrl = new AbortController();
    get('/employees/lookups',undefined,{signal:ctrl.signal}).then(setLookups)
      .catch((e) => { if (e.name !== 'AbortError') toast.error(`Could not load departments and shifts: ${e.message}`); });
    return () => ctrl.abort();
  }, [toast, reload, pageRefresh]);

  useEffect(() => {
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true, error: '' }));
    get('/employees', { page, pageSize: PAGE_SIZE, search, status: filters.status, departmentId: filters.departmentId }, { signal: ctrl.signal })
      .then((res) => { setData(res); setState({ loading: false, error: '' }); })
      .catch((e) => { if (e.name !== 'AbortError') setState({ loading: false, error: e.message }); });
    return () => ctrl.abort();
  }, [page, search, filters.status, filters.departmentId, reload, pageRefresh]);

  const setFilter = (k) => (e) => { setFilters((f) => ({ ...f, [k]: e.target.value })); setPage(1); };

  async function changeStatus(employee, action, reason) {
    try {
      await post(`/employees/${employee.id}/${action}`, reason ? { reason } : {});
      toast.success(`${employee.fullName} was ${action === 'activate' ? 'activated' : 'deactivated'}`);
      setConfirm(null);
      refresh();
    } catch (e) {
      toast.error(e.message);
      setConfirm((c) => c && { ...c, busy: false });
    }
  }

  const columns = [
    { key: 'employeeCode', header: 'ID', className: 'nowrap' },
    { key: 'fullName', header: 'Name', render: (r) => <strong>{r.fullName}</strong> },
    { key: 'departmentName', header: 'Department', render: (r) => r.departmentName ?? '—' },
    { key: 'jobTitle', header: 'Title', render: (r) => r.jobTitle ?? '—' },
    { key: 'employmentType', header: 'Type', className: 'nowrap', render: (r) => TYPE_LABEL[r.employmentType] },
    { key: 'shiftName', header: 'Shift', className: 'nowrap' },
    { key: 'status', header: 'Status', render: (r) => <Badge tone={r.status === 'active' ? 'ok' : 'neutral'}>{r.status === 'active' ? 'Active' : 'Inactive'}</Badge> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, className: 'nowrap', render: (r) => (
      <span className="row">
        <EmployeeProfileLink employee={r}/>
        {canManage&&r.canManage!==false&&<Button size="sm" onClick={() => setDialog({ employee: r })} aria-label={`Edit ${r.fullName}`}>Edit</Button>}
        {canReadSalary&&r.canReadSalary!==false&&<Button size="sm" onClick={() => setSalaryEmployee(r)} aria-label={`Salary for ${r.fullName}`}>Salary</Button>}
        {canManage && r.canManage!==false && (r.status === 'active'
          ? <Button size="sm" variant="danger" onClick={() => setConfirm({ employee: r, reason: '', busy: false })} aria-label={`Deactivate ${r.fullName}`}>Deactivate</Button>
          : <Button size="sm" onClick={() => changeStatus(r, 'activate')} aria-label={`Activate ${r.fullName}`}>Activate</Button>)}
      </span>
    ) },
  ];

  return (
    <section className="stack employees-page">
      <div className="row between">
        <h1>Employees</h1>
        {canManage && lookups.canCreate!==false && <Button size="sm" variant="primary" onClick={() => setDialog({ employee: null })} disabled={!lookups.shifts.length}
          title={lookups.shifts.length ? undefined : 'Create a shift first (Settings)'}><Plus size={16} aria-hidden="true" /> Add employee</Button>}
      </div>

      <div className="toolbar">
        <Field className="employee-search" label="Search" type="search" placeholder="Name, username, email or ID" value={filters.search} onChange={setFilter('search')} maxLength={100} />
        <Field as="select" hideLabel label="Department" placeholder="All departments" value={filters.departmentId} onChange={setFilter('departmentId')}
          options={lookups.departments.map((d) => ({ value: d.id, label: d.name }))} />
        <Field as="select" hideLabel label="Status" placeholder="All statuses" value={filters.status} onChange={setFilter('status')}
          options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
      </div>

      <Table caption="Employees" columns={columns} rows={data.items} loading={state.loading} error={state.error} onRetry={refresh}
        empty={filters.search || filters.status || filters.departmentId ? 'No employees match these filters' : 'No employees yet. Add the first one.'} />
      <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} disabled={state.loading} />

      {dialog && (
        <EmployeeDetailsDialog key={dialog.employee?.id ?? 'new'} employee={dialog.employee} departments={(lookups.writeDepartments??lookups.departments).filter(d=>dialog.employee||!lookups.createDepartmentIds||lookups.createDepartmentIds.includes(d.id))} shifts={lookups.shifts}
          onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh(); }} />
      )}

      {salaryEmployee && <SalaryProfileDialog key={salaryEmployee.id} employee={salaryEmployee} onClose={() => setSalaryEmployee(null)} />}

      <Modal open={canManage&&!!confirm} title="Deactivate employee?" onClose={() => !confirm?.busy && setConfirm(null)}
        footer={<>
          <Button onClick={() => setConfirm(null)} disabled={confirm?.busy}>Cancel</Button>
          <Button variant="danger" busy={confirm?.busy} onClick={() => { setConfirm((c) => ({ ...c, busy: true })); changeStatus(confirm.employee, 'deactivate', confirm.reason.trim()); }}>Deactivate</Button>
        </>}>
        {confirm && (
          <div className="stack">
            <p>{confirm.employee.fullName} will be signed out and blocked from login. Records are kept.</p>
            <Field as="textarea" label="Reason (optional)" maxLength={500} value={confirm.reason} onChange={(e) => setConfirm((c) => ({ ...c, reason: e.target.value }))} />
          </div>
        )}
      </Modal>
    </section>
  );
}

export function EmployeeProfileLink({employee}){
 const {pathname}=useLocation();
 return <Link className="btn sm" to={workspacePath(`/hr/employees/${employee.id}/profile`,pathname)} aria-label={`Profile for ${employee.fullName}`}>Profile</Link>;
}

// Private personal data is excluded from the directory response. Load the current
// detail record before mounting an edit form; never interpret a failed request as blank data.
function EmployeeDetailsDialog({employee,...props}) {
  const [detail,setDetail] = useState(null), [error,setError] = useState(''), [retry,setRetry] = useState(0);
  useEffect(() => {
    if (!employee) return undefined;
    const ctrl = new AbortController();
    setError('');
    get(`/employees/${employee.id}`, {}, {signal:ctrl.signal}).then(value => {
      if (ctrl.signal.aborted) return;
      if (!Object.hasOwn(value, 'childrenNames')) {setError('You no longer have access to edit this employee.');return;}
      setDetail(value);
    }).catch(e => {if (!ctrl.signal.aborted) setError(e.message);});
    return () => ctrl.abort();
  }, [employee?.id,retry]);
  if (!employee || detail) return <EmployeeDialog {...props} employee={detail} />;
  return <Modal open title="Edit employee" onClose={props.onClose} footer={<Button onClick={props.onClose}>Close</Button>}>
    {error ? <div className="stack"><p role="alert" className="form-error">{error}</p><Button onClick={() => setRetry(n=>n+1)}>Retry</Button></div>
      : <p role="status">Loading employee details…</p>}
  </Modal>;
}
