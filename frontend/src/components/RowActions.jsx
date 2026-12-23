import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ellipsis, Loader2 } from 'lucide-react';
import Button from './Button.jsx';
import { actionPresentation, nextMenuIndex } from './tableLayout.js';

const enabledItems = menu => [...menu.querySelectorAll('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])')];

// Render outside the scrolling table, in the active dialog if one owns the
// trigger. Portaling avoids clipping and keeps modal menu focus in the dialog.
function ActionsPopup({ id, trigger, initialFocus, close, label, renderItems }) {
  const menu = useRef(null);
  const dialog = trigger.current?.closest('[role="dialog"]');
  useLayoutEffect(() => {
    const element = menu.current, rect = trigger.current?.getBoundingClientRect();
    if (!element || !rect || trigger.current.matches(':disabled')) { close(); return; }
    const width = element.offsetWidth, height = element.offsetHeight;
    const below = window.innerHeight - rect.bottom, above = rect.top;
    const top = below < height + 11 && above > below ? rect.top - height - 5 : rect.bottom + 5;
    element.style.left = `${Math.max(6, Math.min(rect.right - width, window.innerWidth - width - 6))}px`;
    element.style.top = `${Math.max(6, Math.min(top, window.innerHeight - height - 6))}px`;
    const items = enabledItems(element);
    if (!items.length) { close(true); return; }
    items[initialFocus === 'last' ? items.length - 1 : 0]?.focus({ preventScroll:true });
  }, [initialFocus, trigger, close]);
  useEffect(() => {
    const outside = event => { if (!menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) close(); };
    const onScroll = event => { if (!menu.current?.contains(event.target)) close(); };
    const resize = () => close();
    document.addEventListener('pointerdown',outside);
    document.addEventListener('scroll',onScroll,true);
    window.addEventListener('resize',resize);
    return () => {
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('scroll',onScroll,true);
      window.removeEventListener('resize',resize);
    };
  }, [close, trigger]);
  function onKeyDown(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === 'Tab') { close(true); }
    else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      const items = enabledItems(menu.current);
      items[nextMenuIndex(items.length,items.indexOf(document.activeElement),event.key)]?.focus();
    } else if (event.key === ' ' && document.activeElement?.tagName === 'A') {
      event.preventDefault(); document.activeElement.click();
    }
  }
  return createPortal(<div ref={menu} id={id} className="row-actions-menu" role="menu" aria-label={label}
    onKeyDown={onKeyDown} onClick={event=>event.stopPropagation()}
    onClickCapture={event=>{if(trigger.current?.matches(':disabled')){event.preventDefault();event.stopPropagation();close();}}}
    onBlur={event=>{if(event.relatedTarget&&!menu.current?.contains(event.relatedTarget)&&event.relatedTarget!==trigger.current)close();}}>
    {renderItems(()=>close(true))}
  </div>, dialog || document.body);
}

// Shared version of the existing employee ellipsis trigger. Render menu
// contents only when open, including custom employee profile/status links.
export function ActionMenu({ label, renderItems, disabled = false, busy = false, className = '' }) {
  const id = useId(), trigger = useRef(null);
  const [initialFocus,setInitialFocus] = useState(null);
  const close = useCallback((restore=false) => {
    setInitialFocus(null);
    if (restore) trigger.current?.focus({preventScroll:true});
  }, []);
  const open = Boolean(initialFocus) && !disabled && !busy;
  useEffect(()=>{if(disabled||busy)setInitialFocus(null);},[disabled,busy]);
  return <>
    <button ref={trigger} type="button" className={['icon-btn','row-actions-trigger',className].filter(Boolean).join(' ')}
      aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open?id:undefined}
      disabled={disabled||busy} aria-busy={busy||undefined}
      onClick={event=>{event.stopPropagation();open?close(true):setInitialFocus('first');}}
      onKeyDown={event=>{if(!open&&['ArrowDown','ArrowUp'].includes(event.key)){
        event.preventDefault();event.stopPropagation();setInitialFocus(event.key==='ArrowUp'?'last':'first');
      }}}>
      {busy?<Loader2 size={16} className="spin" aria-hidden="true"/>:<Ellipsis size={18} aria-hidden="true"/>}
    </button>
    {open&&<ActionsPopup id={id} trigger={trigger} initialFocus={initialFocus} close={close} label={label} renderItems={renderItems}/>}
  </>;
}

export function RowActionItems({ actions, onClose }) {
  return actions.filter(Boolean).map(action=><button key={action.label} type="button" role="menuitem" tabIndex={-1}
    className={action.danger?'row-action-danger':undefined} aria-label={action.ariaLabel}
    disabled={action.disabled||action.busy} onClick={()=>{onClose();action.onClick();}}>{action.label}</button>);
}

// Keep frequent or sole actions visible; collapse secondary actions using the
// same three-dot control as the employee directory. Neither permission nor
// mutation policy is inferred from labels or colors.
export default function RowActions({ label, actions = [], primary = null }) {
  const { primary:visible, menu } = actionPresentation(actions,primary);
  if (!visible && !menu.length) return null;
  return <span className="row-actions">
    {visible&&<Button size="sm" variant={visible.variant??(visible.danger?'danger':'default')}
      disabled={visible.disabled} busy={visible.busy} aria-label={visible.ariaLabel}
      onClick={event=>{event.stopPropagation();visible.onClick();}}>{visible.label}</Button>}
    {menu.length>0&&<ActionMenu label={label} disabled={menu.every(action=>action.disabled||action.busy)}
      busy={menu.some(action=>action.busy)} renderItems={close=><RowActionItems actions={menu} onClose={close}/>}/>}
  </span>;
}
