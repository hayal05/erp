import {PageRefreshProvider} from '../api/pageRefresh.jsx';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { HandCoins, GraduationCap, TrendingUp, ClipboardCheck, FileText, Hourglass, ChevronDown, Briefcase, ShieldCheck, Landmark, Megaphone, Building2, CalendarCheck, CalendarDays, LayoutDashboard, LogOut, Menu, QrCode, Settings, Users, Wallet } from 'lucide-react';
import AuditBottomBar from './AuditBottomBar.jsx';
import {auditScope} from '../api/auditScope.js';
import ApprovalNotice from './ApprovalNotice.jsx';
import DashboardIssueRoute from '../pages/DashboardIssueRoute.jsx';
import WorkspaceSwitcher from './WorkspaceSwitcher.jsx';
import {canOpenPath,workspacePath,workspaceArea,isAdmin,allowed} from '../api/workspaces.js';
import { useAuth } from '../api/auth.jsx';
import ThemeToggle from './ThemeToggle.jsx';
import { HR_NAV, QR_PATH, formatClock, initials, layoutMode } from './hrNav.js';

const ICONS = { 'staff-loans': HandCoins, letters: FileText, training: GraduationCap, appraisals: ClipboardCheck, reports: FileText, retirement: Hourglass, vacancies: Briefcase, approvals: ShieldCheck, access: ShieldCheck, settlements: Landmark, announcements: Megaphone, dashboard: LayoutDashboard, employees: Users, 'employees-progress': TrendingUp, departments: Building2, attendance: CalendarCheck, qr: QrCode, leave: CalendarDays, payroll: Wallet, settings: Settings };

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
  useEffect(() => { mainRef.current?.scrollTo(0, 0); }, [pathname]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sectionVisit, setSectionVisit] = useState(0);
  const visitSection = event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    setSectionVisit(n => n + 1); // Refresh even when the active sidebar section is clicked again.
    setMenuOpen(false);
    if(accountRef.current)accountRef.current.open=false;
  };
  const now = useClock();
  const audit = auditScope(pathname,user);
  const accountName = isAdmin(user) ? 'Master Admin' : user.fullName;

  useEffect(() => { setMenuOpen(false); if(accountRef.current)accountRef.current.open=false; }, [pathname]); // close the phone drawer after navigating
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  useEffect(() => {
    const outside = event => {
      if(accountRef.current && !accountRef.current.contains(event.target))accountRef.current.open=false;
    };
    const escape = event => {
      if(event.key==='Escape' && accountRef.current?.open){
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
  const mode = layoutMode(locked, pathname);
  if (mode === 'redirect') return <Navigate to={QR_PATH} replace />;
  if (mode === 'locked') return <div className="locked-shell"><Outlet /></div>;

  return (
    <PageRefreshProvider version={sectionVisit}><div className={`hr-shell${audit ? ' has-audit-footer' : ''}`}>
      <a className="skip-link" href="#main">Skip to content</a>

      <header className="topbar">
        <button type="button" className="icon-btn menu-btn" aria-label="Open menu" aria-expanded={menuOpen}
          aria-controls="hr-nav" onClick={() => setMenuOpen((o) => !o)}><Menu size={20} /></button>
        <span className="brand">Natra</span>
        <span className="spacer" />
        <time className="clock muted" dateTime={now.toISOString()}>{formatClock(now)}</time>
        <ThemeToggle />
        <WorkspaceSwitcher />
        <details className="management-account" ref={accountRef}>
          <summary className="user-chip" title={accountName} aria-label={`Account: ${accountName}`}>
            <span className="avatar" aria-hidden="true">{initials(accountName)}</span>
            <span className="user-text"><strong>{accountName}</strong><small className="muted">{workspaceArea(pathname)==='finance'?'Finance':isAdmin(user)?'Admin':user?.customGrants?.length?user.customGrants.map(g=>g.name).join(', '):'HR'}</small></span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="management-account-options">
            <button type="button" onClick={()=>{accountRef.current.open=false;logout();}}><LogOut size={18} aria-hidden="true" /> Log out</button>
          </div>
        </details>
      </header>

      <aside id="hr-nav" className={`sidebar${menuOpen ? ' open' : ''}`}>
        <nav aria-label="Main">
          {HR_NAV.filter(item => (item.key!=='dashboard'||allowed(user,'dashboard.read'))&&canOpenPath(user,workspacePath(item.to,pathname))).map((item) => {
            const Icon = ICONS[item.key];
            return (
              <NavLink key={item.key} to={workspacePath(item.to,pathname)} end={item.end} onClick={visitSection} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                <Icon size={18} aria-hidden="true" /><span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <main ref={mainRef} id="main" className="content" tabIndex={-1}><ApprovalNotice /><DashboardIssueRoute><Outlet /></DashboardIssueRoute></main>
      {audit && <AuditBottomBar key={pathname} scope={audit} />}
    </div></PageRefreshProvider>
  );
}
