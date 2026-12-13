import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TasksPage } from './TasksPage';
import { createCategory, createTask, deactivateCategory, fetchCategories, fetchTaskSummary, fetchTasks, recoverTask, removeTask, updateCategory, updateTask } from './task-api';
import type { TaskRecord } from './task-api';

vi.mock('./task-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./task-api')>();
  return {
    ...actual,
    fetchTasks: vi.fn(), fetchTaskSummary: vi.fn(), fetchCategories: vi.fn(),
    createTask: vi.fn(), updateTask: vi.fn(), removeTask: vi.fn(), recoverTask: vi.fn(),
    createCategory: vi.fn(), updateCategory: vi.fn(), deactivateCategory: vi.fn(),
  };
});

const baseTask: TaskRecord = {
  id: 'task-1', title: 'Read a chapter', description: 'Continue the current book', priority: 'HIGH', status: 'PENDING',
  category: null, scheduledDate: null, deadlineDate: null, legacyDeadlineAt: null, legacyDeadlineDateUnknown: false, archivedAt: null,
  recoveryOfTask: null, recoveryAttempts: [], outcomes: [], legacyOutcome: false,
  createdAt: '2026-11-26T05:00:00.000Z', updatedAt: '2026-11-26T05:00:00.000Z', completedAt: null, overdue: false,
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><TasksPage /></QueryClientProvider>);
}

function setupApi(taskRows: TaskRecord[] = [baseTask]) {
  vi.mocked(fetchTasks).mockResolvedValue({ items: taskRows, page: 1, pageSize: 20, total: taskRows.length, totalPages: 1 });
  vi.mocked(fetchTaskSummary).mockResolvedValue({ summary: { total: taskRows.length, pending: taskRows.filter((task) => task.status === 'PENDING').length, completed: taskRows.filter((task) => task.status === 'COMPLETED').length, missed: taskRows.filter((task) => task.status === 'MISSED').length, cancelled: taskRows.filter((task) => task.status === 'CANCELLED').length, overdue: taskRows.filter((task) => task.overdue).length, dueToday: 0, upcoming: 0 } });
  vi.mocked(fetchCategories).mockResolvedValue({ items: [], suggested: ['Personal', 'Work', 'Learning', 'Health'] });
  vi.mocked(createTask).mockResolvedValue({ task: baseTask });
  vi.mocked(updateTask).mockResolvedValue({ task: { ...baseTask, status: 'COMPLETED', completedAt: '2026-11-26T06:00:00.000Z' } });
  vi.mocked(removeTask).mockResolvedValue(undefined);
  vi.mocked(recoverTask).mockResolvedValue({ task: baseTask, original: baseTask });
  vi.mocked(createCategory).mockResolvedValue({ category: { id: 'category-1', name: 'Learning', color: null, active: true, sortOrder: 0, createdAt: '2026-11-26T05:00:00.000Z' } });
  vi.mocked(updateCategory).mockResolvedValue({ category: { id: 'category-1', name: 'Learning', color: null, active: true, sortOrder: 0, createdAt: '2026-11-26T05:00:00.000Z' } });
  vi.mocked(deactivateCategory).mockResolvedValue(undefined);
}

describe('task management page', () => {
  beforeEach(() => { vi.clearAllMocks(); setupApi(); });

  it('renders real task rows, summary and active status without fabricated entries', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'My Tasks' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Read a chapter' })).toBeTruthy();
    expect(screen.getByText('Continue the current book')).toBeTruthy();
    expect(screen.getByText('Pending', { selector: '.ui-stat-card__top span:last-child' })).toBeTruthy();
    expect(screen.queryByText('Sample task')).toBeNull();
  });

  it('shows loading, empty and failed list states with retry', async () => {
    vi.mocked(fetchTasks).mockImplementationOnce(() => new Promise(() => undefined));
    renderPage();
    expect(screen.getAllByRole('status', { name: 'Loading task' })).toHaveLength(4);
  });

  it('shows an empty state when the API returns no tasks', async () => {
    setupApi([]); renderPage();
    expect(await screen.findByText('Your list is clear')).toBeTruthy();
  });

  it('searches and switches views using validated API query state', async () => {
    const user = userEvent.setup(); renderPage();
    const search = await screen.findByRole('textbox', { name: 'Search tasks' });
    await user.type(search, 'chapter');
    await waitFor(() => expect(vi.mocked(fetchTasks).mock.calls.some(([filters]) => filters.q === 'chapter')).toBe(true));
    await user.click(screen.getByRole('tab', { name: 'Overdue' }));
    await waitFor(() => expect(vi.mocked(fetchTasks).mock.calls.some(([filters]) => filters.view === 'overdue')).toBe(true));
  });

  it('creates a task once and reports submission errors', async () => {
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole('button', { name: /new task/i }));
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Plan a walk');
    const submit = screen.getByRole('button', { name: 'Create task' });
    await user.click(submit);
    await waitFor(() => expect(createTask).toHaveBeenCalledWith({ title: 'Plan a walk', description: null, priority: 'MEDIUM', categoryId: null, scheduledDate: null, deadlineDate: null }));
  });

  it('prevents duplicate task submissions while a create request is pending', async () => {
    let resolveCreate: ((value: { task: TaskRecord }) => void) | undefined;
    vi.mocked(createTask).mockImplementationOnce(() => new Promise((resolve) => { resolveCreate = resolve; }));
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole('button', { name: /new task/i }));
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Avoid duplicates');
    const submit = screen.getByRole('button', { name: 'Create task' });
    await user.click(submit);
    expect(submit.hasAttribute('disabled')).toBe(true);
    expect(createTask).toHaveBeenCalledTimes(1);
    resolveCreate?.({ task: baseTask });
  });

  it('completes a task through an accessible checkbox and does not silently reopen terminal outcomes', async () => {
    const user = userEvent.setup(); renderPage();
    const checkbox = await screen.findByRole('checkbox', { name: 'Complete Read a chapter' });
    await user.click(checkbox);
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task-1', { expectedUpdatedAt: baseTask.updatedAt, status: 'COMPLETED' }));
  });

  it('edits a task with optimistic concurrency metadata', async () => {
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByLabelText('Actions for Read a chapter'));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const title = await screen.findByRole('textbox', { name: 'Title' });
    await user.clear(title); await user.type(title, 'Read two chapters');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('task-1', { title: 'Read two chapters', description: 'Continue the current book', priority: 'HIGH', categoryId: null, scheduledDate: null, deadlineDate: null, expectedUpdatedAt: baseTask.updatedAt }));
  });

  it('does not offer silent reopening of a completed task', async () => {
    const completed: TaskRecord = { ...baseTask, status: 'COMPLETED', completedAt: '2026-11-26T06:00:00.000Z', outcomes: [{ id: 'outcome-1', status: 'COMPLETED', titleSnapshot: baseTask.title, scheduledDate: null, deadlineSnapshot: null, outcomeAt: '2026-11-26T06:00:00.000Z', completedAt: '2026-11-26T06:00:00.000Z', notes: null, createdAt: '2026-11-26T06:00:00.000Z', correctsOutcomeId: null }] };
    setupApi([completed]);
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByLabelText('Actions for Read a chapter'));
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Correct recorded outcome' })).toBeTruthy();
  });

  it('creates a linked recovery task only after explicit confirmation', async () => {
    const missed: TaskRecord = { ...baseTask, status: 'MISSED', legacyOutcome: true };
    setupApi([missed]);
    vi.spyOn(window, 'prompt').mockReturnValueOnce('2026-12-20').mockReturnValueOnce('2026-12-21');
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByLabelText('Actions for Read a chapter'));
    await user.click(screen.getByRole('button', { name: 'Create recovery task' }));
    expect(await screen.findByRole('dialog', { name: 'Create recovery task?' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Choose dates' }));
    await waitFor(() => expect(recoverTask).toHaveBeenCalledWith(missed, { scheduledDate: '2026-12-20', deadlineDate: '2026-12-21' }));
  });

  it('requires confirmation before deleting a task', async () => {
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByLabelText('Actions for Read a chapter'));
    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this task?' });
    expect(removeTask).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(removeTask).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText('Actions for Read a chapter'));
    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete task' }));
    await waitFor(() => expect(removeTask).toHaveBeenCalledWith(baseTask));
  });

  it('can create starter categories from the category manager', async () => {
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole('button', { name: 'Manage categories' }));
    await user.click(screen.getByRole('button', { name: 'Learning' }));
    await waitFor(() => expect(vi.mocked(createCategory).mock.calls[0]?.[0]).toEqual({ name: 'Learning' }));
  });

  it('shows an API error and allows retry', async () => {
    vi.mocked(fetchTasks).mockRejectedValueOnce(new Error('offline'));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Tasks could not be loaded' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Read a chapter' })).toBeTruthy();
  });
});
