// The shared compact, unboxed form grouping (no nested card/padded panel).
export default function FormSection({ title, children, grid = false, className = '' }) {
  return <fieldset className={['form-section', className].filter(Boolean).join(' ')}>
    <legend>{title}</legend>
    <div className={grid ? 'form-grid' : 'stack'}>{children}</div>
  </fieldset>;
}
