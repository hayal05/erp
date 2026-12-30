import {RequestUnreadProvider,RequestNavBadge} from '../api/requestUnread.jsx';
import {PageRefreshProvider} from '../api/pageRefresh.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Inbox, HandCoins, MapPin, GraduationCap, TrendingUp, ClipboardCheck, FileText, Hourglass, ChevronDown, Briefcase, ShieldCheck, Landmark, Megaphone, Building2, CalendarCheck, CalendarDays, LayoutDashboard, LogOut, Menu, QrCode, Settings, Users, Wallet } from 'lucide-react';
import AuditBottomBar from './AuditBottomBar.jsx';
import {auditScope} from '../api/auditScope.js';
import ApprovalNotice from './ApprovalNotice.jsx';
import DashboardIssueRoute from '../pages/DashboardIssueRoute.jsx';
import WorkspaceSwitcher from './WorkspaceSwitcher.jsx';
import {canOpenPath,workspacePath,workspaceArea,isAdmin,allowed} from '../api/workspaces.js';
import { useAuth } from '../api/auth.jsx';
import ThemeToggle from './ThemeToggle.jsx';
import { HR_NAV, QR_PATH, formatClock, initials, layoutMode } from './hrNav.js';
import { MANAGEMENT_DRAWER_QUERY, activateNavigationDrawer } from './responsiveNavigation.js';

const ICONS = { requests: Inbox, 'staff-loans': HandCoins, 'per-diem': MapPin, letters: FileText, training: GraduationCap, appraisals: ClipboardCheck, reports: FileText, retirement: Hourglass, vacancies: Briefcase, approvals: ShieldCheck, access: ShieldCheck, settlements: Landmark, announcements: Megaphone, dashboard: LayoutDashboard, employees: Users, 'employees-progress': TrendingUp, departments: Building2, attendance: CalendarCheck, qr: QrCode, leave: CalendarDays, payroll: Wallet, settings: Settings };

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000); // display only; no API calls
    return () => clearInterval(t);
  }, []);
  return now;
}

// Shell for every /hr page: top bar + sidebar + <Outlet/>. Mounted inside RequireRole('hr') in App.jsx, which
// sends employees to their portal. Role checks here are a convenience; the server enforces them (task 1.9).
export default function HrLayout() {
  const { user, locked, logout } = useAuth();
  const { pathname } = useLocation();
  const mainRef = useRef(null), accountRef = useRef(null);
  const shellRef = useRef(null), drawerRef = useRef(null), scrimRef = useRef(null), menuTrigger = useRef(null);
  const closeReason = useRef('trigger');
  const mode = layoutMode(locked, pathname);
  useEffect(() => { mainRef.current?.scrollTo(0, 0); }, [pathname]);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback((reason = 'trigger') => {
    closeReason.current = reason;
    setMenuOpen(false);
  }, []);
  const openMenu = () => {
    closeReason.current = 'trigger';
    if (accountRef.current) accountRef.current.open = false;
    setMenuOpen(true);
  };
  const [sectionVisit, setSectionVisit] = useState(0);
  const visitSection = event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    setSectionVisit(n => n + 1); // Refresh even when the active sidebar section is clicked again.
    if (menuOpen) closeMenu('main');
    if(accountRef.current)accountRef.current.open=false;
  };
  const now = useClock();
  const audit = auditScope(pathname,user);
  const accountName = isAdmin(user) ? 'Master Admin' : user.fullName;

  useEffect(() => { closeMenu('main'); if(accountRef.current)accountRef.current.open=false; }, [pathname, mode, closeMenu]);
  useEffect(() => {
    const query = window.matchMedia(MANAGEMENT_DRAWER_QUERY);
    const resize = () => { if (!query.matches) closeMenu('resize'); };
    if (query.addEventListener) {
      query.addEventListener('change', resize);
      return () => query.removeEventListener('change', resize);
    }
    query.addListener(resize);
    return () => query.removeListener(resize);
  }, [closeMenu]);

  useEffect(() => {
    if (!menuOpen || mode !== 'normal') return undefined;
    if (!window.matchMedia(MANAGEMENT_DRAWER_QUERY).matches) { closeMenu('resize'); return undefined; }
    const shell = shellRef.current, drawer = drawerRef.current;
    if (!shell || !drawer) return undefined;
    return activateNavigationDrawer({
      shell, drawer, scrim: scrimRef.current, doc: document, onClose: closeMenu,
      restoreFocus: () => {
        if (closeReason.current === 'main') return mainRef.current;
        if (closeReason.current === 'resize') {
          const link = drawer.querySelector('[aria-current="page"]') ?? drawer.querySelector('a[href]');
          link?.scrollIntoView({block:'nearest',inline:'nearest'});
          return link ?? mainRef.current;
        }
        return menuTrigger.current;
      },
    });
  }, [menuOpen, mode, closeMenu]);

  useEffect(() => {
    const outside = event => {
      if(accountRef.current && !accountRef.current.contains(event.target))accountRef.current.open=false;
    };
    const escape = event => {
      if(!event.defaultPrevented && event.key==='Escape' && accountRef.current?.open){
        accountRef.current.open=false;
        accountRef.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    document.addEventListener('keydown',escape);
    return()=>{
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('focusin',outside);
      document.removeEventListener('keydown',escape);
    };
  },[]);

  // Locked tablet (§6.1): no sidebar, no admin controls, QR page only. Survives refresh because the lock
  // comes from the server session (/auth/me), not from component state.
  if (mode === 'redirect') return <Navigate to={QR_PATH} replace />;
  if (mode === 'locked') return <div className="locked-shell"><Outlet /></div>;

  return (
    <RequestUnreadProvider key={user.id} pathname={pathname} visit={sectionVisit}><PageRefreshProvider version={sectionVisit}><div ref={shellRef} className={`hr-shell${audit ? ' has-audit-footer' : ''}`}>
      <a className="skip-link" href="#main">Skip to content</a>

      <header className="topbar">
        <button ref={menuTrigger} type="button" className="icon-btn menu-btn" aria-label="Open menu" aria-expanded={menuOpen}
          aria-controls="hr-nav" onClick={openMenu}><Menu size={20} /></button>
        <span className="brand">Natra</span>
        <span className="spacer" />
        <time className="clock muted" dateTime={now.toISOString()}>{formatClock(now)}</time>
        <ThemeToggle />
        <WorkspaceSwitcher />
        <details className="management-account" ref={accountRef}>
          <summary className="user-chip" title={accountName} aria-label={`Account: ${accountName}`}>
            <span className="avatar" aria-hidden="true">{initials(accountName)}</span>
            <span className="user-text">{isAdmin(user)?<strong>{accountName}</strong>:<span className="employee-name">{accountName}</span>}<small className="muted">{workspaceArea(pathname)==='finance'?'Finance':isAdmin(user)?'Admin':user?.customGrants?.length?user.customGrants.map(g=>g.name).join(', '):'HR'}</small></span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="management-account-options">
            <button type="button" onClick={()=>{accountRef.current.open=false;logout();}}><LogOut size={18} aria-hidden="true" /> Log out</button>
          </div>
        </details>
      </header>

      <aside ref={drawerRef} id="hr-nav" className={`sidebar${menuOpen ? ' open' : ''}`}
        role={menuOpen ? 'dialog' : undefined} aria-modal={menuOpen || undefined}
        aria-label={menuOpen ? 'Main navigation' : undefined} tabIndex={menuOpen ? -1 : undefined}>
        {menuOpen && <button type="button" className="btn sm drawer-close" onClick={() => closeMenu()}>Close menu</button>}
        <nav aria-label="Main">
          {HR_NAV.filter(item => (item.key!=='dashboard'||allowed(user,'dashboard.read'))&&canOpenPath(user,workspacePath(item.to,pathname))).map((item) => {
            const Icon = ICONS[item.key];
            return (
              <NavLink key={item.key} to={workspacePath(item.to,pathname)} end={item.end} onClick={visitSection} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                <Icon size={18} aria-hidden="true" /><span>{item.label}</span>{item.key==='requests'&&<RequestNavBadge/>}
              </NavLink>
            );
          })}
        </nav>
      </aside>
      {menuOpen && <div ref={scrimRef} className="scrim" onClick={() => closeMenu()} aria-hidden="true" />}

      <main ref={mainRef} id="main" className="content" tabIndex={-1}><ApprovalNotice /><DashboardIssueRoute><Outlet /></DashboardIssueRoute></main>
      {audit && <AuditBottomBar key={pathname} scope={audit} />}
    </div></PageRefreshProvider></RequestUnreadProvider>
  );
}
