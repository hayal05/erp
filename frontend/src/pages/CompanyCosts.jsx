import { PageHeading } from '../components/PageLayout.jsx';
import {usePageRefresh} from '../api/pageRefresh.jsx';
import {workspacePath,workspaceArea} from '../api/workspaces.js';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import Button from '../components/Button.jsx';
import Modal from '../components/Modal.jsx';
import Table, { Pager } from '../components/Table.jsx';
import { get } from '../api/client.js';
import { formatMoney } from '../api/money.js';
const SIZE = 12, DETAIL_SIZE = 25;
export default function CompanyCosts() {
  const pageRefresh = usePageRefresh();
  const {pathname}=useLocation();
  const [page, setPage] = useState(1), [retry, setRetry] = useState(0), [detail, setDetail] = useState(null);
  const [state, setState] = useState({ items: [], total: 0, loading: true, error: '' });
  useEffect(() => {
    const ctrl = new AbortController(); setState(s => ({ ...s, loading: true, error: '' }));
    get('/payroll-costs', { page, pageSize: SIZE }, { signal: ctrl.signal })
      .then(r => { if (!ctrl.signal.aborted) setState({ ...r, loading: false, error: '' }); })
      .catch(e => { if (!ctrl.signal.aborted) setState({ items: [], total: 0, loading: false, error: e.message }); });
    return () => ctrl.abort();
  }, [page, retry, pageRefresh]);
  const totalButton = (r, kind) => <button type="button" className="salary-cell" onClick={() => setDetail({ period: r, kind })}
    aria-label={`View ${kind === 'salary' ? 'salary paid' : 'company pension'} details for ${r.month}`}>{formatMoney(kind === 'salary' ? r.salaryPaidMinor : r.companyPensionMinor)}</button>;
  return <section className="stack company-costs-page" aria-labelledby="company-costs-title">
    <PageHeading title="Company costs" titleId="company-costs-title" meta={<span className="muted cost-scope">Paid payrolls</span>} actions={<Link className="btn sm" to={workspacePath('/hr/payroll',pathname)}>Back to payroll</Link>}/>
    <Table caption="Monthly company payroll costs" columns={[
      { key: 'month', header: 'Month' }, { key: 'paidOn', header: 'Paid on' }, { key: 'currency', header: 'Currency' },
      { key: 'employeeCount', header: 'Employees', align: 'num' },
      { key: 'salaryPaidMinor', header: 'Salary paid (net)', align: 'num', render: r => totalButton(r, 'salary') },
      { key: 'companyPensionMinor', header: 'Company pension', align: 'num', render: r => totalButton(r, 'pension') },
    ]} rows={state.items} loading={state.loading} error={state.error} onRetry={() => setRetry(n => n + 1)} empty="No paid payrolls yet." />
    <Pager page={page} pageSize={SIZE} total={state.total} onPage={setPage} loading={state.loading} error={state.error} />
    {detail && <CostDetails key={`${detail.period.id}-${detail.kind}`} {...detail} onClose={() => setDetail(null)} />}
  </section>;
}
function CostDetails({ period, kind, onClose }) {
  const pageRefresh = usePageRefresh();
  const [page, setPage] = useState(1), [retry, setRetry] = useState(0);
  const [state, setState] = useState({ items: [], total: 0, loading: true, error: '' });
  useEffect(() => {
    const ctrl = new AbortController(); setState(s => ({ ...s, loading: true, error: '' }));
    get(`/payroll-costs/${period.id}/entries`, { page, pageSize: DETAIL_SIZE }, { signal: ctrl.signal })
      .then(r => { if (!ctrl.signal.aborted) setState({ ...r, loading: false, error: '' }); })
      .catch(e => { if (!ctrl.signal.aborted) setState({ items: [], total: 0, loading: false, error: e.message }); });
    return () => ctrl.abort();
  }, [period.id, page, retry, pageRefresh]);
  const salary = kind === 'salary';
  const money = (key, header) => ({ key, header, align: 'num', render: r => formatMoney(r[key]??0) });
  const columns = [{ key: 'employeeCode', header: 'Employee ID' }, { key: 'employeeName', header: 'Employee' },
    ...salary ? [money('basicMinor','Basic salary'), money('allowanceMinor','Allowance'), money('benefitMinor','Benefits'), money('grossMinor','Gross salary'),
      { key: 'deductions', header: 'Employee deductions', align: 'num', render: r => formatMoney(r.grossMinor - r.netMinor) }, money('netMinor','Salary paid (net)')]
      : [money('pensionableMinor','Pensionable salary'), { key: 'employerPensionRate', header: 'Company rate', align: 'num', render: r => `${r.employerPensionRate}%` }, money('employerPensionMinor','Company contribution')]];
  return <Modal open wide title={`${salary ? 'Salary paid' : 'Company pension'} · ${period.month}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
    <div className="stack cost-details"><div className="row between cost-detail-meta"><span>Paid on {period.paidOn}</span><span>{period.currency} · {period.employeeCount} employees</span></div>
      <dl className="cost-totals"><div><dt>{salary ? 'Net salary paid' : 'Company pension'}</dt><dd>{formatMoney(salary ? period.salaryPaidMinor : period.companyPensionMinor)} {period.currency}</dd></div>{salary && <><div><dt>Gross salary</dt><dd>{formatMoney(period.grossMinor)} {period.currency}</dd></div><div><dt>Employer cost</dt><dd>{formatMoney(period.employerCostMinor)} {period.currency}</dd></div></>}</dl>
      <Table caption={salary ? 'Employee salary payments' : 'Employer pension contributions'} columns={columns} rows={state.items} loading={state.loading} error={state.error} onRetry={() => setRetry(n => n + 1)} empty="No employee entries" />
      <Pager page={page} pageSize={DETAIL_SIZE} total={state.total} onPage={setPage} loading={state.loading} error={state.error} />
    </div>
  </Modal>;
}
