import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, CalendarDays, Clock3, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { ApiError } from '../../services/api';
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorState, IconButton, Input, Modal, PageHeader, Select, Skeleton, Tabs, Textarea, Toast } from '../../components/ui/ui';
import { ACTIVITY_COLORS, fetchActivity, WEEKDAYS, type Activity, type ActivityColor, type ActivityInput, type ExecutionOccurrence, type IsoWeekday, type Occurrence } from './timetable-api';
import { useActivityCategories, useCreateActivity, useCurrentAndNext, useDailyExecution, useRecordExecution, useRemoveActivity, useTimetable, useTimetableSummary, useUpdateActivity, useUpdateExecution } from './timetable-hooks';
import './timetable.css';

function localDate(timezone = 'Asia/Colombo'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function dateOffset(value: string, days: number): string {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day! + days));
  return date.toISOString().slice(0, 10);
}
function isoWeekday(date: string): IsoWeekday {
  const [year, month, day] = date.split('-').map(Number);
  const value = new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay();
  return (value === 0 ? 7 : value) as IsoWeekday;
}
function minutes(time: string): number { const [hour, minute] = time.split(':').map(Number); return hour! * 60 + minute!; }
const timelineMinuteHeight = 0.75;
function formatDate(date: string, timezone: string, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
  void timezone;
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00.000Z`));
}
function durationLabel(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60); const remainder = totalMinutes % 60;
  if (!hours) return `${remainder} min`;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}
function sriLankaInstant(value: string): string | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value);
  if (!match) return null;
  return new Date(Date.parse(`${match[1]}T${match[2]}:00Z`) - 330 * 60_000).toISOString();
}
function sriLankaLocalInput(value: string | null): string {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
}
function ExecutionCard({ item, onSave, pending }: { item: ExecutionOccurrence; onSave: (item: ExecutionOccurrence, values: { status: 'COMPLETED' | 'MISSED' | 'SKIPPED'; actualStartAt: string | null; actualEndAt: string | null; notes: string | null }) => void; pending: boolean }) {
  const [status, setStatus] = useState<'COMPLETED' | 'MISSED' | 'SKIPPED'>(item.status === 'PENDING' || item.status === 'CANCELLED' ? 'COMPLETED' : item.status);
  const [start, setStart] = useState(() => sriLankaLocalInput(item.actualStartAt)); const [end, setEnd] = useState(() => sriLankaLocalInput(item.actualEndAt)); const [notes, setNotes] = useState(item.notes ?? '');
  if (item.exceptionCancelled) return <Card className="timetable-execution-card"><div><h3>{item.title}</h3><p>Planned {item.startTime}–{item.endTime} · {durationLabel(item.plannedMinutes)}</p><Badge>Cancelled by schedule exception</Badge></div></Card>;
  return <Card className="timetable-execution-card">
    <div><h3>{item.title}{item.legacyTitleFallback && <small> · current title shown for legacy occurrence</small>}</h3><p>Planned {item.startTime}–{item.endTime} · {durationLabel(item.plannedMinutes)}</p>
      {item.elapsedUnrecorded && <Badge tone="warning">Elapsed · outcome not recorded</Badge>}
      {item.recorded && <Badge tone={item.status === 'COMPLETED' ? 'success' : item.status === 'MISSED' ? 'warning' : 'neutral'}>{item.status}{item.actualMinutes != null ? ` · actual ${durationLabel(item.actualMinutes)}` : ''}</Badge>}
    </div>
    <div className="timetable-execution-card__form">
      <Select label={`Outcome for ${item.title}`} value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="COMPLETED">Completed</option><option value="MISSED">Missed</option><option value="SKIPPED">Skipped</option></Select>
      <Input label="Actual start (Sri Lanka time)" type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} />
      <Input label="Actual end (Sri Lanka time)" type="datetime-local" value={end} onChange={(event) => setEnd(event.target.value)} />
      <Input label="Notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={4000} />
      <Button variant="secondary" disabled={pending || (Boolean(start) && !sriLankaInstant(start)) || (Boolean(end) && !sriLankaInstant(end))} onClick={() => onSave(item, { status, actualStartAt: sriLankaInstant(start), actualEndAt: sriLankaInstant(end), notes: notes.trim() || null })}>{pending ? 'Saving…' : item.recorded ? 'Correct outcome' : 'Record outcome'}</Button>
    </div>
  </Card>;
}
function apiMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'SCHEDULE_OVERLAP') return 'This activity overlaps another enabled activity on one of the selected weekdays.';
  if (error instanceof ApiError && error.code === 'INVALID_CATEGORY') return 'That category is no longer available. Choose an active category.';
  if (error instanceof ApiError && error.status === 409) return error.message;
  if (error instanceof ApiError && error.status === 401) return 'Your session has expired. Sign in again to continue.';
  return 'The activity could not be saved. Check the fields and try again.';
}

interface FormValues { title: string; description: string; weekdays: IsoWeekday[]; startTime: string; endTime: string; categoryId: string; color: ActivityColor; enabled: boolean; }
const emptyForm: FormValues = { title: '', description: '', weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '10:00', categoryId: '', color: '#FBBF24', enabled: true };

function ActivityForm({ activity, categories, onClose, onSubmit, loading, error }: {
  activity: Activity | null; categories: Array<{ id: string; name: string; active: boolean }>;
  onClose: () => void; onSubmit: (values: ActivityInput) => void; loading: boolean; error: string | null;
}) {
  const [values, setValues] = useState<FormValues>(() => activity ? {
    title: activity.title, description: activity.description ?? '', weekdays: activity.weekdays,
    startTime: activity.startTime, endTime: activity.endTime, categoryId: activity.category?.id ?? '',
    color: activity.color, enabled: activity.enabled,
  } : emptyForm);
  const [validation, setValidation] = useState<string | null>(null);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values.title.trim()) { setValidation('Add an activity title.'); return; }
    if (!values.weekdays.length) { setValidation('Choose at least one weekday.'); return; }
    if (values.endTime <= values.startTime) { setValidation('End time must be later than start time. Activities cannot cross midnight.'); return; }
    setValidation(null);
    onSubmit({ title: values.title.trim(), description: values.description.trim() || null, weekdays: values.weekdays,
      startTime: values.startTime, endTime: values.endTime, categoryId: values.categoryId || null, color: values.color, enabled: values.enabled });
  }
  function toggleWeekday(day: IsoWeekday) {
    setValues((previous) => ({ ...previous, weekdays: previous.weekdays.includes(day)
      ? previous.weekdays.filter((value) => value !== day) : [...previous.weekdays, day].sort((a, b) => a - b) }));
  }
  return <Modal open title={activity ? 'Edit activity' : 'New activity'} onClose={onClose}>
    <form className="timetable-form" onSubmit={submit} noValidate>
      <Input label="Activity title" autoFocus maxLength={200} value={values.title} onChange={(event) => setValues({ ...values, title: event.target.value })} error={validation?.includes('title') ? validation : undefined} />
      <Textarea label="Description" maxLength={4000} value={values.description} onChange={(event) => setValues({ ...values, description: event.target.value })} />
      <fieldset className="timetable-weekday-picker"><legend>Repeat on</legend><div>{WEEKDAYS.map((day) => <Checkbox key={day.value} label={day.short} checked={values.weekdays.includes(day.value)} onChange={() => toggleWeekday(day.value)} />)}</div></fieldset>
      <div className="timetable-form__row">
        <Input label="Start time" type="time" value={values.startTime} onChange={(event) => setValues({ ...values, startTime: event.target.value })} />
        <Input label="End time" type="time" value={values.endTime} onChange={(event) => setValues({ ...values, endTime: event.target.value })} />
      </div>
      <Select label="Category" hint={activity?.category && !activity.category.active ? 'This category is inactive. Choose another category or No category before saving.' : undefined} value={values.categoryId} onChange={(event) => setValues({ ...values, categoryId: event.target.value })}>
        <option value="">No category</option>{activity?.category && !activity.category.active && <option value={activity.category.id} disabled>{activity.category.name} (inactive)</option>}{categories.filter((category) => category.active).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
      </Select>
      <fieldset className="timetable-color-picker"><legend>Activity color</legend><div>{ACTIVITY_COLORS.map((color) => <button key={color} type="button" aria-label={`Choose ${color} activity color`} aria-pressed={values.color === color} style={{ '--activity-color': color } as CSSProperties} onClick={() => setValues({ ...values, color })} />)}</div></fieldset>
      <Checkbox label="Enabled in my schedule" checked={values.enabled} onChange={(event) => setValues({ ...values, enabled: event.target.checked })} />
      {(validation || error) && <p className="timetable-form__error" role="alert"><AlertCircle size={16} aria-hidden="true" />{error ?? validation}</p>}
      <div className="timetable-form__actions"><Button type="button" variant="ghost" onClick={onClose} disabled={loading}>Cancel</Button><Button type="submit" variant="primary" loading={loading}>{activity ? 'Save activity' : 'Create activity'}</Button></div>
    </form>
  </Modal>;
}

function ScheduleBlock({ activity, onEdit, disabled = false, startHour = 0 }: { activity: Occurrence; onEdit: (id: string) => void; disabled?: boolean; startHour?: number }) {
  const style = { '--activity-color': activity.color, top: `${(minutes(activity.startTime) - startHour * 60) * timelineMinuteHeight}px`, height: `${(minutes(activity.endTime) - minutes(activity.startTime)) * timelineMinuteHeight}px` } as CSSProperties;
  const archived = disabled || activity.archived === true;
  return <button type="button" disabled={archived} aria-label={`${activity.title}, ${activity.startTime} to ${activity.endTime}${archived ? ', archived historical activity' : ''}`} className={`timetable-block${archived ? ' timetable-block--disabled' : ''}`} style={style} onClick={() => onEdit(activity.id)} title={`${activity.startTime}–${activity.endTime}: ${activity.title}${archived ? ' (archived historical activity)' : ''}`}>
    <strong>{activity.title}</strong><span>{activity.startTime}–{activity.endTime}</span>{activity.category && <small>{activity.category.name}</small>}
  </button>;
}

function WeeklyGrid({ days, today, localTime, onEdit, startHour }: { days: Array<{ date: string; weekday: IsoWeekday; activities: Occurrence[] }>; today: string; localTime?: string; onEdit: (id: string) => void; startHour: number }) {
  const hours = 24 - startHour;
  return <div className="timetable-grid-scroll" role="region" aria-label="Weekly schedule. Scroll horizontally and vertically to review all days and hours." tabIndex={0}>
    <div className="timetable-week-grid">
      <div className="timetable-time-heading" />
      {days.map((day) => <div className={`timetable-day-heading${day.date === today ? ' is-today' : ''}`} key={day.date}><span>{WEEKDAYS[day.weekday - 1]!.short}</span><strong>{day.date.slice(8, 10)}</strong></div>)}
      <div className="timetable-time-rail" style={{ height: `${hours * 45}px` }}>{Array.from({ length: hours + 1 }, (_, index) => <span key={index} style={{ top: `${index * 45}px` }}>{`${String(startHour + index).padStart(2, '0')}:00`}</span>)}</div>
      {days.map((day) => <div className={`timetable-day-track${day.date === today ? ' is-today' : ''}`} key={day.date} style={{ height: `${hours * 45}px` }}>
        {Array.from({ length: hours + 1 }, (_, index) => <span className="timetable-hour-line" key={index} style={{ top: `${index * 45}px` }} />)}
        {day.activities.filter((activity) => minutes(activity.endTime) > startHour * 60).map((activity) => <ScheduleBlock key={`${activity.id}-${day.date}`} activity={activity} onEdit={onEdit} startHour={startHour} />)}
        {day.date === today && localTime && minutes(localTime) >= startHour * 60 && <span className="timetable-now-line" aria-label="Current local time" style={{ top: `${(minutes(localTime) - startHour * 60) * timelineMinuteHeight}px` }} />}
      </div>)}
    </div>
  </div>;
}

function DailyAgenda({ day, current, next, onEdit }: { day: { date: string; activities: Occurrence[] }; current: Occurrence | null; next: { activity: Occurrence; date: string } | null; onEdit: (id: string) => void }) {
  if (day.activities.length === 0) return <Card className="timetable-agenda-empty"><EmptyState title="A little breathing room" description="There are no enabled activities scheduled for this day." icon={<CalendarDays size={20} aria-hidden="true" />} /></Card>;
  return <div className="timetable-agenda" aria-label="Daily agenda">{day.activities.map((activity) => {
    const isCurrent = current?.id === activity.id && current.date === day.date;
    const isNext = next?.activity.id === activity.id && next.date === day.date;
    return <Card key={`${activity.id}-${day.date}`} className={`timetable-agenda-item${isCurrent ? ' is-current' : ''}`} style={{ '--activity-color': activity.color } as CSSProperties}>
      <div className="timetable-agenda-item__time"><strong>{activity.startTime}</strong><span>{activity.endTime}</span></div>
      <span className="timetable-agenda-item__marker" aria-hidden="true" />
      <div className="timetable-agenda-item__copy"><div><h3>{activity.title}</h3>{activity.archived && <Badge tone="neutral">Archived</Badge>}{isCurrent && <Badge tone="success">In progress</Badge>}{isNext && !isCurrent && <Badge tone="info">Up next</Badge>}</div>{activity.category && <p>{activity.category.name}</p>}{activity.description && <p className="timetable-agenda-item__description">{activity.description}</p>}</div>
      {!activity.archived && <IconButton label={`Edit ${activity.title}`} onClick={() => onEdit(activity.id)}><CalendarDays size={17} aria-hidden="true" /></IconButton>}
    </Card>;
  })}</div>;
}

function ActivityManager({ activities, onEdit, onToggle, onDelete, pendingId, loadingEditId }: {
  activities: Activity[]; onEdit: (activity: Activity) => void; onToggle: (activity: Activity) => void; onDelete: (activity: Activity) => void; pendingId?: string; loadingEditId?: string;
}) {
  if (!activities.length) return <Card className="timetable-manager-empty"><EmptyState title="No activities yet" description="Add a recurring activity to give your week a gentle shape." icon={<CalendarDays size={20} aria-hidden="true" />} /></Card>;
  return <div className="timetable-activity-list">{activities.map((activity) => <Card key={activity.id} className={`timetable-activity-row${activity.enabled ? '' : ' is-disabled'}${activity.archived ? ' is-archived' : ''}`} style={{ '--activity-color': activity.color } as CSSProperties}>
    <span className="timetable-activity-row__swatch" aria-hidden="true" />
    <div className="timetable-activity-row__copy"><div><h3>{activity.title}</h3>{activity.archived ? <Badge tone="neutral">Archived · read-only</Badge> : <Badge tone={activity.enabled ? 'success' : 'neutral'}>{activity.enabled ? 'Enabled' : 'Disabled'}</Badge>}</div><p>{activity.weekdays.map((day) => WEEKDAYS[day - 1]!.short).join(', ')} · {activity.startTime}–{activity.endTime}{activity.category ? ` · ${activity.category.name}` : ''}</p></div>
    {!activity.archived && <div className="timetable-activity-row__actions"><Button variant="ghost" onClick={() => onToggle(activity)} loading={pendingId === activity.id}>{activity.enabled ? 'Disable' : 'Enable'}</Button><IconButton label={`Edit ${activity.title}`} disabled={loadingEditId === activity.id} onClick={() => onEdit(activity)}><Pencil size={16} aria-hidden="true" /></IconButton><IconButton label={`Delete ${activity.title} from the timetable`} onClick={() => onDelete(activity)}><Trash2 size={16} aria-hidden="true" /></IconButton></div>}
  </Card>)}</div>;
}

export function TimetablePage() {
  const [date, setDate] = useState(() => localDate());
  const [dateTouched, setDateTouched] = useState(false);
  const [view, setView] = useState<'week' | 'day'>('week');
  const [fullDay, setFullDay] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [deleting, setDeleting] = useState<Activity | null>(null);
  const [notice, setNotice] = useState('');
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | undefined>();
  const timetable = useTimetable({ view, date, ...(categoryId ? { categoryId } : {}) });
  const summary = useTimetableSummary(date, categoryId || undefined);
  const current = useCurrentAndNext();
  const execution = useDailyExecution(date);
  const categories = useActivityCategories();
  const createMutation = useCreateActivity();
  const updateMutation = useUpdateActivity();
  const removeMutation = useRemoveActivity();
  const recordOccurrenceMutation = useRecordExecution(); const updateOccurrenceMutation = useUpdateExecution();
  const pendingMutation = updateMutation.isPending || createMutation.isPending || removeMutation.isPending;
  useEffect(() => {
    if (!dateTouched && current.data?.date) setDate(current.data.date);
  }, [current.data?.date, dateTouched]);
  const selectedDay = view === 'day' ? timetable.data?.day : timetable.data?.days?.find((day) => day.date === date);
  const earliestActivityHour = (timetable.data?.days ?? []).flatMap((day) => day.activities).filter((activity) => minutes(activity.endTime) > 0 && minutes(activity.startTime) < 360).reduce((earliest, activity) => Math.min(earliest, Math.floor(minutes(activity.startTime) / 60)), 6);
  const gridStartHour = fullDay ? 0 : earliestActivityHour;
  const pageError = timetable.isError || summary.isError || categories.isError;
  const activeCurrentDate = current.data?.date ?? localDate(timetable.data?.timezone);
  async function openEdit(id: string) {
    if (loadingEditId) return;
    setLoadingEditId(id);
    try {
      const { activity } = await fetchActivity(id);
      setEditing(activity);
      setMutationError(null);
      setShowForm(true);
    } catch (error) {
      setNotice(error instanceof ApiError && error.status === 401 ? 'Your session has expired. Sign in again to continue.' : 'The current activity could not be loaded. Please retry.');
    } finally {
      setLoadingEditId(undefined);
    }
  }
  function closeForm() { if (pendingMutation) return; setShowForm(false); setEditing(null); setMutationError(null); }
  function save(values: ActivityInput) {
    if (pendingMutation) return;
    setMutationError(null);
    if (editing) updateMutation.mutate({ id: editing.id, values: { ...values, expectedUpdatedAt: editing.updatedAt } }, {
      onSuccess: () => { setShowForm(false); setEditing(null); setNotice('Activity updated.'); },
      onError: (error) => setMutationError(apiMessage(error)),
    });
    else createMutation.mutate(values, {
      onSuccess: () => { setShowForm(false); setNotice('Activity added to your week.'); },
      onError: (error) => setMutationError(apiMessage(error)),
    });
  }
  function toggleEnabled(activity: Activity) {
    updateMutation.mutate({ id: activity.id, values: { enabled: !activity.enabled, expectedUpdatedAt: activity.updatedAt } }, {
      onSuccess: () => setNotice(activity.enabled ? 'Activity disabled.' : 'Activity enabled.'),
      onError: (error) => setNotice(apiMessage(error)),
    });
  }
  function confirmDelete() {
    if (!deleting || removeMutation.isPending) return;
    removeMutation.mutate(deleting, {
      onSuccess: () => { setNotice('Activity deleted from your timetable. Historical information is preserved.'); setDeleting(null); },
      onError: (error) => { setNotice(apiMessage(error)); setDeleting(null); },
    });
  }
  function moveDate(direction: number) { setDateTouched(true); setDate((value) => dateOffset(value, direction * (view === 'week' ? 7 : 1))); }
  function saveOutcome(item: ExecutionOccurrence, values: { status: 'COMPLETED' | 'MISSED' | 'SKIPPED'; actualStartAt: string | null; actualEndAt: string | null; notes: string | null }) {
    if (item.recorded && !window.confirm('Replace this recorded outcome? The routine plan and scheduled occurrence remain unchanged.')) return;
    if (!item.recorded) {
      recordOccurrenceMutation.mutate({ versionId: item.versionId, occurrenceDate: item.occurrenceDate, scheduledDate: item.scheduledDate, startTime: item.startTime, endTime: item.endTime, ...values }, {
        onSuccess: () => setNotice('Timetable outcome recorded.'), onError: (error) => setNotice(apiMessage(error)),
      });
    } else if (item.id && item.updatedAt) {
      updateOccurrenceMutation.mutate({ id: item.id, values: { expectedUpdatedAt: item.updatedAt, ...values, confirmCorrection: true } }, {
        onSuccess: () => setNotice('Timetable outcome corrected. The original plan remains preserved.'), onError: (error) => setNotice(apiMessage(error)),
      });
    }
  }
  function changeDate(value: string) { setDateTouched(true); setDate(value); }
  const rangeText = view === 'week' && timetable.data?.weekStart && timetable.data.weekEnd
    ? `${formatDate(timetable.data.weekStart, timetable.data.timezone)} – ${formatDate(timetable.data.weekEnd, timetable.data.timezone, { month: 'short', day: 'numeric', year: 'numeric' })}`
    : formatDate(date, timetable.data?.timezone ?? 'Asia/Colombo', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const nextItem = current.data?.current ?? current.data?.next?.activity ?? null;
  const nextLabel = current.isPending ? 'Checking schedule' : current.isError ? 'Unavailable' : current.data?.current ? 'In progress' : current.data?.next ? `Next · ${current.data.next.date === current.data.date ? current.data.next.activity.startTime : formatDate(current.data.next.date, current.data.timezone)}` : 'No upcoming activity';

  return <div className="module-page module-page--timetable timetable-page">
    <PageHeader title="My Timetable" description="A clear view of the rhythm you want for your week." actions={<Button variant="primary" onClick={() => { setEditing(null); setMutationError(null); setShowForm(true); }}><Plus size={17} aria-hidden="true" />New Activity</Button>} />
    <div className="timetable-summary" aria-label="Timetable summary">
      {summary.isPending ? <>{['Activities today', 'Hours today', 'Hours this week', 'Next activity'].map((label) => <Card key={label} className="timetable-summary__loading"><Skeleton label={`Loading ${label}`} /></Card>)}</> : summary.data && <>
        <Card className="timetable-summary-card"><span>Activities today</span><strong>{summary.data.summary.activitiesToday}</strong><small>for {formatDate(date, summary.data.summary.timezone)}</small></Card>
        <Card className="timetable-summary-card"><span>Scheduled today</span><strong>{durationLabel(summary.data.summary.scheduledMinutesToday)}</strong><small>local wall-clock time</small></Card>
        <Card className="timetable-summary-card"><span>Scheduled this week</span><strong>{durationLabel(summary.data.summary.scheduledMinutesWeek)}</strong><small>Monday through Sunday</small></Card>
        <Card className="timetable-summary-card timetable-summary-card--next"><span>{nextLabel}</span><strong>{current.isPending ? 'Loading…' : current.isError ? 'Unavailable' : nextItem?.title ?? 'Nothing scheduled'}</strong><small>{nextItem ? `${nextItem.startTime}–${nextItem.endTime}` : current.isError ? 'Current schedule could not be checked.' : 'Your open time is yours.'}</small></Card>
      </>}
    </div>

    <Card className="timetable-toolbar">
      <div className="timetable-toolbar__views"><Tabs label="Timetable view" value={view} onChange={(value) => setView(value as 'week' | 'day')} tabs={[{ value: 'week', label: 'Weekly' }, { value: 'day', label: 'Daily' }]} /></div>
      <div className="timetable-toolbar__date"><IconButton label={view === 'week' ? 'Previous week' : 'Previous day'} onClick={() => moveDate(-1)}><ArrowLeft size={17} aria-hidden="true" /></IconButton><strong>{rangeText}</strong><IconButton label={view === 'week' ? 'Next week' : 'Next day'} onClick={() => moveDate(1)}><ArrowRight size={17} aria-hidden="true" /></IconButton><Button variant="ghost" onClick={() => changeDate(localDate(timetable.data?.timezone))}><RotateCcw size={15} aria-hidden="true" />Today</Button></div>
      <div className="timetable-toolbar__filters"><Input label="Choose date" type="date" value={date} onChange={(event) => event.target.value && changeDate(event.target.value)} /><Select label="Category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">All categories</option>{(categories.data?.items ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</Select></div>
    </Card>

    {pageError ? <ErrorState title="Your timetable could not be loaded" description="Check your connection and retry." onRetry={() => { void timetable.refetch(); void summary.refetch(); void categories.refetch(); }} /> : timetable.isPending ? <Card className="timetable-loading"><Skeleton label="Loading timetable" /></Card> : timetable.data && <>
      {timetable.data.activities.length === 0 && view === 'week' ? <Card className="timetable-empty"><EmptyState title="Your week is open" description="Create a recurring activity to start shaping a weekly rhythm." icon={<CalendarDays size={20} aria-hidden="true" />} /></Card> : view === 'week' && timetable.data.days ? <>
        <div className="timetable-grid-heading"><h2>Weekly rhythm</h2><span>Times shown in {timetable.data.timezone}</span></div>
        <div className="timetable-week-view"><div className="timetable-week-view__controls"><span>{gridStartHour === 0 ? 'Full 24-hour view' : `Showing ${String(gridStartHour).padStart(2, '0')}:00–24:00`}</span><Button variant="secondary" onClick={() => setFullDay((value) => !value)}>{fullDay ? 'Show daytime' : 'Full 24 hours'}</Button></div><WeeklyGrid days={timetable.data.days} today={activeCurrentDate} localTime={current.data?.localTime} onEdit={openEdit} startHour={gridStartHour} /></div>
      </> : selectedDay && <>
        <div className="timetable-grid-heading"><h2>Daily agenda</h2><span>{WEEKDAYS[selectedDay.weekday - 1]!.label} · {timetable.data.timezone}</span></div>
        <div className="timetable-day-picker">{WEEKDAYS.map((weekday) => <Button key={weekday.value} variant={weekday.value === selectedDay.weekday ? 'primary' : 'ghost'} onClick={() => changeDate(dateOffset(date, weekday.value - isoWeekday(date)))}>{weekday.label}</Button>)}</div>
        <DailyAgenda day={selectedDay} current={current.data?.current ?? null} next={current.data?.next ?? null} onEdit={openEdit} />
        <section className="timetable-execution" aria-labelledby="execution-heading">
          <div className="timetable-grid-heading"><h2 id="execution-heading">Daily execution</h2><span>Planned activities are calculated on demand; outcomes are saved explicitly.</span></div>
          {execution.isPending ? <Card className="timetable-loading"><Skeleton label="Loading daily execution" /></Card> : execution.isError ? <ErrorState title="Daily execution could not be loaded" description="Try again to refresh this date." onRetry={() => void execution.refetch()} /> : execution.data?.activities.length ? execution.data.activities.map((item) => <ExecutionCard key={`${item.routineId}-${item.occurrenceDate}-${item.scheduledDate}`} item={item} pending={recordOccurrenceMutation.isPending || updateOccurrenceMutation.isPending} onSave={saveOutcome} />) : <Card className="timetable-agenda-empty"><EmptyState icon={<CalendarDays size={20} aria-hidden="true" />} title="No scheduled activities" description="There are no recurring activities for this date." /></Card>}
        </section>
      </>}

      <section className="timetable-manager" aria-labelledby="timetable-activities-heading">
        <div className="timetable-grid-heading"><h2 id="timetable-activities-heading">Activities</h2><span>{timetable.data.activities.length} recurring {timetable.data.activities.length === 1 ? 'activity' : 'activities'}</span></div>
        <ActivityManager activities={timetable.data.activities} onEdit={(activity) => { void openEdit(activity.id); }} onToggle={toggleEnabled} onDelete={setDeleting} pendingId={updateMutation.isPending ? updateMutation.variables?.id : undefined} loadingEditId={loadingEditId} />
      </section>
    </>}

    <p className="timetable-time-note"><Clock3 size={15} aria-hidden="true" />Dates and recurring times use fixed Asia/Colombo time. Actual sessions may cross midnight.</p>
    {showForm && <ActivityForm activity={editing} categories={categories.data?.items ?? []} onClose={closeForm} onSubmit={save} loading={pendingMutation} error={mutationError} />}
    <ConfirmDialog open={!!deleting} title="Delete this activity?" description="It will be removed from your timetable. Its historical schedule information will be preserved." confirmLabel="Delete activity" danger onClose={() => setDeleting(null)} onConfirm={confirmDelete} />
    {notice && <Toast message={notice} tone={/could not|failed|expired|unavailable|overlap|retry/i.test(notice) ? 'error' : 'success'} persistent={/could not|failed|expired|unavailable|overlap|retry/i.test(notice)} onDismiss={() => setNotice('')} />}
  </div>;
}
