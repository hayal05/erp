import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { createDialogStack, tabTarget } from './dialogFocus.js';

const FOCUSABLE = 'a[href],button,input:not([type="hidden"]),select,textarea,[contenteditable="true"],[tabindex]';
const dialogs = createDialogStack();
const available = node => !node.matches(':disabled') &&
  !node.closest('[hidden],[inert],[aria-hidden="true"]') &&
  node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';

// Accessible dialog: portal to <body>, focus moves in and returns to the opener on close, Tab is
// trapped, Esc and backdrop click close it, page scroll is locked. `dismissible={false}` is for
// dialogs that must be answered (e.g. the QR unlock re-authentication in Phase 2).
export default function Modal({ open, title, onClose, children, footer, wide = false, dismissible = true, confirmation = false }) {
  const ref = useRef(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);
  closeRef.current = onClose;
  dismissibleRef.current = dismissible;

  useEffect(() => {
    if (!open) return undefined;
    const dlg = ref.current;
    const opener = document.activeElement;
    dialogs.open(dlg);
    document.body.classList.add('modal-open');
    const initial = [...dlg.querySelectorAll('[autofocus],input:not([type="hidden"]),select,textarea')].find(available);
    (initial ?? dlg).focus();

    const onKey = (e) => {
      if (dialogs.top() !== dlg || e.defaultPrevented) return;
      if (e.key === 'Escape' && dismissibleRef.current) {
        e.preventDefault(); e.stopPropagation(); closeRef.current?.(); return;
      }
      if (e.key !== 'Tab') return;
      const items = [...dlg.querySelectorAll(FOCUSABLE)].filter(node => node.tabIndex >= 0 && available(node));
      const target = tabTarget(items, document.activeElement, dlg, e.shiftKey);
      if (target) { e.preventDefault(); target.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const wasTop = dialogs.close(dlg);
      const top = dialogs.top();
      if (!top) document.body.classList.remove('modal-open');
      if (wasTop) {
        if (opener?.isConnected && (!top || top.contains(opener))) opener.focus?.();
        else top?.focus();
      }
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => { if (dismissible && e.target === e.currentTarget) onClose?.(); }}>
      <div ref={ref} className={`modal${wide ? ' wide' : ''}${confirmation ? ' modal-confirmation' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          {dismissible && <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
