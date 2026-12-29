import Skeleton from '../components/Skeleton.jsx';
import { EmptyState } from '../components/FeedbackState.jsx';
import { PageHeading } from '../components/PageLayout.jsx';
import {ContactRound,Briefcase,FileText,History} from 'lucide-react';
import {ProfileFacts,ProfileIdentity} from './EmployeeProfileSummary.jsx';
import EmployeePersonalData from './EmployeePersonalData.jsx';
import EmployeeAttachments from './EmployeeAttachments.jsx';
import {useState} from 'react';
import {Link,useLocation,useParams} from 'react-router-dom';
import {workspacePath} from '../api/workspaces.js';
import {useResource,ResourceState} from './payrollResource.jsx';
import {Pager} from '../components/Table.jsx';
import {formatWorkDate} from './attendanceForm.js';
import {tenure,probationLabel} from './portal/profileView.js';
const SIZE=10;
const types={full_time:'Full time',part_time:'Part time',contract:'Contract',intern:'Intern'};
export default function EmployeeProfile(){
 const {id}=useParams(),{pathname}=useLocation();
 const [paging,setPaging]=useState({id,page:1});
 const page=paging.id===id?paging.page:1,setPage=page=>setPaging({id,page});
 const r=useResource(`/employees/${id}/profile`,{page,pageSize:SIZE});
 return <section className="stack admin-employee-profile">
    <PageHeading title="Employee profile" actions={<Link className="btn sm" to={workspacePath('/hr/employees',pathname)}>Back to employees</Link>}/>
  {r.error?<ResourceState error={r.error} onRetry={r.reload}/>:!r.data||r.data.id!==Number(id)?<ResourceState variant="profile" loading={r.loading}/>:<EmployeeProfileDetails key={id} profile={r.data} page={page} onPage={setPage} loading={r.loading} onPhotoSaved={r.reload}/>}
 </section>;
}
export function EmployeeProfileDetails({profile:p,page=1,onPage,loading=false,readOnly=false,onPhotoSaved}){
 const history=p.positionHistory;
 return <>
  <ProfileIdentity profile={p} position={p.positionName||p.jobTitle||'—'} department={p.departmentName||'—'} photoPath={`/employees/${p.id}/photo`} allowPhotoEdit={!readOnly&&p.canManagePhoto===true&&!!onPhotoSaved} onPhotoSaved={onPhotoSaved}/>
  <div className="employee-profile-grid">
   <section className="card stack employee-profile-section"><h2><ContactRound size={16} aria-hidden="true"/>Personal details &amp; contact</h2><ProfileFacts emptyLabel="—" items={[
    ['Gender',p.gender==='male'?'Male':p.gender==='female'?'Female':null],['Date of birth',p.dateOfBirth?formatWorkDate(p.dateOfBirth):null],['Field of study',p.fieldOfStudy],['Username',p.username],['Email',p.email],['Phone',p.phone]]}/></section>
   <section className="card stack employee-profile-section"><h2><Briefcase size={16} aria-hidden="true"/>Employment</h2><ProfileFacts emptyLabel="—" items={[
    ['Department',p.departmentName],['Position',p.positionName||p.jobTitle||null],...(p.jobGradeName?[['Job grade',p.jobGradeName]]:[]),['Employment type',types[p.employmentType]||p.employmentType],['Joined',formatWorkDate(p.startDate)],['Time employed',tenure(p.startDate,p.today)],['Shift',p.shiftName],...(p.employmentType==='intern'?[['Probation period',probationLabel(p.probationDays)]]:[])]}/></section>
  </div>
  <EmployeePersonalData profile={p}/>
  <div className="employee-profile-grid employee-profile-records">
   <section className="card stack employee-profile-section"><h2><FileText size={16} aria-hidden="true"/>Experience</h2><p className="profile-summary">{p.experienceSummary||'No experience added.'}</p></section>
   <section className="card stack employee-profile-section" aria-busy={loading||undefined}><h2><History size={16} aria-hidden="true"/>Position history</h2>
    {loading&&!history.items.length?<Skeleton variant="cards" label="Loading position history…"/>:!history.items.length?<EmptyState>No position history recorded.</EmptyState>:<>
     <ol className="employee-profile-timeline">{history.items.map(item=><li key={item.id}>
      <div className="row between"><strong>{item.position||'—'}</strong><time className="muted" dateTime={item.recordedOn}>{formatWorkDate(item.recordedOn)}</time></div>
      <span className="muted">{item.department||'—'}</span><small className="muted">{item.baseline?'Starting record':'Assignment update'}</small>
     </li>)}</ol><small className="muted">Recorded dates reflect tracking, not appointment dates.</small>
    </>}
    {(history.total>SIZE||page>1)&&<Pager page={page} pageSize={SIZE} total={history.total} onPage={onPage} loading={loading}/>}
   </section>
  </div>
  <div className="employee-profile-grid employee-profile-records employee-profile-attachments"><EmployeeAttachments key={`${p.id}-incoming`} employeeId={p.id} allowManage={!readOnly&&p.canManage!==false} direction="incoming"/><EmployeeAttachments key={`${p.id}-outgoing`} employeeId={p.id} allowManage={!readOnly&&p.canManage!==false} direction="outgoing"/></div>
 </>;
}
