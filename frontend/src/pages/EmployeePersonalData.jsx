import { personalDataGroups } from './employeePersonalData.js';

// Deliberately render only when the authorized profile endpoint includes these fields.
// No separate data source or client-side permission inference.
export default function EmployeePersonalData({ profile }) {
  if (!Object.hasOwn(profile, 'childrenNames')) return null;
  return <div className="employee-profile-grid employee-personal-data">
    {personalDataGroups(profile).map(([heading, facts]) => <section key={heading} className="card stack employee-profile-section">
      <h2>{heading}</h2>
      <dl className="profile-facts">{facts.map(([label, value]) => <div key={label}>
        <dt>{label}</dt><dd>{Array.isArray(value) ? <ul>{value.map((name, i) => <li key={i}>{name}</li>)}</ul> : value || 'Not provided'}</dd>
      </div>)}</dl>
    </section>)}
  </div>;
}
