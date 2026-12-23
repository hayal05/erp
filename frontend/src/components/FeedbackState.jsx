import Button from './Button.jsx';

// Data-state feedback, not form validation. Keep the caller's message and
// retry handler; never suggest an action that is unavailable at the call site.
export function ErrorState({ children, onRetry, table = false, className = '' }) {
  return <div className={['feedback-state','feedback-error',!table && 'form-error',table && 'feedback-table',className].filter(Boolean).join(' ')}>
    <span className="feedback-message" role="alert">{children}</span>
    {typeof onRetry === 'function' && <Button size="sm" onClick={onRetry}>Try again</Button>}
  </div>;
}

export function EmptyState({ children, table = false, title, description, className = '' }) {
  return <div className={['feedback-state','feedback-empty',table && 'feedback-table',title && 'feedback-panel',className].filter(Boolean).join(' ')} role="status">
    {title ? <><h2>{title}</h2>{description && <p>{description}</p>}</> : <span className="feedback-message">{children}</span>}
  </div>;
}
