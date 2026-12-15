import { useEffect, useState, type FormEvent } from 'react';
import { Bell, X } from 'lucide-react';
import { Button, Card, Toggle } from '../../components/ui/ui';
import { reminderApi, type ReminderItem, type ReminderPreferences, type ReminderPreferencePatch } from './reminders-api';
import { useReminders } from './RemindersProvider';

const moduleLabels = [
  ['tasks', 'Task deadlines', 'taskMinutes', 'minutes before deadline'],
  ['timetable', 'Timetable activities', 'timetableMinutes', 'minutes before activity'],
  ['water', 'Water', 'waterMinutes', 'minutes between reminders'],
  ['sleep', 'Bedtime', 'sleepMinutes', 'minutes before bedtime'],
] as const;

export function RemindersSettings() {
  const { items, inboxError, dismiss, reload } = useReminders();
  const [draft, setDraft] = useState<ReminderPreferences | null>(null);
  const [baseline, setBaseline] = useState<ReminderPreferences | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { let active = true; reminderApi.preferences().then(({ preferences }) => { if (active) { setDraft(preferences); setBaseline(preferences); } }).catch(() => { if (active) setMessage('Could not load reminder settings. Try again.'); }); return () => { active = false; }; }, []);
  const update = (patch: Partial<ReminderPreferences>) => setDraft((current) => current ? { ...current, ...patch } : current);
  const retryPreferences = () => { setMessage(''); void reminderApi.preferences().then(({ preferences }) => { setDraft(preferences); setBaseline(preferences); }).catch(() => setMessage('Could not load reminder settings. Try again.')); };
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (!draft || !baseline || busy) return;
    const patch: ReminderPreferencePatch = { modules: {} };
    for (const key of ['tasks', 'timetable', 'water', 'sleep'] as const) if (draft.modules[key] !== baseline.modules[key]) patch.modules![key] = draft.modules[key];
    for (const key of ['taskMinutes', 'timetableMinutes', 'waterMinutes', 'sleepMinutes', 'preferredBedtime', 'quietStart', 'quietEnd'] as const) if (draft[key] !== baseline[key]) Object.assign(patch, { [key]: draft[key] });
    if (!Object.keys(patch.modules ?? {}).length) delete patch.modules;
    if (!Object.keys(patch).length) { setMessage('No reminder settings changed.'); return; }
    setBusy(true); setMessage('');
    try { const saved = await reminderApi.savePreferences(patch); setDraft(saved.preferences); setBaseline(saved.preferences); await reload(); window.dispatchEvent(new Event('zen:reminders-preferences-updated')); setMessage('Reminder settings saved.'); }
    catch { setMessage('Could not save reminder settings. Check the values and retry.'); }
    finally { setBusy(false); }
  };
  const history: ReminderItem[] = items;
  return <section id="notifications" className="reminder-settings">
    <Card className="reminder-settings__card"><div className="reminder-settings__icon"><Bell size={18} aria-hidden="true" /></div><div className="reminder-settings__content">
      <h2>Reminders</h2><p>In-app reminders are evaluated while Zen is open. Missing preferences stay disabled until you save them.</p>
      {!draft ? <div><p role={message ? 'alert' : 'status'}>{message || 'Loading reminder settings…'}</p>{message && <button className="ui-button ui-button--secondary" type="button" onClick={retryPreferences}>Retry</button>}</div> : <form onSubmit={(event) => void save(event)}>
        <section className="reminder-settings__preferences" aria-labelledby="reminder-preferences-heading"><h3 id="reminder-preferences-heading">Preferences</h3><div className="reminder-settings__grid">{moduleLabels.map(([key, label, intervalKey, description]) => <div className="reminder-settings__module" key={key}>
          <span className="reminder-settings__module-copy"><strong>{label}</strong><small>{description}</small></span>
          <label className="reminder-settings__interval"><span className="sr-only">{label} {description}</span><input className="ui-control" aria-label={`${label} ${description}`} type="number" min={key === 'water' ? 15 : 5} max={key === 'water' ? 360 : 1440} value={draft[intervalKey]} onChange={(event) => update({ [intervalKey]: Number(event.target.value) })} /><small>min</small></label>
          <Toggle label={`${label} reminders`} checked={draft.modules[key]} onChange={(checked) => update({ modules: { ...draft.modules, [key]: checked } })} />
        </div>)}</div></section>
        <section className="reminder-settings__schedule" aria-labelledby="reminder-schedule-heading"><h3 id="reminder-schedule-heading">Schedule</h3><div className="reminder-settings__quiet">
          <label>Preferred bedtime<input className="ui-control" type="time" value={draft.preferredBedtime} onChange={(event) => update({ preferredBedtime: event.target.value })} /></label>
          <label>Quiet hours begin<input className="ui-control" type="time" value={draft.quietStart} onChange={(event) => update({ quietStart: event.target.value })} /></label>
          <label>Quiet hours end<input className="ui-control" type="time" value={draft.quietEnd} onChange={(event) => update({ quietEnd: event.target.value })} /></label>
        </div></section>
        <p className="reminder-settings__message" role="status">{message}</p><Button type="submit" variant="primary" loading={busy}>Save reminder settings</Button>
      </form>}
      <section className="reminder-settings__history" aria-labelledby="reminder-history-heading"><h3 id="reminder-history-heading">Recent notifications</h3>
      {inboxError ? <p role="alert">Could not load recent notifications. <button className="ui-button ui-button--secondary" type="button" onClick={() => void reload()}>Retry</button></p> : !history.length ? <p>No notifications yet.</p> : <div className="reminder-history">{history.map((item) => <article className="reminder-history__item" key={item.id}><div><strong>{item.title}</strong><p>{item.body}</p><small>{new Date(item.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Colombo' })}{!item.active && !item.dismissedAt ? ' · Inactive' : ''}</small></div>{!item.dismissedAt && <button className="ui-button ui-button--secondary" type="button" onClick={() => void dismiss(item.id)}><X size={15} />Dismiss</button>}</article>)}</div>}
      </section>
    </div></Card>
  </section>;
}
