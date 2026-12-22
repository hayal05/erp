import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { get, getFile } from '../api/client.js';
import { usePageRefresh } from '../api/pageRefresh.jsx';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Table, { Badge, Pager } from '../components/Table.jsx';
import { reportPeriodRange } from './reportPeriod.js';
import { reportCatalog, reportFiltersChanged, formatReportMoney, formatReportCount } from './reportView.js';
import { ResourceState, useResource } from './payrollResource.jsx';
import ReportAnalytics from './ReportAnalytics.jsx';

const PAGE_SIZE = 20;
const periods = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom range' },
];
const isRangeDate = filter => filter.key === 'from' || filter.key === 'to';
const formatLabels = { xlsx: 'Excel', pdf: 'PDF', docx: 'Word' };
const loanStatusTone = { active: 'ok', paused: 'warn', repaid: 'neutral' };

export default function Reports() {
  const catalog = useResource('/reports');
  const analytics = catalog.data?.analytics ?? [];
  const reports = catalog.data?.items ?? [];
  const [tab, setTab] = useState('analytics');
  const [search,setSearch]=useState('');
  const [opening, setOpening] = useState({ revision: 0, filters: null });
  const id = useId();
  const active = analytics.length && tab === 'analytics' ? 'analytics' : 'table';
  const tabLabels = [['analytics','Analytics'],['table','Report table']];
  function openPayrollDetails(filters, reportId = 'payroll-register') {
    setSearch('');
    setOpening(current=>({ revision: current.revision + 1, filters, reportId }));
    setTab('table');
    document.getElementById(`${id}-tab-table`)?.focus();
  }
  function moveTab(event, value) {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'analytics' : event.key === 'End' ? 'table' : value === 'analytics' ? 'table' : 'analytics';
    setTab(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  }
  return <section className="stack reports-page">
    <div className="row between reports-heading"><h1>Reports</h1>
      {active==='table'&&!!reports.length&&<Field label="Search reports" type="search" placeholder="Search reports"
        value={search} onChange={event=>setSearch(event.target.value)}/>}
    </div>
    <ResourceState loading={catalog.loading && !catalog.data} error={catalog.error} onRetry={catalog.reload} />
    {catalog.data && !reports.length && !analytics.length && <p className="muted">No reports available</p>}
    {!!analytics.length && <div className="report-view-tabs" role="tablist" aria-label="Reports views">
      {tabLabels.map(([value,label])=><button key={value} type="button" role="tab" id={`${id}-tab-${value}`}
        aria-controls={`${id}-panel-${value}`} aria-selected={active===value} tabIndex={active===value?0:-1}
        onClick={()=>setTab(value)} onKeyDown={event=>moveTab(event,value)}>{label}</button>)}
    </div>}
    {!!analytics.length && <div id={`${id}-panel-analytics`} role="tabpanel" aria-labelledby={`${id}-tab-analytics`} hidden={active!=='analytics'}>
      <ReportAnalytics active={active==='analytics'} items={analytics} today={catalog.data.today} onReport={openPayrollDetails}/>
    </div>}
    {!!reports.length && <div id={`${id}-panel-table`} role={analytics.length?'tabpanel':undefined}
      aria-labelledby={analytics.length?`${id}-tab-table`:undefined} hidden={active!=='table'}>
      <ReportTable key={opening.revision} reports={reports} today={catalog.data.today} initialFilters={opening.filters} initialReportId={opening.reportId} search={search}/>
    </div>}
  </section>;
}

function ReportTable({reports,today,initialFilters,initialReportId='payroll-register',search}) {
  const [category, setCategory] = useState(initialFilters ? reports.find(report=>report.id===initialReportId)?.group??'' : '');
  const [selected, setSelected] = useState(initialFilters ? initialReportId : '');
  useEffect(()=>{if(search.trim())setCategory('');},[search]);
  const { categories, matches, choices, report } = reportCatalog(reports, category, search, selected);
  const picker = <div className="reports-picker">
    <Field label="Category" as="select" placeholder="All categories" value={categories.includes(category) ? category : ''}
      options={categories.map(group => ({ value: group, label: group }))}
      onChange={e => {
        setCategory(e.target.value);
        if (e.target.value && report?.group !== e.target.value) setSelected('');
      }} />
    <Field label="Report" as="select" placeholder={matches.length ? 'Choose a report' : 'No matching reports'}
      value={report?.id ?? ''} options={choices.map(item => ({ value: item.id, label: item.title }))}
      disabled={!choices.length} onChange={e => setSelected(e.target.value)} />
    {!matches.length && search.trim() && <p className="muted reports-no-match" role="status">No reports match your search.</p>}
  </div>;
  // Consume the drill-down seed once. Ordinary report selection never reuses it.
  const [seed,setSeed]=useState(initialFilters);
  return <section className="stack report-table-view" aria-label="Report table">
    {report
      ? <Preview key={report.id} report={report} today={today} picker={picker}
        initialFilters={report.id===initialReportId?seed:null} onSeedConsumed={()=>setSeed(null)}/>
      : <div className="card reports-controls">{picker}</div>}
  </section>;
}

// A single export control; opening it does not trigger a download. The
// ordinary buttons are keyboard accessible, and escape/outside click close it.
function ReportExport({ formats, disabled, busy, onDownload }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null), first = useRef(null);
  const id = useId();
  const expanded = open && !disabled && !busy;
  useEffect(() => {
    if (!expanded) return;
    first.current?.focus();
    function outside(event) { if (!root.current?.contains(event.target)) setOpen(false); }
    function escape(event) {
      if (event.key === 'Escape') { setOpen(false); root.current?.querySelector('button')?.focus(); }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded]);
  useEffect(() => { if (disabled || busy) setOpen(false); }, [disabled, busy]);
  return <div className="report-export" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <Button size="sm" busy={busy} disabled={disabled || !formats.length} aria-expanded={expanded}
      aria-controls={expanded ? id : undefined} onClick={() => setOpen(value => !value)}>
      Export <ChevronDown size={15} aria-hidden="true" />
    </Button>
    {expanded && <div className="report-export-options" id={id} role="group" aria-label="Export format">
      {formats.map((format, i) => <button type="button" key={format} ref={i === 0 ? first : undefined}
        onClick={() => { setOpen(false); root.current?.querySelector('button')?.focus(); onDownload(format); }}>
        {formatLabels[format] ?? format.toUpperCase()}
      </button>)}
    </div>}
  </div>;
}

function ReportResults({ report, data, loading, error, onRetry, page, onPage, filtersChanged }) {
  const total = data?.total;
  const metrics = !loading && !error ? data?.summaryMetrics ?? [] : [];
  const columns = (data?.columns ?? report.columns).map(column => column.type === 'money'
    ? { ...column, align: 'num', render: row => formatReportMoney(row[column.key]) }
    : report.id === 'staff-loan-balances' && column.key === 'status'
      ? { ...column, render: row => <Badge tone={loanStatusTone[row.status] ?? 'neutral'}>{row.status ? row.status[0].toUpperCase() + row.status.slice(1) : ''}</Badge> }
      : column);
  return <>
    {filtersChanged && <p className="report-filter-notice" role="status">Filters changed. Select Preview to update the results and enable export.</p>}
    {!!metrics.length && <div className="report-summary-grid" role="group" aria-label="Report summary for all matching records">
      {metrics.map(({ label, value }, index) => <div className="card report-summary-metric" key={index}>
        <strong>{value}</strong><span>{label}</span>
      </div>)}
    </div>}
    <section className="card report-results" aria-label={report.title + ' results'}>
      <header className="row between report-results-heading">
        <h2>{report.title}</h2>
        {!loading && !error && Number.isFinite(total) && <span className="muted" role="status">{formatReportCount(total)} matching records</span>}
      </header>
      <Table caption={report.title} columns={columns} rows={loading || error ? [] : data?.items} loading={loading}
        error={error} onRetry={onRetry} empty="No saved records match these filters" />
      {data && !loading && !error && <div className="report-results-footer"><Pager page={page} pageSize={PAGE_SIZE}
        total={total} onPage={onPage} disabled={filtersChanged} numbered itemLabel="records" /></div>}
    </section>
  </>;
}

// Associate each result with the exact submitted filters, page and refresh.
// A previous preview can never briefly re-enable export for a new query.
function useReportPreview(reportId, submitted, page) {
  const refresh = usePageRefresh();
  const [revision, setRevision] = useState(0);
  const query = submitted ? JSON.stringify({ ...submitted, page, pageSize: PAGE_SIZE }) : null;
  const key = query ? JSON.stringify([reportId, query, refresh, revision]) : null;
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    get(`/reports/${reportId}/preview`, JSON.parse(query), { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ key, data, error: '' });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key, data: null, error: error.message || 'Could not load report' });
    });
    return () => controller.abort();
  }, [key, query, reportId]);
  const current = key !== null && result?.key === key ? result : null;
  return { data: current?.data ?? null, error: current?.error ?? '', loading: Boolean(key && !current), reload: () => setRevision(value => value + 1) };
}

function Preview({ report, today, picker, initialFilters, onSeedConsumed }) {
  const [filters, setFilters] = useState(() => Object.fromEntries(
    report.filters.map(filter => [filter.key, initialFilters?.[filter.key] ?? filter.default ?? (filter.type === 'date' ? today : filter.type === 'month' ? today.slice(0, 7) : filter.key === 'year' ? today.slice(0, 4) : '')])));
  useEffect(()=>{if(initialFilters)onSeedConsumed?.();},[initialFilters,onSeedConsumed]);
  const hasRange = report.filters.some(filter => filter.key === 'from') && report.filters.some(filter => filter.key === 'to');
  const [period, setPeriod] = useState('custom');
  const [periodAnchor, setPeriodAnchor] = useState(today);
  const [submitted, setSubmitted] = useState(()=>initialFilters?{...filters}:null);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const needsLookups = report.filters.some(filter => filter.lookup);
  const lookups = useResource(needsLookups ? report.lookupPath ?? '/attendance-records/lookups' : null);
  const lookupOptions = {
    ...Object.fromEntries(['departments','cycles','positions','grades','ratings','loanTypes'].map(key => [
      key, (lookups.data?.[key] ?? []).map(item => ({ value: item.id, label: item.name })),
    ])),
    employees: (lookups.data?.employees ?? [])
      .filter(employee => !filters.departmentId || String(employee.departmentId) === String(filters.departmentId))
      .map(employee => ({ value: employee.id, label: `${employee.fullName} · ${employee.employeeCode}` })),
  };
  const preview = useReportPreview(report.id, submitted, page);

  function changePeriod(next) {
    setPeriod(next);
    if (next !== 'custom') updatePeriodAnchor(next, next === 'monthly' ? today.slice(0, 7) : today);
  }
  function updatePeriodAnchor(mode, anchor) {
    setPeriodAnchor(anchor);
    setFilters(current => ({ ...current, ...reportPeriodRange(mode, anchor) }));
  }
  function run(event) {
    event.preventDefault();
    setExportError('');
    setPage(1);
    setSubmitted({ ...filters });
    preview.reload();
  }

  const filtersChanged = reportFiltersChanged(report.filters, filters, submitted);
  const exportDisabled = Boolean(exporting || !submitted || filtersChanged || preview.loading || !preview.data || preview.error);
  async function download(format) {
    if (exportDisabled || !report.formats.includes(format)) return;
    setExporting(true);
    setExportError('');
    try {
      const file = await getFile(`/reports/${report.id}/export.${format}`, { query: submitted });
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${report.id}-${submitted.date ?? submitted.month ?? submitted.year ?? (submitted.from && submitted.to ? `${submitted.from}-to-${submitted.to}` : submitted.from || submitted.to || preview.data?.today || today)}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError(error.message);
    } finally {
      setExporting(false);
    }
  }

  return <section className="stack reports-preview" aria-label={report.title}>
    <div className="card reports-controls">
      {picker}
      {lookups.error && <ResourceState error={lookups.error} onRetry={lookups.reload} />}
      <form className="reports-toolbar" onSubmit={run}>
        <div className="reports-filters">
          {hasRange && <Field as="select" label="Date period" options={periods} value={period}
            onChange={event => changePeriod(event.target.value)} />}
          {hasRange && period !== 'custom' && <Field key={period} label={period === 'weekly' ? 'Week of' : 'Month'}
            type={period === 'weekly' ? 'date' : 'month'} required value={periodAnchor}
            onChange={event => updatePeriodAnchor(period, event.target.value)} />}
          {report.filters.filter(filter => !hasRange || period === 'custom' || !isRangeDate(filter)).map(filter => <Field key={filter.key} label={filter.label}
            as={filter.type === 'select' ? 'select' : undefined}
            type={filter.type === 'select' ? undefined : filter.type}
            placeholder={filter.placeholder} options={filter.options ?? lookupOptions[filter.lookup]}
            disabled={Boolean(filter.lookup && (lookups.loading || lookups.error))}
            min={filter.key === 'to' ? filters.from || filter.min : filter.min}
            max={filter.key === 'from' ? filters.to || filter.max : filter.max}
            required={filter.required} value={filters[filter.key]}
            onChange={e => setFilters(current => ({ ...current,
              ...(filter.key === 'departmentId' ? { employeeId: '' } : {}), [filter.key]: e.target.value,
            }))} />)}
        </div>
        <div className="reports-actions">
          {report.description && <details className="report-notes">
            <summary>Notes</summary><p>{report.description}</p>
          </details>}
          <Button size="sm" type="submit" variant="primary" busy={preview.loading} disabled={exporting || (needsLookups && (lookups.loading || Boolean(lookups.error)))}>Preview</Button>
          <ReportExport formats={report.formats} disabled={exportDisabled} busy={exporting} onDownload={download} />
        </div>
      </form>
    </div>
    {exportError && <p role="alert" className="form-error">{exportError}</p>}
    {submitted && <ReportResults report={report} data={preview.data} loading={preview.loading}
      error={preview.error} onRetry={preview.reload} page={page} onPage={setPage} filtersChanged={filtersChanged} />}
  </section>;
}
