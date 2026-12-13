import { useDeferredValue, useState, type CSSProperties, type FormEvent, type MouseEvent } from 'react';
import { Check, CheckSquare, CircleAlert, Ellipsis, ListTodo, Plus, Search } from 'lucide-react';
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Input, Modal, PageHeader, Select, Skeleton, StatCard, Tabs, Textarea, Toast } from '../../components/ui/ui';
import type { TaskCategory, TaskFilters, TaskInput, TaskPriority, TaskRecord, TaskSort, TaskStatus, TaskView } from './task-api';
import { useArchiveTask, useCategories, useCorrectTaskOutcome, useCreateCategory, useCreateTask, useDeactivateCategory, useDeleteTask, useRecoverTask, useRestoreTask, useTaskSummary, useTasks, useUpdateCategory, useUpdateTask } from './task-hooks';
import './tasks.css';

const timezone = 'Asia/Colombo';
const views: Array<{ value: TaskView; label: string }> = [
  { value: 'all', label: 'All tasks' }, { value: 'today', label: 'Today' }, { value: 'upcoming', label: 'Upcoming' },
  { value: 'overdue', label: 'Overdue' }, { value: 'completed', label: 'Completed' }, { value: 'missed', label: 'Missed' }, { value: 'history', label: 'History' }, { value: 'archived', label: 'Archived' },
];
const priorityLabel: Record<TaskPriority, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' };
const priorityTone: Record<TaskPriority, string> = { LOW: 'low', MEDIUM: 'medium', HIGH: 'high' };

function formatDeadline(date: string): string {
  const value = new Date(`${date}T12:00:00.000Z`);
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: timezone }).format(value);
}
function formatOutcomeTime(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' }).format(new Date(value)); }

function TaskForm({ task, categories, onClose, onSaved }: { task?: TaskRecord; categories: TaskCategory[]; onClose: () => void; onSaved: (input: TaskInput) => Promise<void> }) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'MEDIUM');
  const [categoryId, setCategoryId] = useState(task?.category?.id ?? '');
  const [deadlineDate, setDeadlineDate] = useState(task?.deadlineDate ?? '');
  const [scheduledDate, setScheduledDate] = useState(task?.scheduledDate ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) { setError('Enter a task title.'); return; }
    setError(''); setSaving(true);
    try {
      await onSaved({ title: cleanTitle, description: description.trim() || null, priority, categoryId: categoryId || null, scheduledDate: scheduledDate || null, deadlineDate: deadlineDate || null });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The task could not be saved.');
    } finally { setSaving(false); }
  }

  return <Modal open title={task ? 'Edit task' : 'New task'} onClose={onClose}>
    <form className="task-form" onSubmit={submit}>
      {error && <Alert title="Task not saved" tone="error">{error}</Alert>}
      <Input label="Title" autoFocus required maxLength={240} value={title} onChange={(event) => setTitle(event.target.value)} error={title.length > 240 ? 'Use 240 characters or fewer.' : undefined} />
      <Textarea label="Description" rows={4} maxLength={10000} value={description} onChange={(event) => setDescription(event.target.value)} hint="Optional details to help you remember." />
      <div className="task-form__row">
        <Select label="Priority" value={priority} onChange={(event) => setPriority(event.target.value as TaskPriority)}>
          <option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option>
        </Select>
        <Select label="Category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">No category</option>{categories.filter((category) => category.active).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </Select>
      </div>
      <div className="task-form__row"><Input label="Planned date" type="date" value={scheduledDate} onChange={(event) => setScheduledDate(event.target.value)} /><Input label="Deadline" type="date" value={deadlineDate} onChange={(event) => setDeadlineDate(event.target.value)} hint="Sri Lanka time." /></div>
      <div className="task-form__actions"><Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button><Button type="submit" variant="primary" loading={saving}>{task ? 'Save changes' : 'Create task'}</Button></div>
    </form>
  </Modal>;
}

function CategoryManager({ categories, suggestions, onClose }: { categories: TaskCategory[]; suggestions: string[]; onClose: () => void }) {
  const create = useCreateCategory(); const update = useUpdateCategory(); const deactivate = useDeactivateCategory();
  const [name, setName] = useState(''); const [error, setError] = useState('');
  const busy = create.isPending || update.isPending || deactivate.isPending;
  async function addCategory(categoryName: string) {
    if (busy) return;
    setError('');
    try { await create.mutateAsync({ name: categoryName }); setName(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Category could not be added.'); }
  }
  return <Modal open title="Manage categories" onClose={onClose}>
    <div className="category-manager">
      {error && <Alert tone="error">{error}</Alert>}
      <form className="category-manager__new" onSubmit={(event) => { event.preventDefault(); void addCategory(name.trim()); }}>
        <Input label="New category" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="For example, Reading" />
        <Button type="submit" variant="secondary" disabled={!name.trim() || busy}>Add</Button>
      </form>
      {suggestions.length > 0 && <div className="category-manager__suggestions"><p>Starter ideas</p><div>{suggestions.map((suggestion) => <Button key={suggestion} type="button" variant="ghost" disabled={busy} onClick={() => void addCategory(suggestion)}><Plus size={14} />{suggestion}</Button>)}</div></div>}
      <ul className="category-manager__list">{categories.map((category) => <CategoryEditor key={category.id} category={category} busy={busy} onSave={(newName) => update.mutateAsync({ id: category.id, values: { name: newName } }).then(() => undefined)} onDeactivate={() => deactivate.mutateAsync(category.id)} />)}</ul>
      <div className="task-form__actions"><Button variant="secondary" onClick={onClose}>Done</Button></div>
    </div>
  </Modal>;
}

function CategoryEditor({ category, busy, onSave, onDeactivate }: { category: TaskCategory; busy: boolean; onSave: (name: string) => Promise<void>; onDeactivate: () => Promise<void> }) {
  const [name, setName] = useState(category.name); const [error, setError] = useState('');
  return <li className={`category-editor${category.active ? '' : ' is-inactive'}`}>
    <form onSubmit={(event) => { event.preventDefault(); void onSave(name.trim()).catch((reason) => setError(reason instanceof Error ? reason.message : 'Could not rename category.')); }}>
      <label className="sr-only" htmlFor={`category-${category.id}`}>Category name</label>
      <input id={`category-${category.id}`} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} disabled={busy || !category.active} />
      {name.trim() !== category.name && category.active && <Button type="submit" variant="ghost" disabled={busy || !name.trim()}>Save</Button>}
    </form>
    {category.active ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void onDeactivate().catch((reason) => setError(reason instanceof Error ? reason.message : 'Could not deactivate category.'))}>Deactivate</Button> : <Badge>Inactive</Badge>}
    {error && <span role="alert">{error}</span>}
  </li>;
}

function TaskActions({ task, onEdit, onStatus, onDelete, onRecover, onArchive, onRestore, onCorrect }: { task: TaskRecord; onEdit: () => void; onStatus: (status: TaskStatus) => void; onDelete: () => void; onRecover: () => void; onArchive: () => void; onRestore: () => void; onCorrect: () => void }) {
  function run(action: () => void, event: MouseEvent<HTMLButtonElement>) {
    const details = event.currentTarget.closest('details'); if (details) details.open = false; action();
  }
  return <details className="task-actions">
    <summary aria-label={`Actions for ${task.title}`}><Ellipsis size={18} aria-hidden="true" /></summary>
    <div className="task-actions__menu">
      {!task.archivedAt && <button type="button" onClick={(event) => run(onEdit, event)}>Edit</button>}
      {!task.archivedAt && task.status === 'PENDING' && <><button type="button" onClick={(event) => run(() => onStatus('COMPLETED'), event)}>Complete</button><button type="button" onClick={(event) => run(() => onStatus('MISSED'), event)}>Mark as missed</button><button type="button" onClick={(event) => run(() => onStatus('CANCELLED'), event)}>Cancel task</button></>}
      {!task.archivedAt && task.status === 'MISSED' && <button type="button" onClick={(event) => run(onRecover, event)}>Create recovery task</button>}
      {!task.archivedAt && (task.outcomes.length > 0 || task.legacyOutcome) && <button type="button" onClick={(event) => run(onCorrect, event)}>Correct recorded outcome</button>}
      {task.archivedAt ? <button type="button" onClick={(event) => run(onRestore, event)}>Restore from archive</button> : ['COMPLETED', 'MISSED', 'CANCELLED'].includes(task.status) && <button type="button" onClick={(event) => run(onArchive, event)}>Archive</button>}
      {!task.archivedAt && <button className="is-danger" type="button" onClick={(event) => run(onDelete, event)}>Delete permanently</button>}
    </div>
  </details>;
}

function TaskRow({ task, onEdit, onStatus, onDelete, onRecover, onArchive, onRestore, onCorrect }: { task: TaskRecord; onEdit: () => void; onStatus: (status: TaskStatus) => void; onDelete: () => void; onRecover: () => void; onArchive: () => void; onRestore: () => void; onCorrect: () => void }) {
  const state = task.status.toLowerCase();
  const checkboxLabel = task.status === 'PENDING' ? `Complete ${task.title}` : task.status === 'COMPLETED' ? `Completed task: ${task.title}` : `${task.status === 'MISSED' ? 'Missed' : 'Cancelled'} task: ${task.title}`;
  return <article className={`task-row task-row--${state}${task.overdue ? ' is-overdue' : ''}`}>
    <label className="task-row__check" aria-label={checkboxLabel}>
      <input type="checkbox" checked={task.status === 'COMPLETED'} disabled={task.status !== 'PENDING'} onChange={() => onStatus('COMPLETED')} />
      <span aria-hidden="true">{task.status === 'COMPLETED' && <Check size={14} />}</span>
    </label>
    <div className="task-row__main">
      <div className="task-row__title-line"><h3>{task.title}</h3>{task.overdue && <Badge tone="error">Overdue</Badge>}{task.status === 'MISSED' && <Badge tone="warning">Missed</Badge>}{task.status === 'CANCELLED' && <Badge>Cancelled</Badge>}</div>
      {task.description && <p className="task-row__description">{task.description}</p>}
      {task.recoveryOfTask && <p className="task-row__description">Recovery for <strong>{task.recoveryOfTask.title}</strong></p>}
      {task.recoveryAttempts.length > 0 && <p className="task-row__description">Recovery attempts: {task.recoveryAttempts.map((attempt) => `${attempt.title} (${attempt.status}${attempt.scheduledDate ? `, ${attempt.scheduledDate}` : ''})`).join('; ')}</p>}
      {task.legacyOutcome && <p className="task-row__description">Legacy outcome: this status predates recorded outcome history.</p>}
      {task.outcomes.length > 0 && <details className="task-row__history"><summary>Outcome history ({task.outcomes.length})</summary><ol>{task.outcomes.map((outcome) => <li key={outcome.id}>{outcome.status} · {outcome.legacySnapshot ? 'legacy outcome time unknown' : outcome.outcomeAt ? formatOutcomeTime(outcome.outcomeAt) : 'recorded time unavailable'}{outcome.correctsOutcomeId ? ' · correction' : ''}{outcome.notes ? ` · ${outcome.notes}` : ''}</li>)}</ol></details>}
      <div className="task-row__meta">
        {task.category && <span className="task-category" style={{ '--category-color': task.category.color ?? 'var(--color-task)' } as CSSProperties}>{task.category.name}</span>}
        {task.scheduledDate && <span>Planned {formatDeadline(task.scheduledDate)}</span>}
        <span className={`task-priority task-priority--${priorityTone[task.priority]}`}><span aria-hidden="true" />{priorityLabel[task.priority]}</span>
        {task.deadlineDate && <span className={`task-deadline${task.overdue ? ' is-overdue' : ''}`}><CircleAlert size={14} aria-hidden="true" />{formatDeadline(task.deadlineDate)}</span>}
        {task.legacyDeadlineDateUnknown && <span>Legacy deadline date cannot be verified</span>}
        {task.status === 'COMPLETED' && <Badge tone="success">Completed</Badge>}
      </div>
    </div>
    <TaskActions task={task} onEdit={onEdit} onStatus={onStatus} onDelete={onDelete} onRecover={onRecover} onArchive={onArchive} onRestore={onRestore} onCorrect={onCorrect} />
  </article>;
}

export function TasksPage() {
  const [view, setView] = useState<TaskView>('all');
  const [search, setSearch] = useState('');
  const [priority, setPriority] = useState<TaskPriority | ''>('');
  const [status, setStatus] = useState<TaskStatus | ''>('');
  const [categoryId, setCategoryId] = useState('');
  const [historyDate, setHistoryDate] = useState('');
  const [sortBy, setSortBy] = useState<TaskSort>('deadline');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<TaskRecord | undefined>();
  const [formOpen, setFormOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [deleting, setDeleting] = useState<TaskRecord | undefined>();
  const [recovering, setRecovering] = useState<TaskRecord | undefined>();
  const [correcting, setCorrecting] = useState<TaskRecord | undefined>();
  const [toast, setToast] = useState('');
  const deferredSearch = useDeferredValue(search);
  const filters: TaskFilters = { q: deferredSearch, view, status, priority, categoryId, date: historyDate, sortBy, sortOrder, page, pageSize: 20 };
  const tasks = useTasks(filters); const summary = useTaskSummary(); const categoriesQuery = useCategories(true);
  const create = useCreateTask(); const update = useUpdateTask(); const remove = useDeleteTask();
  const recover = useRecoverTask(); const archive = useArchiveTask(); const restore = useRestoreTask(); const correct = useCorrectTaskOutcome();
  const categories = categoriesQuery.data?.items ?? [];
  const activeCategories = categories.filter((category) => category.active);
  const list = tasks.data;

  function notify(message: string) { setToast(message); window.setTimeout(() => setToast(''), 3500); }
  async function saveTask(input: TaskInput) {
    if (editing) await update.mutateAsync({ id: editing.id, values: { ...input, expectedUpdatedAt: editing.updatedAt } });
    else await create.mutateAsync(input);
    notify(editing ? 'Task updated.' : 'Task created.');
  }
  async function changeStatus(task: TaskRecord, status: TaskStatus) {
    try { await update.mutateAsync({ id: task.id, values: { expectedUpdatedAt: task.updatedAt, status } }); notify(status === 'COMPLETED' ? 'Task completed.' : status === 'MISSED' ? 'Task marked missed.' : 'Task cancelled.'); }
    catch (error) { notify(error instanceof Error ? error.message : 'Task could not be updated.'); }
  }
  async function confirmDelete() {
    if (!deleting || remove.isPending) return;
    try { await remove.mutateAsync(deleting); setDeleting(undefined); notify('Task deleted.'); }
    catch (error) { setDeleting(undefined); notify(error instanceof Error ? error.message : 'Task could not be deleted.'); }
  }
  async function confirmRecovery() {
    if (!recovering || recover.isPending) return;
    const planned = window.prompt('New planned date in Sri Lanka time (YYYY-MM-DD), or leave blank:', '');
    if (planned === null) return;
    const deadline = window.prompt('New deadline date in Sri Lanka time (YYYY-MM-DD), or leave blank:', planned);
    if (deadline === null) return;
    try { await recover.mutateAsync({ task: recovering, values: { scheduledDate: planned.trim() || null, deadlineDate: deadline.trim() || null } }); setRecovering(undefined); notify('Linked recovery task created. The original remains missed.'); }
    catch (error) { notify(error instanceof Error ? error.message : 'Recovery task could not be created.'); }
  }
  async function confirmCorrection() {
    if (!correcting || correct.isPending) return;
    const next = window.prompt('Correct outcome to PENDING, COMPLETED, MISSED, or CANCELLED:', correcting.status);
    if (!next) return;
    const status = next.trim().toUpperCase() as TaskStatus | 'PENDING';
    if (!['PENDING', 'COMPLETED', 'MISSED', 'CANCELLED'].includes(status)) { notify('Choose one of the listed outcomes.'); return; }
    if (!window.confirm(`Append a correction changing the effective outcome to ${status}? The original history will remain.`)) return;
    try { await correct.mutateAsync({ task: correcting, status, notes: null }); setCorrecting(undefined); notify('Outcome correction recorded.'); }
    catch (error) { notify(error instanceof Error ? error.message : 'Outcome could not be corrected.'); }
  }

  return <div className="tasks-page">
    <PageHeader title="My Tasks" description="A calm place to keep track of what matters." actions={<Button variant="primary" onClick={() => { setEditing(undefined); setFormOpen(true); }}><Plus size={17} />New task</Button>} />

    <section className="task-summary" aria-label="Task summary">
      {summary.isPending ? <>{['Pending', 'Completed', 'Overdue', 'Due today'].map((label) => <Card key={label} className="task-summary__loading"><Skeleton label={`Loading ${label.toLowerCase()} task count`} /></Card>)}</> : summary.isError ? <Card className="task-summary__error"><p>Task summary is unavailable.</p><Button variant="ghost" onClick={() => void summary.refetch()}>Retry</Button></Card> : <>
        <StatCard label="Pending" value={String(summary.data.summary.pending)} detail="Still to do" icon={<ListTodo size={17} />} accent="tasks" />
        <StatCard label="Completed" value={String(summary.data.summary.completed)} detail="Finished tasks" icon={<CheckSquare size={17} />} accent="success" />
        <StatCard label="Overdue" value={String(summary.data.summary.overdue)} detail="Pending past deadline" icon={<CircleAlert size={17} />} accent="error" />
        <StatCard label="Due today" value={String(summary.data.summary.dueToday)} detail="Pending by today" icon={<Check size={17} />} accent="water" />
      </>}
    </section>

    <Card className="task-workspace">
      <div className="task-toolbar">
        <Tabs tabs={views} value={view} label="Task views" onChange={(value) => { setView(value as TaskView); setPage(1); }} />
        <div className="task-filters">
          <label className="task-search"><Search size={17} aria-hidden="true" /><span className="sr-only">Search tasks</span><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search tasks" /></label>
          <Select label="Priority filter" value={priority} onChange={(event) => { setPriority(event.target.value as TaskPriority | ''); setPage(1); }}><option value="">Any priority</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></Select>
          <Select label="Status filter" value={status} onChange={(event) => { setStatus(event.target.value as TaskStatus | ''); setPage(1); }}><option value="">Any status</option><option value="PENDING">Pending</option><option value="COMPLETED">Completed</option><option value="MISSED">Missed</option><option value="CANCELLED">Cancelled</option></Select>
          <Select label="Category filter" value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setPage(1); }}><option value="">Any category</option>{activeCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</Select>
          <Input label="Historical date" type="date" value={historyDate} onChange={(event) => { setHistoryDate(event.target.value); if (event.target.value) setView('all'); setPage(1); }} />
          <Select label="Sort tasks" value={sortBy} onChange={(event) => setSortBy(event.target.value as TaskSort)}><option value="deadline">Deadline</option><option value="priority">Priority</option><option value="createdAt">Date created</option><option value="updatedAt">Recently updated</option></Select>
          <Button variant="ghost" onClick={() => setSortOrder((order) => order === 'asc' ? 'desc' : 'asc')} aria-label={`Sort ${sortOrder === 'asc' ? 'descending' : 'ascending'}`}>{sortOrder === 'asc' ? '↑' : '↓'}</Button>
          <Button variant="secondary" onClick={() => setCategoriesOpen(true)}>Manage categories</Button>
        </div>
      </div>

      {tasks.isPending && <div className="task-list task-list--loading" aria-label="Loading tasks">{Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="task-row-skeleton" label="Loading task" />)}</div>}
      {tasks.isError && <ErrorState title="Tasks could not be loaded" description="Check your connection and try again." onRetry={() => void tasks.refetch()} />}
      {tasks.isSuccess && list && <>
        {list.items.length > 0 ? <div className="task-list" aria-label="Tasks">{list.items.map((task) => <TaskRow key={task.id} task={task} onEdit={() => { setEditing(task); setFormOpen(true); }} onStatus={(status) => void changeStatus(task, status)} onDelete={() => setDeleting(task)} onRecover={() => setRecovering(task)} onArchive={() => void archive.mutateAsync(task).then(() => notify('Task archived.')).catch((error) => notify(error.message))} onRestore={() => void restore.mutateAsync(task).then(() => notify('Task restored.')).catch((error) => notify(error.message))} onCorrect={() => setCorrecting(task)} />)}</div>
          : <EmptyState icon={<CheckSquare size={22} />} title={deferredSearch || priority || status || categoryId || view !== 'all' ? 'No matching tasks' : 'Your list is clear'} description={deferredSearch || priority || status || categoryId || view !== 'all' ? 'Try adjusting the search or filters.' : 'Create a task when something comes to mind.'} />}
        {list.totalPages > 1 && <nav className="task-pagination" aria-label="Task pages"><span>{list.total} tasks · Page {list.page} of {list.totalPages}</span><div><Button variant="ghost" disabled={page <= 1 || tasks.isFetching} onClick={() => setPage((value) => value - 1)}>Previous</Button><Button variant="ghost" disabled={page >= list.totalPages || tasks.isFetching} onClick={() => setPage((value) => value + 1)}>Next</Button></div></nav>}
      </>}
      {tasks.isFetching && tasks.isSuccess && <span className="sr-only" role="status">Refreshing tasks</span>}
    </Card>

    {formOpen && <TaskForm task={editing} categories={categories} onClose={() => setFormOpen(false)} onSaved={saveTask} />}
    {categoriesOpen && <CategoryManager categories={categories} suggestions={categoriesQuery.data?.suggested.filter((name) => !categories.some((category) => category.name.toLocaleLowerCase() === name.toLocaleLowerCase())) ?? []} onClose={() => setCategoriesOpen(false)} />}
    <ConfirmDialog open={!!deleting} title="Delete this task?" description={deleting ? `“${deleting.title}” will be permanently removed.` : ''} confirmLabel={remove.isPending ? 'Deleting…' : 'Delete task'} danger onClose={() => { if (!remove.isPending) setDeleting(undefined); }} onConfirm={() => void confirmDelete()} />
    <ConfirmDialog open={!!recovering} title="Create recovery task?" description={recovering ? `A new task will link back to “${recovering.title}”. The original remains missed.` : ''} confirmLabel={recover.isPending ? 'Creating…' : 'Choose dates'} onClose={() => { if (!recover.isPending) setRecovering(undefined); }} onConfirm={() => void confirmRecovery()} />
    <ConfirmDialog open={!!correcting} title="Correct recorded outcome?" description="This appends a correction and preserves the existing history." confirmLabel={correct.isPending ? 'Saving…' : 'Choose correction'} onClose={() => { if (!correct.isPending) setCorrecting(undefined); }} onConfirm={() => void confirmCorrection()} />
    {toast && <Toast message={toast} onDismiss={() => setToast('')} />}
  </div>;
}
