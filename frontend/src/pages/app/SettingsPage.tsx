import { useEffect, useState } from 'react';
import { ArrowRight, Bell, CalendarDays, Clock3, Droplets, MoonStar, ShieldCheck, SlidersHorizontal, UserRound } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../auth/auth-context';
import { PageHeader } from '../../components/ui/ui';
import { PrivacySecuritySection } from '../../features/settings/PrivacySecuritySection';
import { RemindersSettings } from '../../features/reminders/RemindersSettings';
import './module-pages.css';
import './settings.css';

const moduleSettings = [
  { to: '/water#water-goal-settings', title: 'Water', detail: 'Daily intake target', icon: Droplets },
  { to: '/sleep#sleep-goal-settings', title: 'Sleep', detail: 'Daily sleep target', icon: MoonStar },
  { to: '/timetable#timetable-activities-heading', title: 'Timetable', detail: 'Scheduled activities', icon: CalendarDays },
];
const sections = [
  { id: 'account', label: 'Account', icon: UserRound },
  { id: 'module-preferences', label: 'Module preferences', icon: SlidersHorizontal },
  { id: 'notifications', label: 'Reminders', icon: Bell },
  { id: 'security', label: 'Privacy & Security', icon: ShieldCheck },
] as const;
type SectionId = typeof sections[number]['id'];
function sectionFromHash(): SectionId {
  const hash = window.location.hash.slice(1);
  if (hash === 'security' || hash === 'sessions' || hash === 'login-history') return 'security';
  if (hash === 'notifications') return 'notifications';
  if (hash === 'module-preferences') return 'module-preferences';
  return 'account';
}

export function SettingsPage() {
  const { account } = useAuth();
  const [selected, setSelected] = useState<SectionId>(sectionFromHash);
  useEffect(() => { const update = () => setSelected(sectionFromHash()); window.addEventListener('hashchange', update); return () => window.removeEventListener('hashchange', update); }, []);
  function choose(id: SectionId) { setSelected(id); window.history.replaceState(null, '', `/settings#${id}`); }
  return <div className="module-page module-page--settings" id="settings">
    <PageHeader title="Settings" description="Preferences for your personal workspace." />
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">{sections.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={selected === id ? 'is-selected' : ''} aria-current={selected === id ? 'page' : undefined} onClick={() => choose(id)}><Icon size={16} aria-hidden="true" />{label}</button>)}</nav>
      <div className="settings-content">
        {selected === 'account' && <section className="settings-group" id="account-section" aria-labelledby="settings-account-title"><header><h2 id="settings-account-title">Account</h2><p>Your signed-in account and password.</p></header><div className="settings-account"><span className="settings-avatar" aria-hidden="true">{(account?.username?.trim().charAt(0) || '?').toUpperCase()}</span><span><strong>{account?.username ?? 'Account'}</strong><small>Personal workspace</small></span></div><PrivacySecuritySection mode="password" /></section>}
        {selected === 'module-preferences' && <section className="settings-group" id="module-preferences" aria-labelledby="settings-modules-title"><header><h2 id="settings-modules-title">Module preferences</h2><p>Open a module to update its existing settings.</p></header><nav className="settings-links" aria-label="Module preferences">{moduleSettings.map(({ to, title, detail, icon: Icon }) => <NavLink className="settings-link" key={to} to={to}><Icon size={18} aria-hidden="true" /><span><strong>{title}</strong><small>{detail}</small></span><ArrowRight size={16} aria-hidden="true" /></NavLink>)}</nav><div className="settings-timezone"><Clock3 size={16} aria-hidden="true" /><span><strong>Timezone</strong><small>Asia/Colombo</small></span><span className="settings-readonly">Read only</span></div></section>}
        {selected === 'notifications' && <RemindersSettings />}
        {selected === 'security' && <PrivacySecuritySection mode="security" />}
      </div>
    </div>
  </div>;
}
