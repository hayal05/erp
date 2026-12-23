// Only the topmost dialog owns keyboard handling and restores focus on close.
export function createDialogStack() {
  const dialogs = [];
  return {
    open(dialog) { dialogs.push(dialog); },
    top() { return dialogs.at(-1); },
    close(dialog) {
      const index = dialogs.lastIndexOf(dialog);
      if (index < 0) return false;
      const wasTop = index === dialogs.length - 1;
      dialogs.splice(index, 1);
      return wasTop;
    },
  };
}

// Return a focus target only when Tab needs to be constrained to the dialog.
export function tabTarget(items, active, dialog, backwards) {
  if (!items.length) return dialog;
  const first = items[0], last = items.at(-1);
  if (active === dialog || !dialog.contains(active)) return backwards ? last : first;
  if (backwards && active === first) return last;
  if (!backwards && active === last) return first;
  return null;
}
