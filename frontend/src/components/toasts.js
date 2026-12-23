// State for the toast stack, kept pure so it can be tested. Newest last; oldest dropped past the cap.
export const MAX_TOASTS = 4;
export const DURATION = { info: 4000, success: 4000, error: 7000 }; // errors stay longer

export function toastsReducer(list, action) {
  if (action.type === 'add') return [...list, action.toast].slice(-MAX_TOASTS);
  if (action.type === 'remove') return list.filter((t) => t.id !== action.id);
  return list;
}

// Readable feedback keeps its remaining lifetime while hovered or focused.
// The clock and scheduling functions are injectable for deterministic tests.
export function createToastTimers(onExpire, {
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  const entries = new Map();

  function remove(id) {
    const entry = entries.get(id);
    if (!entry) return;
    if (entry.timer != null) cancel(entry.timer);
    entries.delete(id);
  }

  function arm(id, entry) {
    entry.deadline = now() + entry.remaining;
    const token = entry.token = Symbol();
    entry.timer = schedule(() => {
      // Ignore any callback from a timer cancelled/replaced before it ran.
      if (entries.get(id) !== entry || entry.token !== token || entry.reasons.size) return;
      remove(id);
      onExpire(id);
    }, entry.remaining);
  }

  return {
    start(id, duration) {
      remove(id);
      const entry = { remaining: duration, deadline: 0, timer: null, reasons: new Set() };
      entries.set(id, entry);
      // Follow the visible reducer's cap; evicted notifications own no timer.
      while (entries.size > MAX_TOASTS) remove(entries.keys().next().value);
      arm(id, entry);
    },
    pause(id, reason) {
      const entry = entries.get(id);
      if (!entry || entry.reasons.has(reason)) return;
      if (!entry.reasons.size) {
        entry.remaining = Math.max(0, entry.deadline - now());
        cancel(entry.timer);
        entry.timer = null;
        entry.token = null;
      }
      entry.reasons.add(reason);
    },
    resume(id, reason) {
      const entry = entries.get(id);
      if (!entry || !entry.reasons.delete(reason)) return;
      if (!entry.reasons.size) arm(id, entry);
    },
    remove,
    clear() { for (const id of entries.keys()) remove(id); },
  };
}
