import {UsersRound,PhoneCall,MapPin,IdCard} from 'lucide-react';
import {personalDataGroups} from './employeePersonalData.js';
import {ProfileFacts} from './EmployeeProfileSummary.jsx';

const icons={'Family information':UsersRound,'Emergency contact':PhoneCall,'Residential address':MapPin,'Government identification':IdCard};

// Deliberately render only when the authorized profile endpoint includes these fields.
// No separate data source or client-side permission inference.
export default function EmployeePersonalData({profile}){
 if(!Object.hasOwn(profile,'childrenNames'))return null;
 const groups=personalDataGroups(profile);
 // Independent columns avoid leaving an empty area below a shorter card.
 return <div className="employee-profile-grid employee-personal-data">
  {[groups.slice(0,2),groups.slice(2)].map((column,index)=><div className="employee-profile-column" key={index}>
   {column.map(([heading,facts])=>{
    const Icon=icons[heading];
    return <section key={heading} className="card stack employee-profile-section">
     <h2>{Icon&&<Icon size={16} aria-hidden="true"/>}{heading}</h2>
     <ProfileFacts items={facts}/>
    </section>;
   })}
  </div>)}
 </div>;
}
