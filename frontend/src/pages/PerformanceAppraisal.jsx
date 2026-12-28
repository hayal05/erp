import { PageHeading, PageToolbar, SectionTabs } from '../components/PageLayout.jsx';
import {useLocation} from 'react-router-dom';
import {positiveId} from './dashboardIssueLinks.js';
import { useEffect, useState } from 'react';
import { useAuth, usePermission } from '../api/auth.jsx';
import AppraisalApprovals from './AppraisalApprovals.jsx';
import AppraisalCycles, { MyAppraisalAssignments } from './AppraisalCycles.jsx';
import AppraisalTemplates, { templateScopeLabels } from './AppraisalTemplates.jsx';
import Field from '../components/Field.jsx';
import Table, { Pager } from '../components/Table.jsx';
import { useResource } from './payrollResource.jsx';

const PAGE_SIZE = 25;

export default function PerformanceAppraisal() {
  const canConfigure = usePermission('appraisals.configure');
  const canReview = usePermission('appraisals.review');
  const canApprove = usePermission('appraisals.approve');
  const params=new URLSearchParams(useLocation().search),{user}=useAuth();
  const allConfig=(user?.accessRoles??[]).some(role=>role==='admin'||role==='hr')||(user?.customGrants??[]).some(grant=>grant.scopeType==='all'&&grant.permissions?.includes('appraisals.configure'));
  const [tab, setTab] = useState(()=>canConfigure&&allConfig&&positiveId(params.get('cycleId'))?'cycles':'employees');
  return <section className="stack">
    <PageHeading title="Performance Appraisal" actions={(canConfigure||canReview||canApprove)&&<SectionTabs label="Appraisal sections"
      items={[[ 'employees','Employees' ],canConfigure&&['templates','Templates'],canConfigure&&['cycles','Cycles'],
        canReview&&['assignments','My assignments'],canApprove&&['approvals','Approvals']]} value={tab} onChange={setTab}/>}/>
    {canConfigure && tab === 'templates' ? <AppraisalTemplates />
      : canConfigure && tab === 'cycles' ? <AppraisalCycles />
      : canReview && tab === 'assignments' ? <MyAppraisalAssignments />
      : canApprove && tab === 'approvals' ? <AppraisalApprovals />
      : <EmployeeRoster />}
  </section>;
}

function EmployeeRoster() {
  const canReview = usePermission('appraisals.review');
  const canApprove = usePermission('appraisals.approve');
  const initialSearch=(new URLSearchParams(useLocation().search).get('search')??'').slice(0,120);
  const [search, setSearch] = useState(initialSearch);
  const [query, setQuery] = useState(initialSearch);
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const roster = useResource('/appraisals/employees', { search: query, page, pageSize: PAGE_SIZE });
  const columns = [
    { key: 'employeeCode', header: 'Employee ID' },
    { key: 'fullName', header: 'Employee' },
    { key: 'department', header: 'Department', render: row => row.department ?? '—' },
    { key: 'templateName', header: 'Draft template', render: ({template}) => template?.status==='matched'?template.name:'—' },
    { key: 'templateStatus', header: 'Template match', render: ({template}) => template?.status==='matched'?'Matched':template?.status==='conflict'?'Conflict':'No match' },
    { key: 'templateScope', header: 'Conflict scope', render: ({template}) => template?.status==='conflict'?templateScopeLabels[template.scope]:'—' },
    { key: 'templateCount', header: 'Conflicting templates', align:'num', render: ({template}) => template?.status==='conflict'?template.count:'—' },
    ...(canReview ? [{ key: 'canReview', header: 'Review access', render: row => row.canReview ? 'Allowed' : '—' }] : []),
    ...(canApprove ? [{ key: 'canApprove', header: 'Approval access', render: row => row.canApprove ? 'Allowed' : '—' }] : []),
  ];

  return <div className="stack">
    <PageToolbar label="Appraisal employee filters">
      <Field type="search" label="Search appraisal employees" placeholder="Employee name or ID"
        value={search} onChange={event => setSearch(event.target.value)} maxLength={120} />
    </PageToolbar>
    <Table caption="Employees in appraisal scope" columns={columns} rows={roster.loading ? [] : roster.data?.items}
      loading={roster.loading} error={roster.error} onRetry={roster.reload} empty="No employees match" />
    <Pager page={page} pageSize={PAGE_SIZE} total={roster.data?.total ?? 0} onPage={setPage} loading={roster.loading} error={roster.error} />
  </div>;
}
