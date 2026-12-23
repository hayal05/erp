import { tabTarget } from './dialogFocus.js';

// These match the shell breakpoints in styles.css. The management drawer
// is viewport-based; the employee portal also considers input modality.
export const MANAGEMENT_DRAWER_QUERY = '(max-width: 900px)';
export const PORTAL_DESKTOP_QUERY = 'screen and (min-width: 769px) and (hover: hover) and (pointer: fine)';

// An open phone drawer is the only interactive shell region. Restore any
// pre-existing inert state rather than blindly unlocking another overlay.
export function suppressDrawerBackground(shell, drawer, scrim) {
  const siblings = [...shell.children].filter(node => node !== drawer && node !== scrim);
  const original = siblings.map(node => [node, node.inert]);
  for (const node of siblings) node.inert = true;
  return () => { for (const [node, inert] of original) node.inert = inert; };
}

// Install a modal navigation drawer independently of React state. The supplied
// close callback controls visibility; restoreFocus resolves the target after
// the route/breakpoint has updated.
export function activateNavigationDrawer({ shell, drawer, scrim, doc, onClose, restoreFocus }) {
  const unlock = suppressDrawerBackground(shell, drawer, scrim);
  drawer.scrollTop = 0;
  const focusable = () => [...drawer.querySelectorAll('button:not(:disabled),a[href]')]
    .filter(node => node.tabIndex >= 0 && node.getClientRects().length);
  const focusFirst = () => (focusable()[0] ?? drawer).focus({preventScroll:true});
  focusFirst();
  const keydown = e => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab') return;
    const target = tabTarget(focusable(), doc.activeElement, drawer, e.shiftKey);
    if (target) { e.preventDefault(); target.focus(); }
  };
  const focusin = e => { if (!drawer.contains(e.target)) focusFirst(); };
  doc.addEventListener('keydown', keydown);
  doc.addEventListener('focusin', focusin);
  return () => {
    doc.removeEventListener('keydown', keydown);
    doc.removeEventListener('focusin', focusin);
    unlock();
    if (shell.isConnected) restoreFocus()?.focus({preventScroll:true});
  };
}

// Reveal the active tab with the smallest horizontal movement. If a tab is
// wider than the strip, align its leading edge instead of oscillating.
export function nearestHorizontalOffset(viewLeft, viewRight, itemLeft, itemRight) {
  if (viewRight <= viewLeft || itemRight <= itemLeft) return 0;
  if (itemRight - itemLeft > viewRight - viewLeft) return itemLeft - viewLeft;
  if (itemLeft < viewLeft) return itemLeft - viewLeft;
  if (itemRight > viewRight) return itemRight - viewRight;
  return 0;
}

export function revealActivePortalTab(nav) {
  if (!nav || nav.scrollWidth <= nav.clientWidth) return;
  const current = nav.querySelector('[aria-current="page"]');
  if (!current) return;
  const strip = nav.getBoundingClientRect(), item = current.getBoundingClientRect();
  nav.scrollLeft += nearestHorizontalOffset(strip.left, strip.left + nav.clientWidth, item.left, item.right);
}

export function resetPortalScroll(main, viewport) {
  if (viewport.matchMedia(PORTAL_DESKTOP_QUERY).matches) main?.scrollTo(0, 0);
  else viewport.scrollTo(0, 0);
}
