import { CalendarDays } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '../../components/ui/ui';
import './module-pages.css';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function TimetablePage() {
  return <div className="module-page module-page--timetable"><PageHeader title="Timetable" description="See the shape of your week and leave room to breathe." /><div className="timetable-week" aria-label="Weekly timetable preview">{weekdays.map((day) => <Card key={day} className="timetable-day"><h2>{day}</h2><div className="timetable-day__empty"><CalendarDays size={16} aria-hidden="true" /><span>No activity</span></div></Card>)}</div><Card className="module-empty-card module-empty-card--compact"><EmptyState title="Your week is ready to take shape" description="Recurring activities and schedule tracking will arrive in the timetable milestone." icon={<CalendarDays size={20} />} /></Card></div>;
}
