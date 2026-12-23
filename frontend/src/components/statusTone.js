// Presentation only: badges use one of the five semantic styles in both themes.
// Do not infer workflow permissions or transitions from presentation tones.
export const BADGE_TONES = Object.freeze(['ok', 'warn', 'danger', 'info', 'neutral']);

export function normalizeBadgeTone(tone) {
  // Accept legacy aliases, but never emit an undefined style or an arbitrary class.
  if (tone === 'success') return 'ok';
  if (tone === 'warning') return 'warn';
  return BADGE_TONES.includes(tone) ? tone : 'neutral';
}

export const letterStatusTone = status => status === 'issued' ? 'ok'
  : status === 'pending' ? 'warn' : 'neutral';

export const loanStatusTone = status => ['active', 'repaid'].includes(status) ? 'ok'
  : ['pending', 'paused'].includes(status) ? 'warn'
    : ['rejected', 'cancelled'].includes(status) ? 'danger'
      // Approval precedes disbursement; it is not yet an active loan.
      : status === 'approved' ? 'info' : 'neutral';

export const payrollStatusTone = status => ['approved', 'paid'].includes(status) ? 'ok' : 'neutral';

export const vacancyApplicationTone = status => status === 'selected' ? 'ok'
  : status === 'rejected' ? 'danger'
    : status === 'applied' ? 'warn'
      : status === 'shortlisted' ? 'info' : 'neutral';
