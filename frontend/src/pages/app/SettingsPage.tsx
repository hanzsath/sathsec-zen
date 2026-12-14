import { Bell, CalendarDays, CircleUserRound, Droplets, MoonStar, Palette, SlidersHorizontal } from 'lucide-react';
import { Card, PageHeader } from '../../components/ui/ui';
import { PrivacySecuritySection } from '../../features/settings/PrivacySecuritySection';
import './module-pages.css';

const sections = [
  { title: 'General', description: 'Display name, timezone, date and time preferences.', icon: SlidersHorizontal },
  { title: 'Account', description: 'Single-owner profile preferences for this private workspace.', icon: CircleUserRound },
  { title: 'Appearance', description: 'Accent color, sidebar preference and reduced motion.', icon: Palette },
  { title: 'Water', description: 'Daily goal, quick-add amounts and reminders.', icon: Droplets },
  { title: 'Sleep', description: 'Daily goal and preferred rest schedule.', icon: MoonStar },
  { title: 'Timetable', description: 'Week start and default reminder interval.', icon: CalendarDays },
  { title: 'Notifications', description: 'Notification types, intervals and quiet hours.', icon: Bell },
];

export function SettingsPage() {
  return <div className="module-page module-page--settings"><PageHeader title="Settings" description="Shape your space to work the way you do." /><div className="settings-grid">{sections.map(({ title, description, icon: Icon }) => <Card id={title.toLowerCase()} className="settings-section" key={title}><div className="settings-section__icon"><Icon size={18} aria-hidden="true" /></div><div><h2>{title}</h2><p>{description}</p><span className="settings-section__status">Available in a later milestone</span></div></Card>)}</div><PrivacySecuritySection /></div>;
}
