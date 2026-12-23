import { SkeletonRows } from './Skeleton.jsx';
import { pageInfo, pageNumbers } from './pagination.js';
import Button from './Button.jsx';
import { EmptyState, ErrorState } from './FeedbackState.jsx';
import { normalizeBadgeTone } from './statusTone.js';
import { tableCellClass } from './tableLayout.js';

// Compact data table with loading / error / empty states.
//   columns: [{ key, header, render?: (row) => node, align?: 'num' | 'action', className? }]
//   <Table columns={cols} rows={items} rowKey="id" loading={busy} error={msg} onRetry={reload} empty="No employees yet" />
export default function Table({ columns, rows = [], rowKey = 'id', caption, loading = false, error = '', onRetry, empty = 'Nothing to show', onRowClick, leadingRow = null, density = 'compact' }) {
  const span = columns.length;
  const initialLoading = loading && !rows.length && !error;
  const refreshing = loading && rows.length > 0 && !error;
  const state = error ? { cls: 'error', node: <ErrorState table onRetry={onRetry}>{error}</ErrorState> }
    : !rows.length ? { cls: '', node: <EmptyState table>{empty}</EmptyState> } : null;

  return <>
    {/* Announce updates outside the busy region; keep actual rows during refresh. */}
    <span className="sr-only" role="status">{initialLoading ? `Loading ${caption || 'records'}…` : refreshing ? `Updating ${caption || 'records'}…` : ''}</span>
    {/* tabIndex: a scrollable region must be reachable by keyboard */}
    <div className="table-wrap" role="region" aria-label={caption} tabIndex={0} aria-busy={loading && !error || undefined}>
      {refreshing && <div className="table-refresh" aria-hidden="true">Updating…</div>}
      <table className="table" data-density={density}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={tableCellClass(c)}>{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {leadingRow}
          {initialLoading ? <SkeletonRows columns={span} rows={5} /> : state ? (
            <tr><td colSpan={span} className={`state ${state.cls}`}>{state.node}</td></tr>
          ) : rows.map((row) => (
            <tr key={row[rowKey]} className={onRowClick ? 'clickable' : undefined} onClick={onRowClick ? () => onRowClick(row) : undefined}>
              {columns.map((c) => (
                <td key={c.key} className={tableCellClass(c)}>{c.render ? c.render(row) : row[c.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </>;
}

// Status chip: text plus colour (never colour alone). tone: ok | warn | danger | info | neutral
export const Badge = ({ tone = 'neutral', children }) => <span className={`badge ${normalizeBadgeTone(tone)}`}>{children}</span>;

// Numbered pagination with bounded page windows and Previous / Next.
export function Pager({ page, pageSize, total, onPage, disabled = false, numbered = true, itemLabel = 'records', loading = false, error = '' }) {
  const p = pageInfo({ page, pageSize, total });
  const inactive = disabled || loading;
  const label = p.total===1 ? ({records:'record',employees:'employee'}[itemLabel]??itemLabel) : itemLabel;
  const summary = error ? 'Results unavailable' : loading ? (p.total ? 'Updating results…' : 'Loading results…') : p.total === 0 ? 'No results' : `Showing ${p.from.toLocaleString()}–${p.to.toLocaleString()} of ${p.total.toLocaleString()}${label ? ' '+label : ''}`;
  return (
    <nav className="pager" aria-label="Pagination">
      <span aria-live="polite">{summary}</span>
      <span className="row pager-controls">
        <Button size="sm" disabled={inactive || !p.hasPrev} onClick={() => onPage(p.page - 1)}>Previous</Button>
        {numbered&&p.total>0&&pageNumbers(p).map((n,i)=>n===null
          ?<span key={`gap-${i}`} className="pager-gap" aria-hidden="true">…</span>
          :<Button key={n} size="sm" className="pager-page" variant={n===p.page?'primary':'default'} disabled={inactive}
            aria-label={`Page ${n}`} aria-current={n===p.page?'page':undefined} onClick={()=>{if(n!==p.page)onPage(n);}}>{n}</Button>)}
        <Button size="sm" disabled={inactive || !p.hasNext} onClick={() => onPage(p.page + 1)}>Next</Button>
      </span>
    </nav>
  );
}
