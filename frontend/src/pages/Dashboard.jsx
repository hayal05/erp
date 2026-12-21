import {useEffect,useState} from 'react';
import {onMutation} from '../api/client.js';
import {dashboardIssueDefinition} from '../../../shared/dashboardIssues.mjs';
import {issueHref} from './dashboardIssueLinks.js';
import {Users,CalendarCheck,Hourglass,Clock3,UserX,CalendarDays,ClipboardList} from 'lucide-react';
import {workspacePath} from '../api/workspaces.js';
import {useLocation} from 'react-router-dom';
import {Link as RouterLink} from 'react-router-dom';
import Button from '../components/Button.jsx';
import {SkeletonBlock,SkeletonRows} from '../components/Skeleton.jsx';
import Table,{Badge} from '../components/Table.jsx';
import {useResource,ResourceState} from './payrollResource.jsx';
const labels={present:'Present',late:'Late',absent:'Absent',on_leave:'On leave',incomplete:'Incomplete'};
const tone={present:'ok',late:'warn',absent:'danger',on_leave:'info',incomplete:'neutral'};
export default function Dashboard(){
 const r=useResource('/dashboard');
 const issues=useResource('/dashboard/issues');
 useEffect(()=>onMutation(()=>{r.reload();issues.reload();}),[r.reload,issues.reload]);
 const [issuesOpen,setIssuesOpen]=useState(true);
 return <section className="stack dashboard"><div className="row between dashboard-heading"><h1>Dashboard</h1>{r.data && <div className="row"><time className="muted" dateTime={r.data.date}>{r.data.date}</time><Button size="sm" aria-controls="dashboard-essential-issues" aria-expanded={issuesOpen} onClick={()=>setIssuesOpen(open=>!open)}>{issuesOpen?'Hide essential issues':'Show essential issues'}</Button></div>}</div>
 {r.data?<DashboardContent data={r.data} issuesOpen={issuesOpen} issues={issues}/>:r.loading?<DashboardLoading issuesOpen={issuesOpen}/>:<ResourceState variant="dashboard" loading={r.loading} error={r.error} onRetry={r.reload}/>}
 </section>;
}
// Use the same pane and grid layout during the initial load, without showing any placeholder data.
function DashboardLoading({issuesOpen}){
 return <div className={`dashboard-panes${issuesOpen?'':' dashboard-panes-collapsed'}`} role="status" aria-busy="true">
  <span className="sr-only">Loading dashboard…</span>
  <div className="stack dashboard-pane dashboard-workforce" aria-hidden="true">
   <h2>Workforce overview</h2>
   <div className="dashboard-main-stats">{Array.from({length:3},(_,i)=><div key={i} className={`card dashboard-stat${i===2?' dashboard-retirement':''}`}>
    <SkeletonBlock width="55%"/><SkeletonBlock className="skeleton-heading" width="35%"/>{i===2&&<SkeletonBlock width="85%"/>}
   </div>)}</div>
   <div className="dashboard-small-stats">{Array.from({length:4},(_,i)=><div key={i} className="card dashboard-mini"><SkeletonBlock width="60%"/><SkeletonBlock width="20%"/></div>)}</div>
   <div className="dashboard-charts">{['Gender share','Employees by department'].map(title=><div className="card dashboard-chart" key={title}><h2>{title}</h2><SkeletonBlock className="dashboard-loading-chart"/></div>)}</div>
   <DashboardLoadingTable title="Recent attendance" columns={5}/>
  </div>
  <div className="stack dashboard-pane dashboard-issues" hidden={!issuesOpen} aria-hidden="true">
   <h2>Essential issues</h2>
   <div className="dashboard-issue-summary">{['Urgent','Pending','Upcoming'].map(title=><div className="card dashboard-issue-group" key={title}><h3>{title}</h3><div className="row between"><SkeletonBlock width="55%"/><SkeletonBlock width="18%"/></div></div>)}</div>
   <DashboardLoadingTable title="Pending leave requests" columns={4}/>
  </div>
 </div>;
}
function DashboardLoadingTable({title,columns}){
 return <div className="dashboard-tables"><section className="stack"><h2>{title}</h2><div className="table-wrap"><table className="table"><tbody><SkeletonRows columns={columns} rows={3}/></tbody></table></div></section></div>;
}
function DashboardContent({data:d,issuesOpen=true,issues}){
 const s=d.stats;
 const attendance=[{key:'employeeName',header:'Employee',render:r=><span className="dashboard-employee"><strong>{r.employeeName}</strong><small className="muted">{r.employeeCode}</small></span>},
  {key:'date',header:'Date',className:'nowrap'},{key:'status',header:'Status',render:r=><Badge tone={tone[r.status]??'neutral'}>{labels[r.status]??r.status}</Badge>},
  {key:'checkIn',header:'In',render:r=>r.checkIn??'—'},{key:'checkOut',header:'Out',render:r=>r.checkOut??'—'}];
 const leaves=[{key:'employeeName',header:'Employee'},{key:'leaveType',header:'Leave'},{key:'dates',header:'Dates',render:r=><span className="nowrap">{r.start} – {r.end}</span>},{key:'days',header:'Days',align:'num'}];
 return <div className={`dashboard-panes${issuesOpen?'':' dashboard-panes-collapsed'}`}>
  <section className="stack dashboard-pane dashboard-workforce" aria-labelledby="dashboard-workforce-title" tabIndex={0}>
  <h2 id="dashboard-workforce-title">Workforce overview</h2>
  <div className="dashboard-main-stats">
   <article className="card dashboard-stat"><div className="row between"><h2><DayMetricIcon icon={Users}/>Employees</h2><WorkspaceLink to="/hr/employees" aria-label="View employees">View</WorkspaceLink></div><strong className="dashboard-number">{s.totalEmployees}</strong>

   </article>
   <article className="card dashboard-stat"><div className="row between"><h2><DayMetricIcon icon={CalendarCheck} tone="ok"/>Present today</h2><WorkspaceLink to="/hr/attendance" aria-label="View attendance">View</WorkspaceLink></div><strong className="dashboard-number">{s.presentToday}</strong></article>
   <article className="card dashboard-stat dashboard-retirement"><div className="row between"><h2><DayMetricIcon icon={Hourglass} tone="neutral"/>Retirement</h2><WorkspaceLink to="/hr/retirement" aria-label="View retirement">View</WorkspaceLink></div>
    {d.retirement?.retirementAge!=null?<dl className="dashboard-retirement-counts"><div><dt>Nearing · 3 months</dt><dd className="dashboard-number">{d.retirement.nearing}</dd></div><div><dt>Passed</dt><dd className="dashboard-number">{d.retirement.passed}</dd></div></dl>:<span className="muted">Retirement age not set</span>}
   </article>
  </div>
  <div className="dashboard-small-stats">
   {[['Late today',s.lateToday,Clock3,'warn'],['Absent today',s.absentToday,UserX,'danger'],['On leave today',s.onLeaveToday,CalendarDays,'info'],['Pending leave',s.pendingLeave,ClipboardList,'warn']].map(([label,n,Icon,iconTone])=><article className="card dashboard-mini" key={label}><h2><DayMetricIcon icon={Icon} tone={iconTone}/>{label}</h2><strong className="dashboard-number">{n}</strong></article>)}
  </div>
  <DashboardCharts gender={d.employeeGender} departments={d.employeeDepartments??[]} total={s.totalEmployees}/>
  <div className="dashboard-tables"><section className="stack"><div className="row between"><h2>Recent attendance</h2><WorkspaceLink to="/hr/attendance">All attendance</WorkspaceLink></div><Table caption="Recent attendance" columns={attendance} rows={d.recentAttendance} empty="No attendance records yet."/></section></div>
  </section>
  <aside id="dashboard-essential-issues" className="stack dashboard-pane dashboard-issues" aria-labelledby="dashboard-issues-title" hidden={!issuesOpen} tabIndex={0}>
  <h2 id="dashboard-issues-title">Essential issues</h2>
  <DashboardIssueSummary data={d} resource={issues}/>
  <div className="dashboard-tables"><section className="stack"><div className="row between"><h2>Pending leave requests</h2><WorkspaceLink to="/hr/leave">All requests</WorkspaceLink></div><Table caption="Pending leave requests" columns={leaves} rows={d.pendingLeave} empty="No pending leave requests."/></section></div>
  </aside>
 </div>;
}

function DashboardIssueSummary({data:d,resource}){
 // Keep the existing summary visible while the new endpoint loads or is unavailable.
 const s=d.stats;
 if(!Array.isArray(resource?.data?.issues))return <>
  {resource?.loading&&<p className="muted" role="status">Loading issue totals…</p>}
  {resource?.error&&<div className="row"><span className="form-error" role="alert">Additional issue totals unavailable.</span><Button size="sm" onClick={resource.reload}>Try again</Button></div>}
  <div className="dashboard-issue-summary">
   <section className="card dashboard-issue-group" aria-labelledby="dashboard-urgent-title">
    <h3 id="dashboard-urgent-title">Urgent</h3>
    {d.retirement?.retirementAge!=null?<dl><div><dt>Retirement age reached</dt><dd className="dashboard-number">{d.retirement.passed}</dd></div></dl>:<span className="muted">Retirement age not set</span>}
   </section>
   <section className="card dashboard-issue-group" aria-labelledby="dashboard-pending-title">
    <h3 id="dashboard-pending-title">Pending</h3>
    <dl><div><dt>Leave requests</dt><dd className="dashboard-number">{s.pendingLeave}</dd></div></dl>
   </section>
   <section className="card dashboard-issue-group" aria-labelledby="dashboard-upcoming-title">
    <h3 id="dashboard-upcoming-title">Upcoming</h3>
    {d.retirement?.retirementAge!=null?<dl><div><dt>Retirement within 3 months</dt><dd className="dashboard-number">{d.retirement.nearing}</dd></div></dl>:<span className="muted">Retirement age not set</span>}
   </section>
  </div>
 </>;
 const groups=[['urgent','Urgent'],['pending','Pending'],['upcoming','Upcoming']];
 const visible=resource.data.issues.filter(row=>dashboardIssueDefinition(row.key));
 return <div className="dashboard-issue-summary">{groups.map(([group,title])=>{
  const rows=visible.filter(row=>dashboardIssueDefinition(row.key).group===group);
  return <section key={group} className="card dashboard-issue-group" aria-labelledby={`dashboard-${group}-title`}>
   <h3 id={`dashboard-${group}-title`}>{title}</h3>
   {rows.length?<dl>{rows.map(row=>{
    const def=dashboardIssueDefinition(row.key);
    return <div key={row.key}><dt>{row.count==null?def.label:<WorkspaceLink className="dashboard-issue-link" aria-label={def.label+": "+row.count} to={issueHref(row.key)}>{def.label}</WorkspaceLink>}</dt><dd className={row.count==null?'muted':'dashboard-number'}>{row.count==null?'Not set':row.count}</dd></div>;
   })}</dl>:<span className="muted">No accessible issue categories</span>}
  </section>;
 })}</div>;
}

// Decorative icons are hidden by default; the shared screen-theme stylesheet displays them in both modes.
function DayMetricIcon({icon:Icon,tone='info'}){
 return <span hidden aria-hidden="true" className={`day-metric-icon day-metric-${tone}`}><Icon size={16} focusable="false"/></span>;
}

function DashboardCharts({gender,departments,total}){
 const segments=[['male','Male','var(--accent)'],['female','Female','var(--ok)'],['unspecified','Unspecified','var(--muted)']]
  .map(([key,label,color])=>({key,label,color,count:gender?.[key]?.count??0,percentage:gender?.[key]?.percentage??0}))
  .filter(s=>s.key!=='unspecified'||s.count>0);
 let offset=0;
 const max=Math.max(1,...departments.flatMap(d=>[d.male??0,d.female??0]));
 const chartWidth=Math.max(360,departments.length*80+40),barSpace=(chartWidth-40)/Math.max(1,departments.length);
 const departmentGenders=[['male','Male','var(--accent)'],['female','Female','var(--ok)']];
 return <div className="dashboard-charts">
  <section className="card dashboard-chart"><h2>Gender share</h2><div className="dashboard-donut-body">
   <svg className="dashboard-donut" viewBox="0 0 160 160" role="img" aria-label={`Gender share · ${total} employees`}>
    <circle cx="80" cy="80" r="58" fill="none" stroke="var(--border)" strokeWidth="18"/>
    {segments.map(s=>{const length=total?s.count/total*100:0;const start=offset;offset+=length;
     return length>0?<circle key={s.key} cx="80" cy="80" r="58" fill="none" stroke={s.color} strokeWidth="18" pathLength="100" strokeDasharray={`${length} ${100-length}`} strokeDashoffset={-start} transform="rotate(-90 80 80)"><title>{`${s.label}: ${s.count} (${s.percentage}%)`}</title></circle>:null;})}
    <text x="80" y="79" textAnchor="middle" className="dashboard-donut-total">{total}</text>
    <text x="80" y="100" textAnchor="middle" className="dashboard-donut-label">Employees</text>
   </svg>
   <dl className="dashboard-gender" aria-label="Employee gender share">{segments.map(s=><div key={s.key}><dt><i className="dashboard-chart-dot" style={{background:s.color}} aria-hidden="true"/>{s.label}</dt><dd><strong>{s.count}</strong> <span className="muted">({s.percentage}%)</span></dd></div>)}</dl>
  </div></section>
  <section className="card dashboard-chart"><div className="row between"><h2>Employees by department</h2><div className="dashboard-chart-legend">{departmentGenders.map(([key,label,color])=><span key={key}><i className="dashboard-chart-dot" style={{background:color}} aria-hidden="true"/>{label}</span>)}</div></div>
   {departments.length?<div className="dashboard-bars" tabIndex="0" role="region" aria-label="Department headcount by gender">
    <svg width={chartWidth} height="184" viewBox={`0 0 ${chartWidth} 184`} role="img" aria-label="Employees by department and gender">
     <title>Department gender mix</title>
     <path d={`M36 22V142H${chartWidth}`} fill="none" stroke="var(--border)"/>
     <path d={`M36 22H${chartWidth}`} fill="none" stroke="var(--border)" strokeDasharray="3 3"/>
     <text x="30" y="26" textAnchor="end" className="dashboard-axis-label">{max}</text><text x="30" y="145" textAnchor="end" className="dashboard-axis-label">0</text>
     {departments.map((d,i)=>{const x=40+barSpace*(i+.5);
      const description=`${d.name}: ${d.count} employees. ${departmentGenders.map(([key,label])=>`${label}: ${d[key]??0} (${d.count?Math.round((d[key]??0)/d.count*1000)/10:0}%)`).join(', ')}${d.unspecified?`, Unspecified: ${d.unspecified}`:''}`;
      return <g key={d.id??'unassigned'} tabIndex="0" role="img" aria-label={description}><title>{description}</title>
       {departmentGenders.map(([key,label,color],index)=>{const count=d[key]??0,h=count/max*120,center=x+(index-.5)*20;return <g key={key}>
        {h>0&&<rect x={center-7} y={142-h} width="14" height={h} fill={color}><title>{`${label}: ${count}`}</title></rect>}
        <text x={center} y={142-h-5} textAnchor="middle" className="dashboard-bar-total">{count}</text>
       </g>;})}
       <text x={x} y="161" textAnchor="middle" className="dashboard-axis-label">{d.name.length>11?`${d.name.slice(0,10)}…`:d.name}</text>
      </g>;
     })}
    </svg>
   </div>:<p className="muted">No employees</p>}
  </section>
 </div>;
}
function WorkspaceLink({to,...props}){const {pathname}=useLocation();return <RouterLink to={workspacePath(to,pathname)} {...props}/>;}
