import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { X } from 'lucide-react';
import { toastsReducer, DURATION, createToastTimers } from './toasts.js';

const ToastContext = createContext(null);
let nextId = 1;
const kindLabel = { info: 'Information', success: 'Success', error: 'Error' };

// Stable live regions announce additions once without reading the dismiss
// control or turning an error into competing polite/assertive announcements.
export function ToastList({ list, onRemove, onPause, onResume }) {
  return <>
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="false" aria-relevant="additions text">
      {list.filter(t=>t.type!=='error').map(t=><span key={t.id}>{kindLabel[t.type]??kindLabel.info}: {t.message}</span>)}
    </div>
    <div className="sr-only" role="alert" aria-atomic="false" aria-relevant="additions text">
      {list.filter(t=>t.type==='error').map(t=><span key={t.id}>Error: {t.message}</span>)}
    </div>
    <div className="toasts">
      {list.map(t=>(
        <div key={t.id} className={`toast ${t.type}`}
          onMouseEnter={()=>onPause(t.id,'hover')} onMouseLeave={()=>onResume(t.id,'hover')}
          onFocusCapture={()=>onPause(t.id,'focus')}
          onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget))onResume(t.id,'focus');}}>
          <div className="toast-copy"><span className="toast-kind">{kindLabel[t.type]??kindLabel.info}</span><span>{t.message}</span></div>
          <button type="button" className="icon-btn" onClick={()=>onRemove(t.id)} aria-label="Dismiss"><X size={16} /></button>
        </div>
      ))}
    </div>
  </>;
}

// <ToastProvider> once near the root, then: const toast = useToast(); toast.success('Saved'); toast.error(err.message)
export function ToastProvider({ children }) {
  const [list, dispatch] = useReducer(toastsReducer, []);
  const timers = useRef(null);
  if (!timers.current) timers.current = createToastTimers(id=>dispatch({type:'remove',id}));

  const remove = useCallback((id) => {
    timers.current.remove(id);
    dispatch({ type: 'remove', id });
  }, []);

  const show = useCallback((message, type = 'info') => {
    const id = nextId++;
    dispatch({ type: 'add', toast: { id, type, message: String(message) } });
    timers.current.start(id, DURATION[type] ?? DURATION.info);
    return id;
  }, []);

  useEffect(() => () => timers.current.clear(), []);

  const api = useMemo(() => ({
    show, remove,
    info: (m) => show(m, 'info'), success: (m) => show(m, 'success'), error: (m) => show(m, 'error'),
  }), [show, remove]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastList list={list} onRemove={remove}
        onPause={(id,reason)=>timers.current.pause(id,reason)}
        onResume={(id,reason)=>timers.current.resume(id,reason)}/>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
