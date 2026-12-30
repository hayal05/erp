import { PageHeading } from '../components/PageLayout.jsx';
import {useState,useEffect} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {useAuth} from '../api/auth.jsx';
import {allowed,workspacePath} from '../api/workspaces.js';
import {onMutation} from '../api/client.js';
import {issueLocation,recordHref} from './dashboardIssueLinks.js';
import {vacancyApplicationTone} from '../components/statusTone.js';
import {useResource,ResourceState} from './payrollResource.jsx';
import Table,{Badge,Pager} from '../components/Table.jsx';

// A filtered record view in the existing destination module, without duplicating its actions.
// Normal module URLs still mount the original page and its unchanged controls.
export default function DashboardIssueRoute({children}){
 const {pathname,search}=useLocation(),{user}=useAuth(),issue=issueLocation(pathname,search);
 return issue&&allowed(user,'dashboard.read')?<IssueRecords key={issue.key} issue={issue}/>:children;
}
function IssueRecords({issue}){
 const {pathname}=useLocation(),[page,setPage]=useState(1);
 const result=useResource('/dashboard/issues/'+issue.key,{page,pageSize:25});
 useEffect(()=>onMutation(result.reload),[result.reload]);
 const data=result.data;
 const vacancy=issue.key==='pending_vacancy_applications';
 const columns=[
  {key:'employeeCode',header:'Employee ID',render:r=>r.employeeCode??'—'},
  {key:'name',header:vacancy?'Candidate':'Record',render:r=>r.employeeId?<span className="employee-name">{r.name}</span>:<strong>{r.name}</strong>},
  {key:'detail',header:vacancy?'Vacancy':'Details'},
  ...(vacancy?[{key:'status',header:'Status',render:r=><Badge tone={vacancyApplicationTone(r.status)}>{r.status==='shortlisted'?'Shortlisted':'Applied'}</Badge>}]:[]),
  {key:'date',header:vacancy?'Applied on':'Date',render:r=>r.date??'—'},
  {key:'actions', align: 'action',header:'Actions',render:r=><Link to={workspacePath(recordHref(issue.key,r),pathname)}>Open</Link>},
 ];
 return <section className="stack">
  <PageHeading title={issue.label} actions={<div className="row"><Link to={workspacePath('/hr',pathname)}>Dashboard</Link><Link to={pathname}>All records</Link></div>}/>
  {data&&<div className="row between"><span>{data.total} matching {data.total===1?'record':'records'}</span><time className="muted" dateTime={data.date}>{data.date}</time></div>}
  {data?.unavailable?<p className="muted">Retirement age not set</p>:!data?<ResourceState {...result} onRetry={result.reload} variant="table"/>:<>
   <Table caption={issue.label} columns={columns} rows={data.items} empty="No matching records." loading={result.loading} error={result.error} onRetry={result.reload}/>
   <Pager page={page} pageSize={25} total={data.total} onPage={setPage} loading={result.loading} error={result.error}/>
  </>}
 </section>;
}
