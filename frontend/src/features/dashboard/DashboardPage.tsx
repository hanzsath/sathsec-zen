import { CalendarDays, CheckSquare, Droplets, MoonStar } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../auth/auth-context';
import { Card, CircularProgress, EmptyState, PageHeader, SectionHeader, StatCard } from '../../components/ui/ui';
import './dashboard.css';

const timezone = import.meta.env.VITE_APP_TIMEZONE || 'Asia/Colombo';
function localDateLabel() {
  try { return new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: timezone }).format(new Date()); }
  catch { return new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date()); }
}

export function DashboardPage() {
  const { account } = useAuth();
  const greeting = (account?.displayName ?? account?.username) ? `Welcome back, ${account?.displayName ?? account?.username}` : 'Welcome back';
  return <div className="dashboard-page">
    <PageHeader eyebrow={localDateLabel()} title={greeting} description="A little space to bring your day into focus." />
    <div className="dashboard-modules">
      <NavLink to="/tasks" className="dashboard-module-link"><StatCard label="Tasks" value="No task data yet" detail="Your task list will appear here" icon={<CheckSquare size={18} />} accent="tasks" /></NavLink>
      <NavLink to="/timetable" className="dashboard-module-link"><StatCard label="Timetable" value="No routine data yet" detail="Your weekly rhythm will appear here" icon={<CalendarDays size={18} />} accent="timetable" /></NavLink>
      <NavLink to="/water" className="dashboard-module-link"><StatCard label="Water" value="No water data yet" detail="Your daily overview will appear here" icon={<Droplets size={18} />} accent="water" /></NavLink>
      <NavLink to="/sleep" className="dashboard-module-link"><StatCard label="Sleep" value="No sleep data yet" detail="Your recent rest will appear here" icon={<MoonStar size={18} />} accent="sleep" /></NavLink>
    </div>
    <div className="dashboard-sections">
      <Card className="dashboard-list-card"><SectionHeader title="Today's tasks" /><EmptyState title="Your day is open" description="Tasks will show here once task management is available." icon={<CheckSquare size={19} />} /><NavLink className="dashboard-text-link" to="/tasks">Go to Tasks <span aria-hidden="true">→</span></NavLink></Card>
      <Card className="dashboard-list-card"><SectionHeader title="Today's routine" /><EmptyState title="Make room for your rhythm" description="Your scheduled activities will appear here when the timetable is ready." icon={<CalendarDays size={19} />} /><NavLink className="dashboard-text-link" to="/timetable">Go to Timetable <span aria-hidden="true">→</span></NavLink></Card>
      <Card className="dashboard-overview-card"><SectionHeader title="Water overview" /><div className="dashboard-overview"><CircularProgress value={null} label="Water progress not available yet" tone="water" /><p>Water tracking is not available yet.</p></div><NavLink className="dashboard-text-link" to="/water">Open Water Tracker <span aria-hidden="true">→</span></NavLink></Card>
      <Card className="dashboard-overview-card"><SectionHeader title="Sleep overview" /><div className="dashboard-overview"><div className="dashboard-sleep-placeholder" aria-hidden="true"><MoonStar size={25} /></div><p>Sleep information is not available yet.</p></div><NavLink className="dashboard-text-link" to="/sleep">Open Sleep Tracker <span aria-hidden="true">→</span></NavLink></Card>
    </div>
  </div>;
}
