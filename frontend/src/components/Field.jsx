import { useId } from 'react';
import { Search } from 'lucide-react';

// Labelled form control with hint + error wiring (aria-invalid / aria-describedby).
//   <Field label="Email" type="email" value={v} onChange={...} error={fields.email} />
//   <Field as="select" label="Department" options={[{ value: 1, label: 'Sales' }]} placeholder="Choose…" />
//   <Field as="textarea" label="Reason" />
export default function Field({ label, error, hint, as = 'input', options = [], groups = [], placeholder, className = '', hideLabel = false, id: providedId, 'aria-describedby': extraDescription, 'aria-invalid': invalid, ...rest }) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const describedBy = [extraDescription, hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(' ') || undefined;
  const common = { id, 'aria-invalid': error ? true : invalid, 'aria-describedby': describedBy, ...rest };

  const option = o => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>;
  let control;
  if (as === 'select') {
    control = (
      <select {...common}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map(option)}
        {groups.map(group => <optgroup key={group.label} label={group.label}>{group.options.map(option)}</optgroup>)}
      </select>
    );
  } else if (as === 'textarea') control = <textarea {...common} placeholder={placeholder} />;
  else if (rest.type === 'search') control = <span className="search-control"><input {...common} placeholder={placeholder} /><Search className="search-icon" size={18} aria-hidden="true" focusable="false" /></span>;
  else control = <input {...common} placeholder={placeholder} />;

  return (
    <div className={`field ${className}`.trim()}>
      <label htmlFor={id} className={hideLabel || rest.type === 'search' ? 'sr-only' : undefined}>{label}{rest.required && <span className="field-required" aria-hidden="true"> *</span>}</label>
      {control}
      {hint && <small id={`${id}-hint`} className="field-hint">{hint}</small>}
      {error && <small id={`${id}-err`} className="field-error">{error}</small>}
    </div>
  );
}
