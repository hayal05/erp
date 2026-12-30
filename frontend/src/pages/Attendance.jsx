import { ErrorState } from '../components/FeedbackState.jsx';
import { PageHeading, PageToolbar, SectionTabs } from '../components/PageLayout.jsx';
import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import {usePageRefresh} from '../api/pageRefresh.jsx';
import Skeleton from '../components/Skeleton.jsx';
import {usePermission} from '../api/auth.jsx';
import { useCallback, useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Table, { Badge, Pager } from '../components/Table.jsx';
import { useToast } from '../components/Toast.jsx';
import { get } from '../api/client.js';
import CorrectionDialog from './CorrectionDialog.jsx';
import { STATUS_LABEL, STATUS_OPTIONS, STATUS_TONE, formatWorkDate } from './attendanceForm.js';

const PAGE_SIZE = 20;
const KIND_LABEL = { check_in: 'Check-in', check_out: 'Check-out' };
const NO_FILTERS = { from: '', to: '', employeeId: '', departmentId: '', status: '' };

// Selfie viewer. The signed link is requested when HR opens the photo (each view is audited on the server), kept only in this
// component's state, and dropped on close: it expires in minutes and must not be cached or stored.
function PhotoViewer({ view, onClose }) {
  const pageRefresh = usePageRefresh();
  const { record, kind } = view;
  const [state, setState] = useState({ status: 'loading', url: '' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: 'loading', url: '' });
    get(`/attendance-records/${record.id}/photos/${kind}`, undefined, { signal: ctrl.signal })
      .then((r) => setState({ status: 'ready', url: r.url }))
      .catch((e) => {
        if (e.name === 'AbortError') return;
        setState({ status: 'error', url: '', message: e.status === 503 ? 'Photo storage is not available right now.' : e.message });
      });
    return () => ctrl.abort();
  }, [record.id, kind, attempt, pageRefresh]);

  const title = <><span className="employee-name">{record.fullName}</span> · {KIND_LABEL[kind]} selfie · {formatWorkDate(record.workDate)}</>;
  return (
    <Modal open wide title={title} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="photo-view" aria-busy={state.status === 'loading' || undefined}>
        {state.status === 'loading' && <Skeleton variant="image" label="Loading photo…" />}
        {state.status === 'ready' && (
          <img className="photo-img" src={state.url} alt={`${KIND_LABEL[kind]} selfie of ${record.fullName}`}
            onError={() => setState({ status: 'error', url: '', message: 'The photo could not be loaded. The link may have expired.' })} />
        )}
        {state.status === 'error' && (
          <ErrorState onRetry={() => setAttempt((n) => n + 1)}>{state.message}</ErrorState>
        )}
      </div>
    </Modal>
  );
}

export default function Attendance() {
  const pageRefresh = usePageRefresh();
  const canManage=usePermission('attendance.manage');
  const toast = useToast();
  const query=new URLSearchParams(useLocation().search);
  const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value??'')?value:'';
  const [view, setView] = useState(()=>query.get('view')==='archive'?'archive':'today');
  const [filters, setFilters] = useState(()=>({...NO_FILTERS,from:query.get('view')==='archive'?validDate(query.get('from')):'',to:query.get('view')==='archive'?validDate(query.get('to')):'',employeeId:positiveId(query.get('employeeId'))??'',status:STATUS_OPTIONS.some(option=>option.value===query.get('status'))?query.get('status'):''}));
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0, today: '' });
  const [state, setState] = useState({ loading: true, error: '' });
  const [lookups, setLookups] = useState({ departments: [], employees: [] });
  const [photo, setPhoto] = useState(null);       // null | { record, kind }
  const [correcting, setCorrecting] = useState(null); // null | record
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const ctrl = new AbortController();
    get('/attendance-records/lookups',undefined,{signal:ctrl.signal})
      .then(r=>setLookups(r))
      .catch((e) => { if (e.name !== 'AbortError') toast.error(`Could not load the filter lists: ${e.message}`); });
    return () => ctrl.abort();
  }, [toast, pageRefresh]);

  useEffect(() => {
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true, error: '' }));
    get('/attendance-records', { page, pageSize: PAGE_SIZE, ...filters, view }, { signal: ctrl.signal })
      .then((res) => { if (ctrl.signal.aborted) return; setData(res); setState({ loading: false, error: '' }); })
      .catch((e) => { if (e.name !== 'AbortError') setState({ loading: false, error: e.message }); });
    return () => ctrl.abort();
  }, [page, filters, view, reload, pageRefresh]);

  const setFilter = (k) => (e) => { setFilters((f) => ({ ...f, [k]: e.target.value })); setPage(1); };
  const rangeBad = filters.from && filters.to && filters.from > filters.to;
  const filtered = Object.values(filters).some(Boolean);

  const columns = [
    { key: 'workDate', header: 'Date', className: 'nowrap', render: (r) => formatWorkDate(r.workDate) },
    { key: 'employeeCode', header: 'Employee ID', className: 'nowrap' },
    { key: 'fullName', header: 'Employee', render: (r) => <span className="employee-name">{r.fullName}</span> },
    { key: 'departmentName', header: 'Department', render: (r) => r.departmentName ?? '—' },
    { key: 'checkInTime', header: 'In', className: 'nowrap', render: (r) => r.checkInTime ?? '—' },
    { key: 'checkOutTime', header: 'Out', className: 'nowrap', render: (r) => r.checkOutTime ?? '—' },
    { key: 'status', header: 'Status', render: (r) => <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge> },
    { key: 'lateMinutes', header: 'Late (minutes)', align: 'num', render: r => r.status === 'late' && r.lateMinutes > 0 ? r.lateMinutes : '—' },
    { key: 'correctedAt', header: 'Correction', render: r => r.correctedAt ? 'Corrected' : '—' },
    { key: 'correctedByName', header: 'Corrected by', render: r => r.correctedAt ? r.correctedByName ?? 'HR' : '—' },
    { key: 'correctionReason', header: 'Correction reason', render: r => r.correctedAt && r.correctionReason ? <details className="leave-text"><summary>View reason</summary><p>{r.correctionReason}</p></details> : '—' },
    ...['check_in','check_out'].map(kind => ({
      key: kind === 'check_in' ? 'hasCheckInPhoto' : 'hasCheckOutPhoto',
      header: kind === 'check_in' ? 'Check-in selfie' : 'Check-out selfie', className: 'nowrap',
      render: r => (kind === 'check_in' ? r.hasCheckInPhoto : r.hasCheckOutPhoto)
        ? <Button size="sm" onClick={() => setPhoto({ record: r, kind })} aria-label={`View ${KIND_LABEL[kind].toLowerCase()} selfie of ${r.fullName}`}><Camera size={14} aria-hidden="true" /> {kind === 'check_in' ? 'In' : 'Out'}</Button>
        : <span className="muted">None</span>
    })),
    { key: 'actions', align: 'action', header:'Actions', className: 'nowrap', render: (r) => (
      r.canCorrect!==false&&<Button size="sm" onClick={() => setCorrecting(r)} aria-label={`Correct attendance of ${r.fullName} on ${formatWorkDate(r.workDate)}`}>Correct</Button>
    ) },
  ];

  return (
    <section className="stack attendance-page">
      <PageHeading title="Attendance" meta={view === 'today' && data.today && <time className="muted" dateTime={data.today}>{formatWorkDate(data.today)}</time>}
        actions={<SectionTabs label="Attendance views" items={[[ 'today','Today' ],[ 'archive','Archive' ]]} value={view}
          onChange={next=>{setView(next);setFilters(NO_FILTERS);setPage(1);}}/>}/>

      <PageToolbar label="Attendance filters">
        {view === 'archive' && <><Field label="From" type="date" value={filters.from} onChange={setFilter('from')} />
        <Field label="To" type="date" value={filters.to} onChange={setFilter('to')} error={rangeBad ? 'Must be on or after the start date' : undefined} /></>}
        <Field as="select" hideLabel label="Employee" placeholder="All employees" value={filters.employeeId} onChange={setFilter('employeeId')}
          options={lookups.employees.map((e) => ({ value: e.id, label: `${e.fullName} (${e.employeeCode})` }))} />
        <Field as="select" hideLabel label="Department" placeholder="All departments" value={filters.departmentId} onChange={setFilter('departmentId')}
          options={lookups.departments.map((d) => ({ value: d.id, label: d.name }))} />
        <Field as="select" hideLabel label="Status" placeholder="All statuses" value={filters.status} onChange={setFilter('status')} options={STATUS_OPTIONS} />
        {filtered && <Button size="sm" onClick={() => { setFilters(NO_FILTERS); setPage(1); }}>Clear filters</Button>}
      </PageToolbar>

      <Table caption={view === 'today' ? "Today's attendance" : 'Attendance archive'} columns={columns.filter(c=>canManage||c.key!=='actions')} rows={rangeBad ? [] : data.items} loading={state.loading} error={state.error} onRetry={refresh}
        empty={filtered ? 'No attendance records match these filters' : view === 'today' ? 'No attendance recorded today' : 'No archived attendance records'} />
      <Pager page={page} pageSize={PAGE_SIZE} total={rangeBad ? 0 : data.total} onPage={setPage} loading={state.loading} error={state.error} />

      {photo && <PhotoViewer key={`${photo.record.id}-${photo.kind}`} view={photo} onClose={() => setPhoto(null)} />}
      {canManage && correcting && <CorrectionDialog key={correcting.id} record={correcting} onClose={() => setCorrecting(null)} onSaved={() => { setCorrecting(null); refresh(); }} />}
    </section>
  );
}
