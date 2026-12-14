import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Bell, BookOpen, CalendarDays, ChevronLeft, ChevronRight, Droplets, Dumbbell, LayoutDashboard, ListChecks, LogOut, Menu, Moon, Settings, X } from 'lucide-react';
import { useAuth } from '../auth/auth-context';
import { Dropdown, IconButton } from '../components/ui/ui';
import './app-shell.css';

const workspaceLinks = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/tasks', label: 'Tasks', icon: ListChecks },
  { to: '/timetable', label: 'Timetable', icon: CalendarDays },
  { to: '/water', label: 'Water Tracker', icon: Droplets },
  { to: '/sleep', label: 'Sleep Tracker', icon: Moon },
  { to: '/training', label: 'Training', icon: Dumbbell },
  { to: '/knowledge', label: 'Knowledge Base', icon: BookOpen },
];
const preferenceLinks = [{ to: '/settings', label: 'Settings', icon: Settings }];
const SIDEBAR_KEY = 'sathsec-zen-sidebar-collapsed';

export function AppShell() {
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(SIDEBAR_KEY) === 'true'; } catch { return false; } });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const { logout } = useAuth();
  const navigate = useNavigate();
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => { try { localStorage.setItem(SIDEBAR_KEY, String(collapsed)); } catch { /* Private browsing may disable storage. */ } }, [collapsed]);
  useEffect(() => {
    if (!mobileOpen) return;
    const firstLink = navRef.current?.querySelector<HTMLElement>('a');
    firstLink?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMobileOpen(false); return; }
      if (event.key !== 'Tab') return;
      const focusable = navRef.current?.closest('aside')?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled):not(.app-collapse-button)');
      if (!focusable?.length) return;
      if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable[focusable.length - 1]?.focus(); }
      else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) { event.preventDefault(); focusable[0]?.focus(); }
    };
    document.addEventListener('keydown', closeOnEscape);
    document.body.classList.add('app-drawer-open');
    return () => { document.removeEventListener('keydown', closeOnEscape); document.body.classList.remove('app-drawer-open'); mobileToggle.current?.focus(); };
  }, [mobileOpen]);

  async function signOut() {
    setSigningOut(true);
    try { await logout(); } finally { setSigningOut(false); setMobileOpen(false); navigate('/login', { replace: true }); }
  }

  function renderLinks(items: typeof workspaceLinks) {
    return items.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === '/dashboard'} onClick={() => setMobileOpen(false)} className={({ isActive }) => `app-nav__link${isActive ? ' is-active' : ''}`} aria-label={collapsed && !mobileOpen ? label : undefined} title={collapsed && !mobileOpen ? label : undefined}>
      <Icon size={19} strokeWidth={1.8} aria-hidden="true" /><span className="app-nav__label">{label}</span>
    </NavLink>);
  }

  return <div className={`app-shell${collapsed ? ' app-shell--collapsed' : ''}`}>
    <header className="app-header">
      <NavLink className="app-brand" to="/dashboard" aria-label="SatHSec-Zen dashboard"><span className="app-brand__mark" aria-hidden="true"><span /></span><span className="app-brand__name">SatHSec-Zen</span></NavLink>
      <div className="app-header__actions">
        <Dropdown label="Notifications" trigger={<Bell size={19} aria-hidden="true" />}>
          <div className="app-notifications"><h2>Notifications</h2><p>Your notification center will appear here in a later milestone.</p></div>
        </Dropdown>
        <IconButton className="app-mobile-toggle" label={mobileOpen ? 'Close navigation' : 'Open navigation'} onClick={() => setMobileOpen((open) => !open)} ref={mobileToggle}>{mobileOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}</IconButton>
      </div>
    </header>

    {mobileOpen && <button className="app-drawer-backdrop" type="button" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <aside className={`app-sidebar${mobileOpen ? ' app-sidebar--mobile-open' : ''}`} aria-label="Primary navigation">
      <div className="app-sidebar__top">
        <div className="app-sidebar__section-label">Workspace</div>
        <nav className="app-nav" ref={navRef} aria-label="Workspace">{renderLinks(workspaceLinks)}</nav>
        <div className="app-sidebar__section-label app-sidebar__section-label--preferences">Preferences</div>
        <nav className="app-nav" aria-label="Preferences">{renderLinks(preferenceLinks)}</nav>
      </div>
      <div className="app-sidebar__bottom">
        <button className="app-collapse-button" type="button" onClick={() => setCollapsed((value) => !value)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>{collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}<span className="app-nav__label">Collapse sidebar</span></button>
        <button className="app-nav__link app-signout" type="button" onClick={() => void signOut()} disabled={signingOut} aria-label={collapsed && !mobileOpen ? 'Sign out' : undefined} title={collapsed && !mobileOpen ? 'Sign out' : undefined}><LogOut size={19} aria-hidden="true" /><span className="app-nav__label">{signingOut ? 'Signing out…' : 'Sign out'}</span></button>
      </div>
    </aside>
    <main id="main-content" className="app-main" tabIndex={-1}><div className="app-main__inner"><Outlet /></div></main>
    <div className="app-live-region" aria-live="polite" aria-atomic="true" />
  </div>;
}
