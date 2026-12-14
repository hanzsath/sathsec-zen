import { useQuery } from '@tanstack/react-query';
import { Bell, BookOpen, CalendarDays, CheckSquare, Droplets, Dumbbell, MoonStar, RefreshCw, CircleAlert } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { apiRequest } from '../../services/api';
import { Badge, Button, Card, CircularProgress, Dropdown, LoadingSpinner, PageHeader, SectionHeader, StatCard } from '../../components/ui/ui';
import './dashboard.css';

type DashboardSummary = {
  date: string; timezone: string;
  tasks: { counts: { dueToday: number; completedToday: number; pendingToday: number; overdue: number }; today: Array<{ id: string; title: string; status: string; scheduledDate: string | null; deadline: string | null; priority: string }>; actionable: Array<{ id: string; title: string; status: string; scheduledDate: string | null; deadline: string | null; priority: string; scheduledToday: boolean; olderOverdue: boolean }> };
  timetable: Array<{ id: string | null; title: string; startTime: string; endTime: string; status: string; recorded: boolean; elapsedUnrecorded: boolean; state: string }>;
  timetableLimited?: boolean;
  water: { today: { totalMl: number; goalMl: number | null }; history: Array<{ date: string; totalMl: number; goalMl: number | null }>; unresolvedLegacyEntries: number; progressPercent: number | null };
  training: { week: { from: string; to: string }; total: number; completed: number; partial: number; calisthenics: number; yoga: number; latest: { id: string; title: string; type: string; status: string; localDate: string } | null };
  knowledge: { activeArticles: number; favorites: number; recent: Array<{ id: string; title: string; updatedAt: string; category: { id: string; name: string } | null }> };
  sleep: { lastMain: { durationMinutes: number; estimated: boolean } | null; todayHasRecords: boolean; todayTotalMinutes: number; goalMinutes: number; progressPercent: number | null };
};

const timezone = 'Asia/Colombo';
const dateLabel = (date: string) => new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: timezone }).format(new Date(`${date}T12:00:00+05:30`));
const shortDate = (date: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: timezone }).format(new Date(`${date}T12:00:00+05:30`));
const instantShortDate = (instant: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: timezone }).format(new Date(instant));

function Empty({ children }: { children: string }) { return <p className="dashboard-empty">{children}</p>; }

export function DashboardPage() {
  const query = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => apiRequest<DashboardSummary>('/dashboard/summary'), staleTime: 30_000 });
  const data = query.data;
  const greeting = new Intl.DateTimeFormat(undefined, { hour: 'numeric', hourCycle: 'h23', timeZone: timezone }).format(new Date());
  const welcome = Number(greeting) < 12 ? 'Good morning' : Number(greeting) < 18 ? 'Good afternoon' : 'Good evening';

  if (query.isPending) return <div className="dashboard-page"><LoadingSpinner label="Loading your dashboard…" /></div>;
  if (query.isError || !data) return <div className="dashboard-page"><Card className="dashboard-error"><CircleAlert size={20} /><div><h1>Dashboard could not load</h1><p>Your information was not available. It has not been treated as empty data.</p><Button onClick={() => void query.refetch()}><RefreshCw size={16} />Try again</Button></div></Card></div>;

  const day = data.water.today;
  return <div className="dashboard-page">
    <div className="dashboard-intro"><PageHeader eyebrow={dateLabel(data.date)} title={welcome} description="A clear view of what is happening in your workspace today." /><Dropdown label="Notifications" trigger={<Bell size={19} aria-hidden="true" />}><div className="dashboard-notifications"><h2>Notifications</h2><p>Notification preferences are available in Settings.</p><NavLink to="/settings#notifications">Open notification settings</NavLink></div></Dropdown></div>

    <section className="dashboard-summary" aria-label="Workspace summary">
      <NavLink to="/tasks" className="dashboard-module-link"><StatCard label="Tasks today" value={String(data.tasks.counts.dueToday)} detail={`${data.tasks.counts.pendingToday} pending · ${data.tasks.counts.completedToday} completed`} icon={<CheckSquare size={18} />} accent="tasks" /></NavLink>
      <NavLink to="/tasks" className="dashboard-module-link"><StatCard label="Overdue" value={String(data.tasks.counts.overdue)} detail="Pending past their deadline" icon={<CircleAlert size={18} />} accent="tasks" /></NavLink>
      <NavLink to="/timetable" className="dashboard-module-link"><StatCard label="Activities today" value={String(data.timetable.length)} detail="Scheduled in your timetable" icon={<CalendarDays size={18} />} accent="timetable" /></NavLink>
      <NavLink to="/water" className="dashboard-module-link"><StatCard label="Water today" value={`${(day.totalMl / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} L`} detail={day.goalMl === null ? 'No daily goal configured' : `${(day.goalMl / 1000).toLocaleString()} L daily goal`} icon={<Droplets size={18} />} accent="water" /></NavLink>
      <NavLink to="/sleep" className="dashboard-module-link"><StatCard label="Sleep today" value={data.sleep.todayHasRecords ? `${Math.floor(data.sleep.todayTotalMinutes / 60)}h ${data.sleep.todayTotalMinutes % 60}m` : '—'} detail={data.sleep.lastMain ? `Last main sleep ${Math.floor(data.sleep.lastMain.durationMinutes / 60)}h ${data.sleep.lastMain.durationMinutes % 60}m${data.sleep.lastMain.estimated ? ' · estimated' : ''} · ${data.sleep.progressPercent === null ? 'No sleep logged today' : `${Math.round(data.sleep.progressPercent)}% of goal`}` : `Daily goal ${Math.floor(data.sleep.goalMinutes / 60)}h ${data.sleep.goalMinutes % 60}m · ${data.sleep.todayHasRecords ? `${Math.round(data.sleep.progressPercent ?? 0)}% achieved` : 'No sleep logged today'}`} icon={<MoonStar size={18} />} accent="sleep" /></NavLink>
    </section>

    <div className="dashboard-sections">
      <Card className="dashboard-panel"><SectionHeader title="Today's tasks" action={<NavLink className="dashboard-text-link" to="/tasks">All tasks →</NavLink>} />
        {data.tasks.today.length ? <ul className="dashboard-list">{data.tasks.today.slice(0, 6).map((task) => <li key={task.id}><NavLink to="/tasks"><span>{task.title}</span><Badge tone={task.status === 'COMPLETED' ? 'success' : 'neutral'}>{task.status.toLowerCase()}</Badge></NavLink></li>)}</ul> : <Empty>No tasks are scheduled for today.</Empty>}
        {data.tasks.actionable.length > 0 && <div className="dashboard-actionable"><h3>Next actions</h3><ul className="dashboard-list">{data.tasks.actionable.slice(0, 6).map((task) => <li key={task.id}><NavLink to="/tasks"><span>{task.title}</span><Badge tone={task.olderOverdue ? 'error' : 'warning'}>{task.olderOverdue ? 'Older overdue' : task.scheduledToday ? 'Today' : 'Overdue today'}</Badge></NavLink></li>)}</ul></div>}
      </Card>

      <Card className="dashboard-panel"><SectionHeader title="Today's timetable" action={<NavLink className="dashboard-text-link" to="/timetable">Open timetable →</NavLink>} />
        {data.timetableLimited && <p className="dashboard-subtle">Showing the first 500 activities for this date.</p>}
        {data.timetable.length ? <ul className="dashboard-list dashboard-list--agenda">{data.timetable.map((activity, index) => <li key={activity.id ?? `${activity.title}-${activity.startTime}-${index}`}><NavLink to="/timetable"><time>{activity.startTime}–{activity.endTime}</time><span className="dashboard-agenda-title">{activity.title}</span><Badge tone={activity.state === 'RECORDED' ? 'success' : activity.state === 'ELAPSED_UNRECORDED' ? 'warning' : 'neutral'}>{activity.state === 'ELAPSED_UNRECORDED' ? 'Needs outcome' : activity.state === 'RECORDED' ? activity.status.toLowerCase() : activity.state.toLowerCase()}</Badge></NavLink></li>)}</ul> : <Empty>No activities are scheduled for today.</Empty>}
      </Card>

      <Card className="dashboard-panel"><SectionHeader title="Water history" action={<NavLink className="dashboard-text-link" to="/water">Water tracker →</NavLink>} />
        <div className="dashboard-water"><CircularProgress value={data.water.progressPercent} label={data.water.progressPercent === null ? 'Water goal is not configured' : `Water goal ${Math.round(data.water.progressPercent)} percent`} tone="water" /><div><strong>{day.totalMl.toLocaleString()} ml</strong><span>{day.goalMl === null ? 'Daily goal not set' : `of ${day.goalMl.toLocaleString()} ml`}</span>{data.water.progressPercent !== null && <span>{data.water.progressPercent.toFixed(1)}% of goal</span>}</div></div>
        <div className="dashboard-chart" role="img" aria-label={`Water intake for the seven days through today: ${data.water.history.map((item) => `${shortDate(item.date)} ${item.totalMl} millilitres${item.goalMl ? `, goal ${item.goalMl}` : ', no goal'}`).join('; ')}`}>
          {data.water.history.map((item) => { const max = Math.max(1, ...data.water.history.map((entry) => entry.totalMl), ...data.water.history.map((entry) => entry.goalMl ?? 0)); return <div className="dashboard-chart__day" key={item.date} title={`${item.totalMl} ml${item.goalMl ? ` / ${item.goalMl} ml goal` : ''}`}><div className="dashboard-chart__track"><span style={{ height: `${Math.max(item.totalMl > 0 ? 3 : 0, item.totalMl / max * 100)}%` }} /><i style={{ bottom: `${item.goalMl ? item.goalMl / max * 100 : 0}%` }} /></div><small>{shortDate(item.date)}</small><b>{item.totalMl}</b></div>; })}
        </div>
        {data.water.unresolvedLegacyEntries > 0 && <p className="dashboard-subtle">{data.water.unresolvedLegacyEntries} older water {data.water.unresolvedLegacyEntries === 1 ? 'entry has' : 'entries have'} no confirmed local date.</p>}
      </Card>

      <Card className="dashboard-panel"><SectionHeader title="Training this week" action={<NavLink className="dashboard-text-link" to="/training">Open Training →</NavLink>} />
        <p className="dashboard-date-range">{shortDate(data.training.week.from)}–{shortDate(data.training.week.to)} · Monday to Sunday</p>
        <div className="dashboard-training-stats"><div><strong>{data.training.total}</strong><span>sessions</span></div><div><strong>{data.training.completed}</strong><span>completed</span></div><div><strong>{data.training.partial}</strong><span>partial</span></div></div>
        <p className="dashboard-subtle">{data.training.calisthenics} Calisthenics · {data.training.yoga} Yoga</p>
        {data.training.latest ? <NavLink className="dashboard-recent" to="/training"><Dumbbell size={17} /><span><strong>{data.training.latest.title}</strong><small>{data.training.latest.type === 'YOGA' ? 'Yoga' : 'Calisthenics'} · {shortDate(data.training.latest.localDate)}</small></span></NavLink> : <Empty>No recorded sessions this week.</Empty>}
      </Card>

      <Card className="dashboard-panel dashboard-panel--knowledge"><SectionHeader title="Recently updated knowledge" action={<NavLink className="dashboard-text-link" to="/knowledge">Knowledge Base →</NavLink>} />
        <p className="dashboard-date-range">{data.knowledge.activeArticles} active articles · {data.knowledge.favorites} favorites</p>
        {data.knowledge.recent.length ? <ul className="dashboard-list">{data.knowledge.recent.map((article) => <li key={article.id}><NavLink to={`/knowledge?article=${article.id}`}><span className="dashboard-article-title"><BookOpen size={16} />{article.title}</span><small>{article.category?.name ?? 'Uncategorized'} · {instantShortDate(article.updatedAt)}</small></NavLink></li>)}</ul> : <Empty>Your Knowledge Base has no active articles yet.</Empty>}
      </Card>
    </div>
  </div>;
}
