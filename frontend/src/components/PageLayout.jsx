import { useRef } from 'react';
import { nextSectionValue } from './pageLayout.js';

// A compact title row, with optional existing metadata/navigation at the right.
export function PageHeading({ title, titleId, meta, actions, className = '' }) {
  return <header className={['page-heading', className].filter(Boolean).join(' ')}>
    <div className="page-heading-title"><h1 id={titleId}>{title}</h1>{meta}</div>
    {actions && <div className="page-heading-actions">{actions}</div>}
  </header>;
}

// Search, filters, and the primary action share a wrapping row. Keep DOM order
// (search, filters, actions), so tab order follows the visible reading order.
export function PageToolbar({ label, children, className = '', ...rest }) {
  return <div className={['page-toolbar', className].filter(Boolean).join(' ')}
    role="group" aria-label={label} {...rest}>{children}</div>;
}

// One visual style. Use a tablist when the caller owns named tabpanels;
// otherwise retain the accessible button group semantics of view switchers.
export function SectionTabs({ label, items, value, onChange, idPrefix }) {
  const refs = useRef(new Map());
  const options = items.filter(Boolean);
  const isTablist = !!idPrefix;
  function move(event, current) {
    const next = nextSectionValue(options.map(([key]) => key), current, event.key);
    if (next === null) return;
    event.preventDefault();
    onChange(next);
    refs.current.get(next)?.focus();
  }
  return <div className="section-tabs" role={isTablist ? 'tablist' : 'group'} aria-label={label}>
    {options.map(([key, text]) => <button key={key} type="button"
      ref={element => { if (element) refs.current.set(key, element); else refs.current.delete(key); }}
      {...(isTablist
        ? { role:'tab', id:`${idPrefix}-tab-${key}`, 'aria-controls':`${idPrefix}-panel-${key}`,
          'aria-selected':value===key, tabIndex:value===key?0:-1 }
        : { 'aria-pressed':value===key })}
      onClick={() => onChange(key)} onKeyDown={event => move(event, key)}>{text}</button>)}
  </div>;
}
