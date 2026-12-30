import { PageHeading, PageToolbar, SectionTabs } from '../components/PageLayout.jsx';
import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import {usePageRefresh} from '../api/pageRefresh.jsx';
import {useAuth,usePermission} from '../api/auth.jsx';
import { useCallback, useEffect, useState } from 'react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Table, { Badge, Pager } from '../components/Table.jsx';
import { useToast } from '../components/Toast.jsx';
import { get } from '../api/client.js';
import LeaveTypes from './LeaveTypes.jsx';
import { canConfigureLeaveTypes } from './leaveTypesView.js';
import { DecisionDialog, EntitlementDialog } from './LeaveDialogs.jsx';
import { NO_FILTERS, STATUS_FILTER, queueRow } from './leaveAdminView.js';

const PAGE_SIZE = 20;
const empOption = (e) => ({ value: e.id, label: `${e.fullName} (${e.employeeCode})` });

// HR leave (spec 10): the approval queue (pending first) and each employee's yearly entitlements.
// Decisions and balance changes are always confirmed in a dialog; the server counts days and refuses overlaps and overspending.
export default function Leave() {
  const pageRefresh = usePageRefresh();
  const toast = useToast();
  const {user}=useAuth();
  const canConfigure=canConfigureLeaveTypes(user);
  const [tab, setTab] = useState('requests');
  const [lookups, setLookups] = useState({ departments: [], employees: [] });

  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all([get('/departments', { pageSize: 100 }, { signal: ctrl.signal }), get('/employees', { pageSize: 100,scope:'leave.read' }, { signal: ctrl.signal })])
      .then(([d, e]) => setLookups({ departments: d.items, employees: e.items }))
      .catch((e) => { if (e.name !== 'AbortError') toast.error(`Could not load the filter lists: ${e.message}`); });
    return () => ctrl.abort();
  }, [toast, pageRefresh]);

  return (
    <section className="stack leave-page">
      <PageHeading title="Leave" actions={<SectionTabs label="Leave sections"
        items={[[ 'requests','Requests' ],[ 'entitlements','Entitlements' ],canConfigure&&[ 'types','Leave types' ]]} value={tab} onChange={setTab}/>}/>
      {tab==='types'&&canConfigure ? <LeaveTypes/> : tab==='entitlements' ? <Entitlements employees={lookups.employees}/> : <Requests lookups={lookups}/> }
    </section>
  );
}

function Requests({ lookups }) {
  const pageRefresh = usePageRefresh();
  const canManage=usePermission('leave.manage');
  const toast = useToast();
  const query=new URLSearchParams(useLocation().search);
  const [filters, setFilters] = useState(()=>({...NO_FILTERS,employeeId:positiveId(query.get('employeeId'))??'',status:NO_FILTERS.status}));
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0 });
  const [state, setState] = useState({ loading: true, error: '' });
  const [deciding, setDeciding] = useState(null); // null | { request, decision }
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true, error: '' }));
    get('/leave-admin/requests', { page, pageSize: PAGE_SIZE, ...filters }, { signal: ctrl.signal })
      .then((r) => { setData(r); setState({ loading: false, error: '' }); })
      .catch((e) => { if (e.name !== 'AbortError') { setState({ loading: false, error: e.message }); toast.error(`Could not load requests: ${e.message}`); } });
    return () => ctrl.abort();
  }, [page, filters, reload, toast, pageRefresh]);

  const setFilter = (k) => (e) => { setFilters((f) => ({ ...f, [k]: e.target.value })); setPage(1); };
  const thisYear = new Date().getFullYear(); // display only: the list of years offered
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  const columns = [
    { key: 'code', header: 'Employee ID', className: 'nowrap' },
    { key: 'employee', header: 'Employee', render: r => <span className="employee-name">{r.employee}</span> },
    { key: 'type', header: 'Type' },
    { key: 'startDate', header: 'Start date', className: 'nowrap' },
    { key: 'endDate', header: 'End date', className: 'nowrap' },
    { key: 'days', header: 'Days', align: 'num' },
    { key: 'reason', header: 'Reason', render: (r) => r.reason ? <details className="leave-text"><summary>View reason</summary><p>{r.reason}</p></details> : '—' },
    { key: 'status', header: 'Status', render: r => <Badge tone={r.tone}>{r.status}</Badge> },
    { key: 'remarks', header: 'Decision note', render: r => r.remarks ? <details className="leave-text"><summary>View note</summary><p>{r.remarks}</p></details> : '—' },
    { key: 'act', align: 'action', header:'Decide', className: 'nowrap', render: (r) => canManage && r.canManage!==false && r.canDecide && (
      <span className="row">
        <Button size="sm" variant="primary" onClick={() => setDeciding({ request: r, decision: 'approve' })} aria-label={`Approve leave of ${r.employee}, ${r.dates}`}>Approve</Button>
        <Button size="sm" onClick={() => setDeciding({ request: r, decision: 'reject' })} aria-label={`Reject leave of ${r.employee}, ${r.dates}`}>Reject</Button>
      </span>
    ) },
  ];

  return (
    <>
      <PageToolbar label="Leave request filters">
        <Field as="select" hideLabel label="Status" placeholder="All statuses" value={filters.status} onChange={setFilter('status')} options={STATUS_FILTER} />
        <Field as="select" hideLabel label="Employee" placeholder="All employees" value={filters.employeeId} onChange={setFilter('employeeId')} options={lookups.employees.map(empOption)} />
        <Field as="select" hideLabel label="Department" placeholder="All departments" value={filters.departmentId} onChange={setFilter('departmentId')}
          options={lookups.departments.map((d) => ({ value: d.id, label: d.name }))} />
        <Field as="select" hideLabel label="Year" placeholder="All years" value={filters.year} onChange={setFilter('year')}
          options={[thisYear - 1, thisYear, thisYear + 1].map((y) => ({ value: y, label: String(y) }))} />
        {filtered && <Button size="sm" onClick={() => { setFilters(NO_FILTERS); setPage(1); }}>Reset filters</Button>}
      </PageToolbar>

      <Table caption="Leave requests" columns={columns.filter(c=>canManage||c.key!=='act')} rows={data.items.map(queueRow)} loading={state.loading} error={state.error} onRetry={refresh}
        empty={filters.status === 'pending' && !filtered ? 'No requests are waiting for a decision' : 'No leave requests match these filters'} />
      <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} loading={state.loading} error={state.error} />

      {canManage && deciding && <DecisionDialog key={`${deciding.request.id}-${deciding.decision}`} {...deciding} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); refresh(); }} />}
    </>
  );
}

function Entitlements({ employees }) {
  const pageRefresh = usePageRefresh();
  const canManage=usePermission('leave.manage');
  const toast = useToast();
  const [employeeId, setEmployeeId] = useState('');
  const [year, setYear] = useState(null); // null = the server's current company year
  const [data, setData] = useState({ year: null, items: [] });
  const [state, setState] = useState({ loading: false, error: '' });
  const [editing, setEditing] = useState(null); // null | a balance row
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const employee = employees.find((e) => String(e.id) === String(employeeId));

  useEffect(() => {
    if (!employeeId) { setData({ year: null, items: [] }); return undefined; }
    const ctrl = new AbortController();
    setState({ loading: true, error: '' });
    get('/leave-admin/balances', { employeeId, year }, { signal: ctrl.signal })
      .then((r) => { setData(r); if (year === null) setYear(r.year); setState({ loading: false, error: '' }); })
      .catch((e) => { if (e.name !== 'AbortError') { setState({ loading: false, error: e.message }); toast.error(`Could not load balances: ${e.message}`); } });
    return () => ctrl.abort();
  }, [employeeId, year, reload, toast, pageRefresh]);

  const years = data.year ? [data.year - 1, data.year, data.year + 1].map((y) => ({ value: y, label: String(y) })) : [];
  const columns = [
    { key: 'name', header: 'Leave type', render: b => <strong>{b.name}</strong> },
    { key: 'active', header: 'Status', render: b => b.active===false ? 'Retired' : 'Active' },
    { key: 'entitled', header: 'Entitlement', align: 'num', render: (b) => (b.hasBalance ? b.entitled : '—') },
    { key: 'adjusted', header: 'HR adjustment', align: 'num', render: (b) => (b.hasBalance ? `${b.adjusted > 0 ? '+' : ''}${b.adjusted}` : '—') },
    { key: 'used', header: 'Used', align: 'num' },
    { key: 'pending', header: 'Pending', align: 'num' },
    { key: 'remaining', header: 'Left', align: 'num', render: (b) => (b.hasBalance ? b.remaining : 'No limit') },
    { key: 'act', align: 'action', header:'Change', render: (b) => canManage && data.canManage!==false && b.hasBalance && (
      <Button size="sm" onClick={() => setEditing(b)} aria-label={`Change ${b.name.toLowerCase()} balance of ${employee?.fullName}`}>Change</Button>
    ) },
  ];

  return (
    <>
      <PageToolbar label="Leave entitlement filters">
        <Field as="select" hideLabel label="Employee" placeholder="Choose an employee…" value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); setYear(null); }} options={employees.map(empOption)} />
        {years.length > 0 && <Field as="select" hideLabel label="Year" value={year ?? data.year} onChange={(e) => setYear(Number(e.target.value))} options={years} />}
      </PageToolbar>
      {employeeId && (
        <Table caption={`Leave balances of ${employee?.fullName ?? 'employee'}`} columns={columns.filter(c=>canManage||c.key!=='act')} rowKey="leaveTypeId" rows={data.items}
          loading={state.loading} error={state.error} onRetry={refresh} empty="No leave types" />
      )}
      {data.items.some((b) => b.hasBalance) && <small className="muted">Working days only; pending requests reserve balance.</small>}

      {canManage && editing && <EntitlementDialog key={`${employeeId}-${editing.leaveTypeId}-${data.year}`} employee={employee} balance={editing} year={data.year}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
    </>
  );
}
