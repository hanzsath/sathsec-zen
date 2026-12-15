import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Droplets, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Alert, Button, Card, CircularProgress, ConfirmDialog, EmptyState, ErrorState, IconButton, Input, Modal, PageHeader, Skeleton, Toast } from '../../components/ui/ui';
import { ApiError } from '../../services/api';
import { isoFromLocalDateTime, localDateAt, localDateTimeAt, MAX_WATER_ENTRY_ML, QUICK_ADD_AMOUNTS_ML, WATER_TIMEZONE, type WaterEntry, type WaterGoal } from './water-api';
import { useAttributeWaterEntry, useCreateWaterEntry, useDeleteWaterEntry, useSetWaterGoal, useUpdateWaterEntry, useWaterDay, useWaterUnresolved } from './water-hooks';
import '../../pages/app/module-pages.css';
import './water.css';

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: WATER_TIMEZONE }).format(new Date(`${value}T12:00:00.000Z`));
}

function shiftDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function EntryEditor({ entry, onClose, onSave, saving }: { entry: WaterEntry; onClose: () => void; onSave: (values: { amountMl: number; occurredAt?: string }) => Promise<void>; saving: boolean }) {
  const initialTime = localDateTimeAt(new Date(entry.occurredAt));
  const [amount, setAmount] = useState(String(entry.amountMl));
  const [occurredAt, setOccurredAt] = useState(initialTime);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const amountMl = Number(amount);
    if (!Number.isInteger(amountMl) || amountMl < 1 || amountMl > MAX_WATER_ENTRY_ML) { setError(`Enter a whole amount from 1 to ${MAX_WATER_ENTRY_ML.toLocaleString()} mL.`); return; }
    try {
      const timeChanged = occurredAt !== initialTime;
      const values = { amountMl, ...(timeChanged ? { occurredAt: isoFromLocalDateTime(occurredAt) } : {}) };
      await onSave(values);
      onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The entry could not be updated.'); }
  }

  return <Modal open title="Edit water entry" onClose={onClose}>
    <form className="water-entry-form" onSubmit={(event) => void submit(event)}>
      {error && <Alert title="Entry not updated" tone="error">{error}</Alert>}
      <Input label="Amount (mL)" type="number" min="1" max={MAX_WATER_ENTRY_ML} step="1" inputMode="numeric" required value={amount} onChange={(event) => setAmount(event.target.value)} />
      <Input label="Date and time drank" type="datetime-local" required value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} hint="Time is interpreted in Asia/Colombo." />
      <div className="water-entry-form__actions"><Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button><Button type="submit" variant="primary" loading={saving}>Save changes</Button></div>
    </form>
  </Modal>;
}

export function WaterPage() {
  const today = localDateAt(new Date());
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState('');
  const [occurredAt, setOccurredAt] = useState(() => localDateTimeAt(new Date()));
  const [goalAmount, setGoalAmount] = useState('');
  const [unresolvedCursors, setUnresolvedCursors] = useState<Array<string | undefined>>([undefined]);
  const [editing, setEditing] = useState<WaterEntry | null>(null);
  const [deleting, setDeleting] = useState<WaterEntry | null>(null);
  const [goalConfirmation, setGoalConfirmation] = useState<{ amountMl: number; current: WaterGoal } | null>(null);
  const [attributing, setAttributing] = useState<WaterEntry | null>(null);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const submitLock = useRef(false);
  const quickLock = useRef(false);
  const deleteLock = useRef(false);
  const water = useWaterDay(date);
  const unresolvedCursor = unresolvedCursors.at(-1);
  const unresolved = useWaterUnresolved(unresolvedCursor);
  const create = useCreateWaterEntry();
  const update = useUpdateWaterEntry();
  const remove = useDeleteWaterEntry();
  const setGoal = useSetWaterGoal();
  const attribute = useAttributeWaterEntry();
  const pending = create.isPending || update.isPending || remove.isPending || setGoal.isPending || attribute.isPending;

  const attributionPreview = useMemo(() => attributing ? {
    localDate: localDateAt(new Date(attributing.occurredAt)),
    localTime: localDateTimeAt(new Date(attributing.occurredAt)),
  } : null, [attributing]);

  function localTimestamp(value: string): string {
    const result = isoFromLocalDateTime(value);
    if (new Date(result).getTime() > Date.now()) throw new Error('Drinking time cannot be in the future.');
    return result;
  }

  async function quickAdd(value: number) {
    if (quickLock.current || create.isPending) return;
    if (date !== today) {
      setAmount(String(value));
      setFormError('Choose the drinking time for this historical date, then add the entry.');
      return;
    }
    quickLock.current = true;
    setFormError('');
    try {
      await create.mutateAsync({ amountMl: value });
      setNotice(`${value} mL added at the current time.`);
    } catch (reason) {
      setFormError(reason instanceof ApiError ? reason.message : 'The quick-add could not be confirmed. Refresh the day before retrying.');
      await water.refetch();
    } finally { quickLock.current = false; }
  }

  async function addEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitLock.current || create.isPending) return;
    const amountMl = Number(amount);
    if (!Number.isInteger(amountMl) || amountMl < 1 || amountMl > MAX_WATER_ENTRY_ML) { setFormError(`Enter a whole amount from 1 to ${MAX_WATER_ENTRY_ML.toLocaleString()} mL.`); return; }
    let timestamp: string;
    try {
      if (!occurredAt) throw new Error('Choose the local date and time you drank the water.');
      timestamp = localTimestamp(occurredAt);
      if (localDateAt(new Date(timestamp)) !== date) throw new Error('The drinking time must fall on the selected date.');
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : 'Choose a valid local date and time.'); return; }
    submitLock.current = true;
    setFormError('');
    try {
      await create.mutateAsync({ amountMl, occurredAt: timestamp });
      setAmount('');
      setNotice(`${amountMl.toLocaleString()} mL added.`);
    } catch (reason) {
      await water.refetch();
      setFormError(reason instanceof ApiError ? reason.message : 'The save could not be confirmed. Refresh the selected day before retrying.');
    } finally { submitLock.current = false; }
  }

  async function saveEdit(values: { amountMl: number; occurredAt?: string }) {
    if (!editing) return;
    await update.mutateAsync({ id: editing.id, values: { ...values, expectedUpdatedAt: editing.updatedAt } });
    setEditing(null);
    setNotice('Water entry updated.');
  }

  async function confirmDelete() {
    if (!deleting || deleteLock.current || remove.isPending) return;
    deleteLock.current = true;
    try { await remove.mutateAsync(deleting); setNotice('Water entry deleted.'); setDeleting(null); }
    catch (reason) { setDeleting(null); setNotice(reason instanceof ApiError ? reason.message : 'The entry could not be deleted. Refresh the selected day and try again.'); }
    finally { deleteLock.current = false; }
  }

  async function saveGoal(confirmReplacement: boolean) {
    const goalMl = Number(goalAmount);
    if (!Number.isInteger(goalMl) || goalMl < 1 || goalMl > MAX_WATER_ENTRY_ML) { setFormError(`Enter a whole daily goal from 1 to ${MAX_WATER_ENTRY_ML.toLocaleString()} mL.`); return; }
    const current = water.data?.goal ?? null;
    try {
      await setGoal.mutateAsync({ effectiveDate: today, goalMl, expectedApplicableGoal: current, confirmReplacement });
      setGoalAmount(''); setGoalConfirmation(null); setFormError(''); setNotice('Daily water goal saved.');
    } catch (reason) {
      setGoalConfirmation(null);
      await water.refetch();
      setFormError(reason instanceof ApiError ? reason.message : 'The goal could not be saved. Refresh and try again.');
    }
  }

  async function confirmAttribution() {
    if (!attributing || !attributionPreview || attribute.isPending) return;
    try {
      await attribute.mutateAsync({ entry: attributing, localDate: attributionPreview.localDate });
      setAttributing(null); setNotice('Legacy entry attributed to its Asia/Colombo date.');
    } catch (reason) {
      setAttributing(null); setNotice(reason instanceof ApiError ? reason.message : 'Attribution could not be saved. Refresh the unresolved list.');
    }
  }

  const summary = water.data;
  const currentGoal = summary?.goal ?? null;
  const isToday = date === today;
  const progress = summary?.progressPercent ?? null;
  const goalForToday = isToday ? currentGoal : null;
  const sameDayGoal = currentGoal?.effectiveDate === today;

  return <div className="module-page water-page">
    <PageHeader title="Water Tracker" description="Log what you drank and keep your daily total in view." />

    <Card className="water-day-controls">
      <div className="water-date-navigation"><Button type="button" variant="ghost" aria-label="Previous day" onClick={() => { const next = shiftDate(date, -1); setDate(next); setOccurredAt(''); setFormError(''); }}>‹</Button><Input label="Selected day" type="date" value={date} onChange={(event) => { if (event.target.value) { setDate(event.target.value); setOccurredAt(''); setFormError(''); } }} /><Button type="button" variant="ghost" aria-label="Next day" onClick={() => { const next = shiftDate(date, 1); setDate(next); setOccurredAt(''); setFormError(''); }}>›</Button></div>
      <div className="water-day-controls__today"><span>{isToday ? 'Today' : dateLabel(date)}</span>{!isToday && <Button variant="ghost" onClick={() => { setDate(today); setOccurredAt(localDateTimeAt(new Date())); }}><RotateCcw size={15} aria-hidden="true" />Today</Button>}</div>
    </Card>

    {water.isError ? <ErrorState title="Water log unavailable" description="Your entries could not be loaded. Check your connection and retry." onRetry={() => { void water.refetch(); }} /> : water.isPending ? <Card className="water-progress-card"><Skeleton label="Loading water total" /></Card> : summary && <section className="water-overview" aria-label="Selected day water summary">
      <Card className="water-progress-card">
        <div className="water-progress-card__ring">{currentGoal ? <CircularProgress value={progress} label={`Water goal progress: ${summary.totalMl} of ${currentGoal.amountMl} millilitres`} tone="water" /> : <Droplets className="water-no-goal-indicator" size={26} aria-hidden="true" />}</div>
        <div className="water-progress-card__copy"><p>Total for {isToday ? 'today' : dateLabel(date)}</p><strong>{summary.totalMl.toLocaleString()} mL</strong><p>{summary.entryCount} {summary.entryCount === 1 ? 'entry' : 'entries'}</p></div>
      </Card>
      <Card className="water-goal-card">
        <span>Daily goal</span>
        {currentGoal ? <><strong>{currentGoal.amountMl.toLocaleString()} mL</strong><p>Effective from {dateLabel(currentGoal.effectiveDate)}</p><p>{progress!.toFixed(1)}% complete · {summary.remainingMl!.toLocaleString()} mL remaining</p></> : <><strong>No goal set for this date</strong><p>Your intake is available without a target.</p></>}
        {currentGoal && progress !== null && <p className="water-progress-number" aria-live="polite">{progress.toFixed(1)}% of goal</p>}
      </Card>
    </section>}

    {formError && <div className="water-error-notice"><Alert title="Water tracker needs attention" tone="error">{formError}</Alert></div>}

    <Card className="water-add-card">
      <div className="water-add-card__heading"><h2>Add water</h2><p>Times use Asia/Colombo.</p></div>
      <div className="water-quick-add" aria-label="Quick-add water amount"><span>Quick add for today</span>{QUICK_ADD_AMOUNTS_ML.map((value) => <Button key={value} type="button" variant="secondary" disabled={pending} onClick={() => void quickAdd(value)}>{value} mL</Button>)}</div>
      <form className="water-add-form" onSubmit={(event) => void addEntry(event)}>
        <Input label="Amount (mL)" type="number" min="1" max={MAX_WATER_ENTRY_ML} step="1" inputMode="numeric" required value={amount} onChange={(event) => setAmount(event.target.value)} hint={`Whole number, up to ${MAX_WATER_ENTRY_ML.toLocaleString()} mL per entry.`} />
        <Input label="Date and time drank" type="datetime-local" required value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} hint={isToday ? 'Quick add records the current time. Custom entries use this selected time.' : 'Choose the exact time for this historical date.'} />
        <div className="water-add-form__actions"><Button type="submit" variant="primary" loading={create.isPending}><Plus size={17} aria-hidden="true" />Add entry</Button></div>
      </form>
    </Card>

    <Card id="water-goal-settings" className="water-goal-management">
      <div><h2>{goalForToday ? (sameDayGoal ? "Today's goal" : 'Change daily goal') : 'Set daily goal'}</h2><p>{goalForToday ? `${goalForToday.amountMl.toLocaleString()} mL currently applies today.` : 'No goal is set yet. Previous dates will remain unchanged.'}</p></div>
      <form className="water-goal-form" onSubmit={(event) => { event.preventDefault(); const amountMl = Number(goalAmount); if (sameDayGoal && currentGoal) setGoalConfirmation({ amountMl, current: currentGoal }); else void saveGoal(false); }}>
        <Input label="Daily goal (mL)" type="number" min="1" max={MAX_WATER_ENTRY_ML} step="1" inputMode="numeric" value={goalAmount} onChange={(event) => setGoalAmount(event.target.value)} required hint="Positive whole number, up to 10,000 mL. This is a software limit, not a recommendation." />
        <Button type="submit" variant="primary" loading={setGoal.isPending} disabled={!isToday}>{isToday ? (goalForToday ? 'Save goal for today' : 'Set goal for today') : 'Goal changes are for today only'}</Button>
      </form>
    </Card>

    <Card className="water-entries-card">
      <div className="water-entries-card__header"><h2>Entries · {dateLabel(date)}</h2><span>{summary?.entryCount ?? 0} · {(summary?.totalMl ?? 0).toLocaleString()} mL</span></div>
      {water.isError ? <ErrorState title="Entries unavailable" description="Refresh this day to see the latest saved entries." onRetry={() => { void water.refetch(); }} /> : water.isPending ? <div className="water-list-empty"><Skeleton label="Loading water entries" /></div> : summary?.entries.length === 0 ? <div className="water-list-empty"><EmptyState title="No water entries for this day" description="Choose an amount and the time you drank it to add your first entry." icon={<Droplets size={20} aria-hidden="true" />} /></div> : <div className="water-entry-list">{summary?.entries.map((entry) => <article className="water-entry-row" key={entry.id}>
        <div className="water-entry-row__main"><span className="water-entry-row__icon"><Droplets size={18} aria-hidden="true" /></span><div className="water-entry-row__copy"><strong>{entry.amountMl.toLocaleString()} mL</strong><span>{new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: WATER_TIMEZONE }).format(new Date(entry.occurredAt))}</span></div></div>
        <div className="water-entry-row__actions"><IconButton label={`Edit ${entry.amountMl} millilitre entry`} disabled={pending} onClick={() => setEditing(entry)}><Pencil size={16} aria-hidden="true" /></IconButton><IconButton label={`Delete ${entry.amountMl} millilitre entry`} disabled={pending} onClick={() => setDeleting(entry)}><Trash2 size={16} aria-hidden="true" /></IconButton></div>
      </article>)}</div>}
    </Card>

    <Card className="water-entries-card water-unresolved-card">
      <div className="water-entries-card__header"><h2>Unresolved legacy entries</h2><span>{unresolved.data?.entries.length ?? 0}</span></div>
      <p>These older entries have no saved Sri Lankan calendar date and are not included in daily totals.</p>
      {unresolved.isError ? <ErrorState title="Unresolved entries unavailable" description="Retry to load older unattributed entries." onRetry={() => { void unresolved.refetch(); }} /> : unresolved.isPending ? <Skeleton label="Loading unresolved entries" /> : unresolved.data?.entries.length ? <><div className="water-entry-list">{unresolved.data.entries.map((entry) => {
        const previewDate = localDateAt(new Date(entry.occurredAt));
        const previewTime = localDateTimeAt(new Date(entry.occurredAt));
        return <article className="water-entry-row" key={entry.id}><div className="water-entry-row__copy"><strong>{entry.amountMl.toLocaleString()} mL · date not attributed</strong><span>Original UTC time: {entry.occurredAt}</span><span>Preview: {previewDate} at {previewTime} Asia/Colombo</span></div><Button type="button" variant="secondary" disabled={pending} onClick={() => setAttributing(entry)}>Confirm date</Button></article>;
      })}</div><div className="water-unresolved-pagination">{unresolvedCursors.length > 1 && <Button type="button" variant="ghost" onClick={() => setUnresolvedCursors((items) => items.slice(0, -1))}>Previous</Button>}{unresolved.data.nextCursor && <Button type="button" variant="secondary" onClick={() => setUnresolvedCursors((items) => [...items, unresolved.data!.nextCursor!])}>More unresolved entries</Button>}</div></> : <EmptyState title="No unresolved entries" description="All visible legacy entries have confirmed local dates." />}
    </Card>

    {editing && <EntryEditor key={editing.id} entry={editing} onClose={() => setEditing(null)} onSave={saveEdit} saving={update.isPending} />}
    <ConfirmDialog open={!!deleting} title="Delete this water entry?" description="This entry will be removed and the daily total recalculated." confirmLabel="Delete entry" danger onClose={() => { if (!remove.isPending) setDeleting(null); }} onConfirm={() => void confirmDelete()} />
    <ConfirmDialog open={!!goalConfirmation} title="Replace today’s water goal?" description={goalConfirmation ? `Replace today's goal from ${goalConfirmation.current.amountMl.toLocaleString()} mL to ${goalConfirmation.amountMl.toLocaleString()} mL? Today's progress will be recalculated. Previous dates will not change.` : ''} confirmLabel="Replace today's goal" onClose={() => setGoalConfirmation(null)} onConfirm={() => void saveGoal(true)} />
    <ConfirmDialog open={!!attributing} title="Confirm legacy entry date?" description={attributing && attributionPreview ? `Keep the original UTC instant ${attributing.occurredAt} and attribute this ${attributing.amountMl.toLocaleString()} mL entry to ${attributionPreview.localDate} at ${attributionPreview.localTime} Asia/Colombo?` : ''} confirmLabel="Confirm date" onClose={() => { if (!attribute.isPending) setAttributing(null); }} onConfirm={() => void confirmAttribution()} />
    {notice && <Toast message={notice} onDismiss={() => setNotice('')} />}
  </div>;
}
