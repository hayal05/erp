import {Badge} from '../components/Table.jsx';
import {ProfilePortrait} from './EmployeeProfilePhoto.jsx';
import {employeeStatusLabel,employeeStatusTone} from './employeeStatus.js';

// Table-style definition list: each cell contains a label and its full value.
// The last unpaired cell spans both columns, keeping long notes readable.
export function ProfileFacts({items,emptyLabel='Not provided'}){
 return <dl className="profile-facts profile-facts-compact">
  {items.map(([label,value])=><div key={label}>
   <dt>{label}</dt>
   <dd>{Array.isArray(value)&&value.length
    ?<ul className="profile-facts-list">{value.map((name,i)=><li key={i}>{name}</li>)}</ul>
    :value==null||value===''||Array.isArray(value)?emptyLabel:value}</dd>
  </div>)}
 </dl>;
}

export function ProfileIdentity({profile,position,department,photoPath,allowPhotoEdit=false,onPhotoSaved}){
 return <header className="card employee-profile-hero">
  <ProfilePortrait key={photoPath||profile.employeeCode} profile={profile} path={photoPath} allowEdit={allowPhotoEdit} onSaved={onPhotoSaved}/>
  <div className="employee-profile-identity">
   <div className="row employee-profile-name">
    <h2><span className="employee-name">{profile.fullName}</span></h2><Badge tone={employeeStatusTone(profile)}>{employeeStatusLabel(profile)}</Badge>
   </div>
   <div className="row employee-profile-meta">
    <span className="employee-profile-role">{position}</span>
    <span className="muted">{department}</span>
    <small className="muted">Employee ID · {profile.employeeCode}</small>
   </div>
  </div>
 </header>;
}
