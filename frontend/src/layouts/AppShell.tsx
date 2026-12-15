import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BookOpen, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleUserRound, Droplets, Dumbbell, LayoutDashboard, ListChecks, LogOut, Menu, MoonStar, Settings, Shield, X } from 'lucide-react';
import { useAuth } from '../auth/auth-context';
import { IconButton } from '../components/ui/ui';
import './app-shell.css';
import { RemindersProvider } from '../features/reminders/RemindersProvider';

const workspaceLinks = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/tasks', label: 'Tasks', icon: ListChecks },
  { to: '/timetable', label: 'Timetable', icon: CalendarDays },
  { to: '/water', label: 'Water Tracker', icon: Droplets },
  { to: '/sleep', label: 'Sleep Tracker', icon: MoonStar },
  { to: '/training', label: 'Training', icon: Dumbbell },
  { to: '/knowledge', label: 'Knowledge Base', icon: BookOpen },
];
const SIDEBAR_KEY = 'sathsec-zen-sidebar-collapsed';

export function AppShell() {
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(SIDEBAR_KEY) === 'true'; } catch { return false; } });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const { account, logout } = useAuth();
  const navigate = useNavigate();
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const profileRoot = useRef<HTMLDivElement>(null);
  const profileTrigger = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const username = account?.username || 'Account';
  const initials = username.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join('') || 'A';

  useEffect(() => { try { localStorage.setItem(SIDEBAR_KEY, String(collapsed)); } catch { /* Private browsing may disable storage. */ } }, [collapsed]);
  useEffect(() => {
    if (!mobileOpen) return;
    navRef.current?.querySelector<HTMLElement>('a')?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMobileOpen(false); return; }
      if (event.key !== 'Tab') return;
      const focusable = document.querySelectorAll<HTMLElement>('.app-sidebar--mobile-open a[href], .app-sidebar--mobile-open button:not(:disabled)');
      if (!focusable.length) return;
      if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable[focusable.length - 1]?.focus(); }
      else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) { event.preventDefault(); focusable[0]?.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    document.body.classList.add('app-drawer-open');
    return () => { document.removeEventListener('keydown', handleKey); document.body.classList.remove('app-drawer-open'); mobileToggle.current?.focus(); };
  }, [mobileOpen]);
  useEffect(() => {
    if (!profileOpen) return;
    const items = () => [...(profileRoot.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    items()[0]?.focus();
    const outside = (event: MouseEvent) => { if (!profileRoot.current?.contains(event.target as Node)) setProfileOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setProfileOpen(false); profileTrigger.current?.focus(); return; }
      const currentItems = items();
      const currentIndex = currentItems.indexOf(document.activeElement as HTMLElement);
      const next = event.key === 'ArrowDown' ? (currentIndex + 1 + currentItems.length) % currentItems.length
        : event.key === 'ArrowUp' ? (currentIndex - 1 + currentItems.length) % currentItems.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? currentItems.length - 1 : -1;
      if (next >= 0 && currentItems.length) { event.preventDefault(); currentItems[next]?.focus(); }
    };
    document.addEventListener('mousedown', outside); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
  }, [profileOpen]);

  async function signOut() {
    setSigningOut(true);
    try { await logout(); } finally { setSigningOut(false); setProfileOpen(false); setMobileOpen(false); navigate('/login', { replace: true }); }
  }

  function renderLinks() {
    return workspaceLinks.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === '/dashboard'} onClick={() => setMobileOpen(false)} className={({ isActive }) => `app-nav__link${isActive ? ' is-active' : ''}`} aria-label={collapsed && !mobileOpen ? label : undefined} title={collapsed && !mobileOpen ? label : undefined}>
      <Icon size={19} strokeWidth={1.8} aria-hidden="true" /><span className="app-nav__label">{label}</span>
    </NavLink>);
  }

  return <div className={`app-shell${collapsed ? ' app-shell--collapsed' : ''}`}>
    {mobileOpen && <button className="app-drawer-backdrop" type="button" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <aside className={`app-sidebar${mobileOpen ? ' app-sidebar--mobile-open' : ''}`} aria-label="Primary navigation">
      <div className="app-sidebar__brand-row">
        <NavLink className="app-brand" to="/dashboard" aria-label="SatHSec-Zen dashboard" onClick={() => setMobileOpen(false)}><span className="app-brand__mark" aria-hidden="true"><span /></span><span className="app-brand__name">SatHSec-Zen</span></NavLink>
        <IconButton className="app-collapse-button" label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed((value) => !value)}>{collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}</IconButton>
      </div>
      <nav className="app-nav" ref={navRef} aria-label="Workspace">{renderLinks()}</nav>
      <div className="app-sidebar__bottom">
        <div className="app-profile" ref={profileRoot}>
          {profileOpen && <div id="profile-menu" className="app-profile__menu" role="menu" aria-label="Profile menu">
            <div className="app-profile__identity"><span className="app-avatar" aria-hidden="true">{initials}</span><span><strong>{username}</strong><small>Personal workspace</small></span></div>
            <NavLink role="menuitem" to="/settings#account" onClick={() => { setProfileOpen(false); setMobileOpen(false); }}><CircleUserRound size={17} />Account settings</NavLink>
            <NavLink role="menuitem" to="/settings" onClick={() => { setProfileOpen(false); setMobileOpen(false); }}><Settings size={17} />Settings</NavLink>
            <NavLink role="menuitem" to="/settings#security" onClick={() => { setProfileOpen(false); setMobileOpen(false); }}><Shield size={17} />Privacy &amp; Security</NavLink>
            <NavLink role="menuitem" to="/settings#notifications" onClick={() => { setProfileOpen(false); setMobileOpen(false); }}><span className="app-menu-icon-dot" aria-hidden="true" />Notifications</NavLink>
            <button role="menuitem" type="button" onClick={() => void signOut()} disabled={signingOut}><LogOut size={17} />{signingOut ? 'Signing out…' : 'Sign out'}</button>
          </div>}
          <button ref={profileTrigger} type="button" className="app-profile__trigger" aria-haspopup="menu" aria-controls="profile-menu" aria-expanded={profileOpen} onClick={() => setProfileOpen((value) => !value)}>
            <span className="app-avatar" aria-hidden="true">{initials}</span><span className="app-profile__text"><strong>{username}</strong><small>Personal workspace</small></span><ChevronDown className="app-profile__chevron" size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
    <main id="main-content" className="app-main" tabIndex={-1}>
      <IconButton className="app-mobile-toggle" label={mobileOpen ? 'Close navigation' : 'Open navigation'} onClick={() => setMobileOpen((open) => !open)} ref={mobileToggle}>{mobileOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}</IconButton>
      <div className="app-main__inner"><RemindersProvider><Outlet /></RemindersProvider></div>
    </main>
    <div className="app-live-region" aria-live="polite" aria-atomic="true" />
  </div>;
}
