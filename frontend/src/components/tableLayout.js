// Keep data alignment and structural column classes independent.
export function tableCellClass(column) {
  return [column.className, column.align === 'num' ? 'num' : column.align === 'action' ? 'table-action-cell' : '']
    .filter(Boolean).join(' ') || undefined;
}

// Action visibility is decided by each domain's existing permission checks.
// A single ordinary action stays visible; multiple secondary actions use a menu.
export function actionPresentation(actions = [], primary = null) {
  const items = actions.filter(Boolean);
  if (primary) return { primary, menu: items };
  return items.length === 1 ? { primary: items[0], menu: [] } : { primary: null, menu: items };
}

export function nextMenuIndex(count, current, key) {
  if (!count) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return current < 0 ? 0 : (current + 1) % count;
  if (key === 'ArrowUp') return current < 0 ? count - 1 : (current - 1 + count) % count;
  return -1;
}
