import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button, Card, Input, PageHeader, ProgressBar, Select, Textarea } from '../../components/ui/ui';
import { localDateTimeAt, sleepApi, type SleepEntry, type SleepEntryType, type SleepInput, type SleepQuality } from '../../features/sleep/sleep-api';
import './sleep.css';

const qualityLabels: Record<SleepQuality, string> = { POOR: 'Poor', FAIR: 'Fair', GOOD: 'Good', GREAT: 'Excellent' };
const duration = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`;

function SleepForm({ initial, type, onCancel, onSave, pending }: { initial?: SleepEntry; type: SleepEntryType; onCancel: () => void; onSave: (input: SleepInput) => Promise<void>; pending: boolean }) {
  const [entryType, setEntryType] = useState<SleepEntryType>(initial?.type ?? type);
  const [bedtime, setBedtime] = useState(initial ? localDateTimeAt(new Date(initial.bedtime)) : localDateTimeAt(new Date(Date.now() - (type === 'NAP' ? 45 : 8 * 60) * 60_000)));
  const [wakeTime, setWakeTime] = useState(initial ? localDateTimeAt(new Date(initial.wakeTime)) : localDateTimeAt(new Date()));
  const [awake, setAwake] = useState(initial?.awakeMinutes === null || initial?.awakeMinutes === undefined ? '' : String(initial.awakeMinutes));
  const [quality, setQuality] = useState<SleepQuality | ''>(initial?.quality ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    const awakeMinutes = awake === '' ? null : Number(awake);
    if (awakeMinutes !== null && (!Number.isInteger(awakeMinutes) || awakeMinutes < 0)) { setError('Awake minutes must be a whole non-negative number.'); return; }
    try { await onSave({ type: entryType, bedtime: sleepApi.localDateTimeToInstant(bedtime), wakeTime: sleepApi.localDateTimeToInstant(wakeTime), awakeMinutes, quality: quality || null, notes: notes.trim() || null }); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Sleep entry could not be saved.'); }
  }
  return <form className="sleep-form" onSubmit={(event) => void submit(event)}>
    <Select label="Session type" value={entryType} onChange={(event) => setEntryType(event.target.value as SleepEntryType)}><option value="MAIN">Main sleep</option><option value="NAP">Nap</option></Select>
    <Input label="Bedtime (Asia/Colombo)" type="datetime-local" required value={bedtime} onChange={(event) => setBedtime(event.target.value)} />
    <Input label="Wake-up (Asia/Colombo)" type="datetime-local" required value={wakeTime} onChange={(event) => setWakeTime(event.target.value)} />
    <Input label="Awake minutes" type="number" min="0" step="1" value={awake} onChange={(event) => setAwake(event.target.value)} hint="Leave blank if unknown; enter 0 when none." />
    <Select label="Sleep quality (optional)" value={quality} onChange={(event) => setQuality(event.target.value as SleepQuality | '')}><option value="">Not recorded</option>{Object.entries(qualityLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select>
    <Textarea label="Notes (optional)" maxLength={4000} value={notes} onChange={(event) => setNotes(event.target.value)} />
    {error && <p className="sleep-error" role="alert">{error}</p>}
    <div className="sleep-form__actions"><Button type="button" onClick={onCancel}>Cancel</Button><Button variant="primary" type="submit" loading={pending}>Save sleep</Button></div>
  </form>;
}

export function SleepPage() {
  const client = useQueryClient(); const query = useQuery({ queryKey: ['sleep', 'overview'], queryFn: ({ signal }) => sleepApi.overview(signal) });
  const [form, setForm] = useState<{ type: SleepEntryType; entry?: SleepEntry } | null>(null);
  const [goal, setGoal] = useState(''); const [notice, setNotice] = useState('');
  const refresh = async () => { await client.invalidateQueries({ queryKey: ['sleep'] }); await client.invalidateQueries({ queryKey: ['dashboard-summary'] }); setForm(null); };
  const save = useMutation({ mutationFn: async ({ entry, input }: { entry?: SleepEntry; input: SleepInput }) => entry ? sleepApi.update(entry, input) : sleepApi.create(input), onSuccess: refresh });
  const remove = useMutation({ mutationFn: sleepApi.remove, onSuccess: refresh });
  const goalMutation = useMutation({ mutationFn: (minutes: number) => sleepApi.setGoal(minutes), onSuccess: async () => { setGoal(''); setNotice('Daily sleep goal saved for today.'); await refresh(); } });
  const data = query.data;
  const max = useMemo(() => Math.max(data?.goalMinutes ?? 0, ...((data?.history ?? []).map((day) => day.totalMinutes)), 1), [data]);
  if (query.isPending) return <div className="sleep-page"><PageHeader title="Sleep Tracker" description="Record sleep and naps manually. Times use Asia/Colombo." /><p role="status">Loading Sleep Tracker…</p></div>;
  if (query.isError || !data) return <div className="sleep-page"><PageHeader title="Sleep Tracker" description="Record sleep and naps manually. Times use Asia/Colombo." /><Card><h2>Sleep Tracker could not load</h2><p>Your sleep records were not treated as empty.</p><Button onClick={() => void query.refetch()}>Retry</Button></Card></div>;
  const saveForm = async (input: SleepInput) => { await save.mutateAsync({ entry: form?.entry, input }); setNotice('Sleep entry saved.'); };
  const todayEntries = data.entries;
  const overlappingLegacyEntries = data.history.reduce((sum, day) => sum + day.overlapCount, 0);
  return <div className="sleep-page">
    <PageHeader title="Sleep Tracker" description="Record sleep and naps manually. Times use Asia/Colombo." actions={<><Button onClick={() => setForm({ type: 'MAIN' })}><Plus size={16} />Log sleep</Button><Button variant="primary" onClick={() => setForm({ type: 'NAP' })}><Plus size={16} />Log nap</Button></>} />
    {notice && <p className="sleep-notice" role="status">{notice}</p>}
    {form && <Card className="sleep-form-card"><h2>{form.entry ? 'Edit sleep entry' : form.type === 'NAP' ? 'Log a nap' : 'Log main sleep'}</h2><SleepForm key={form.entry?.id ?? form.type} initial={form.entry} type={form.type} pending={save.isPending} onCancel={() => setForm(null)} onSave={saveForm} /></Card>}
    <section className="sleep-summary" aria-label="Sleep summary">
      <Card><span className="sleep-label">Last main sleep</span><strong>{data.lastMain ? duration(data.lastMain.durationMinutes) : '—'}</strong><small>{data.lastMain ? `${data.lastMain.estimated ? 'Estimated · ' : ''}Wake date ${data.lastMain.localWakeDate}` : 'No main sleep recorded yet'}</small>{data.latestQuality && <small>Latest quality: {qualityLabels[data.latestQuality]}</small>}</Card>
      <Card><span className="sleep-label">Today recorded</span><strong>{data.today.hasRecords ? duration(data.today.totalMinutes) : '—'}</strong><small>{data.today.hasRecords ? `${duration(data.today.mainMinutes)} main · ${duration(data.today.napMinutes)} naps` : 'No sleep entries recorded today'}</small></Card>
      <Card><span className="sleep-label">Daily goal</span><strong>{duration(data.today.goal.minutes)}</strong><small>{data.today.progressPercent === null ? 'No sleep logged today' : data.today.progressPercent >= 100 ? 'Goal achieved' : `${duration(Math.max(0, data.today.goal.minutes - data.today.totalMinutes))} remaining`}</small><ProgressBar value={data.today.progressPercent} label="Daily sleep goal progress" tone="sleep" /></Card>
      <Card><span className="sleep-label">Weekly average</span><strong>{data.weeklyAverageMinutes === null ? '—' : duration(data.weeklyAverageMinutes)}</strong><small>{data.recordedDays} of 7 days with records</small></Card>
    </section>
    {overlappingLegacyEntries > 0 && <p className="sleep-warning" role="status">{overlappingLegacyEntries} overlapping legacy record(s) are shown in history but excluded from totals to avoid double counting.</p>}
    <div className="sleep-columns">
      <Card className="sleep-chart-card"><h2>Seven-day history</h2><p className="sleep-subtle">Days without entries are excluded from the weekly average.</p>
        <div className="sleep-chart" role="img" aria-label={`Sleep duration for seven Colombo dates: ${data.history.map((day) => `${day.date}: ${day.hasRecords ? duration(day.totalMinutes) : 'no record'}`).join('; ')}`}>
          {data.history.map((day) => <div className="sleep-chart__day" key={day.date} title={`${day.date}: ${day.hasRecords ? duration(day.totalMinutes) : 'no record'}`}><div className="sleep-chart__track"><span style={{ height: `${day.hasRecords ? Math.max(2, day.totalMinutes / max * 100) : 0}%` }} /></div><small>{day.date.slice(5)}</small><b>{day.hasRecords ? `${Math.round(day.totalMinutes / 60)}h` : '—'}</b></div>)}
        </div>
        <div id="sleep-goal-settings" className="sleep-goal"><label htmlFor="sleep-goal-minutes">Daily goal (hours)</label><input id="sleep-goal-minutes" type="number" min="3" max="15" step="0.5" value={goal || String(data.goalMinutes / 60)} onChange={(event) => setGoal(event.target.value)} /><Button loading={goalMutation.isPending} onClick={() => { const hours = Number(goal); if (!Number.isFinite(hours) || hours < 3 || hours > 15) { setNotice('Choose a goal between 3 and 15 hours.'); return; } goalMutation.mutate(Math.round(hours * 60)); }}>Save goal</Button></div>
      </Card>
      <Card className="sleep-history"><h2>Sleep history · last seven days</h2>{todayEntries.length ? <ul>{todayEntries.map((entry) => <li key={entry.id}><div><strong>{entry.type === 'NAP' ? 'Nap' : 'Main sleep'} · {duration(entry.durationMinutes)}</strong><span>{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' }).format(new Date(entry.bedtime))}–{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' }).format(new Date(entry.wakeTime))}{entry.estimated ? ' · estimated' : ` · ${entry.awakeMinutes} min awake`}</span><small>{entry.quality ? qualityLabels[entry.quality] : 'Quality not recorded'}{entry.notes ? ` · ${entry.notes}` : ''}</small></div><div><Button aria-label="Edit sleep entry" onClick={() => setForm({ type: entry.type, entry })}><Pencil size={15} /></Button><Button variant="danger" aria-label="Delete sleep entry" onClick={() => { if (window.confirm('Delete this sleep entry?')) remove.mutate(entry); }}><Trash2 size={15} /></Button></div></li>)}</ul> : <p className="sleep-empty">No sleep entries in the past seven days.</p>}</Card>
    </div>
  </div>;
}
