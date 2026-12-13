import { apiRequest } from '../../services/api';

export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH';
export type TaskStatus = 'PENDING' | 'COMPLETED' | 'MISSED' | 'CANCELLED';
export type TaskView = 'all' | 'today' | 'upcoming' | 'overdue' | 'completed' | 'missed' | 'history' | 'archived';
export type TaskSort = 'deadline' | 'priority' | 'createdAt' | 'updatedAt';

export interface TaskCategory { id: string; name: string; color: string | null; active: boolean; sortOrder: number; createdAt: string; }
export interface TaskRecord {
  id: string; title: string; description: string | null; priority: TaskPriority; status: TaskStatus;
  category: TaskCategory | null; scheduledDate: string | null; deadlineDate: string | null; legacyDeadlineAt: string | null; legacyDeadlineDateUnknown: boolean;
  archivedAt: string | null; recoveryOfTask: { id: string; title: string; status: TaskStatus } | null;
  recoveryAttempts: Array<{ id: string; title: string; status: TaskStatus; scheduledDate: string | null; archivedAt: string | null }>;
  outcomes: TaskOutcome[]; legacyOutcome: boolean;
  createdAt: string; updatedAt: string; completedAt: string | null; overdue: boolean;
}
export interface TaskOutcome { id: string; status: TaskStatus | 'PENDING'; titleSnapshot: string; scheduledDate: string | null; deadlineSnapshot: string | null; outcomeAt: string | null; completedAt: string | null; notes: string | null; createdAt: string; correctsOutcomeId: string | null; legacySnapshot?: boolean; }
export interface TaskFilters {
  q: string; view: TaskView; status: TaskStatus | ''; priority: TaskPriority | ''; categoryId: string; date: string;
  sortBy: TaskSort; sortOrder: 'asc' | 'desc'; page: number; pageSize: number;
}
export interface TaskPage { items: TaskRecord[]; page: number; pageSize: number; total: number; totalPages: number; }
export interface TaskSummary { total: number; pending: number; completed: number; missed: number; cancelled: number; overdue: number; dueToday: number; upcoming: number; }
export interface CategoryList { items: TaskCategory[]; suggested: string[]; }
export interface TaskInput { title: string; description: string | null; priority: TaskPriority; categoryId: string | null; scheduledDate: string | null; deadlineDate: string | null; }

function queryString(filters: TaskFilters): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== '' && value !== undefined && value !== null) params.set(key, String(value));
  return params.toString();
}

export async function fetchTasks(filters: TaskFilters, signal?: AbortSignal): Promise<TaskPage> {
  return apiRequest<TaskPage>(`/tasks?${queryString(filters)}`, { signal });
}
export async function fetchTaskSummary(signal?: AbortSignal): Promise<{ summary: TaskSummary }> {
  return apiRequest('/tasks/summary', { signal });
}
export async function fetchCategories(includeInactive = false, signal?: AbortSignal): Promise<CategoryList> {
  return apiRequest(`/categories?includeInactive=${includeInactive}`, { signal });
}
export async function createTask(input: TaskInput): Promise<{ task: TaskRecord }> {
  return apiRequest('/tasks', { method: 'POST', body: JSON.stringify(input) });
}
export async function updateTask(id: string, values: Partial<TaskInput> & { status?: TaskStatus; outcomeNotes?: string | null; expectedUpdatedAt: string }): Promise<{ task: TaskRecord }> {
  return apiRequest(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(values) });
}
export async function removeTask(task: TaskRecord): Promise<void> {
  return apiRequest(`/tasks/${task.id}`, { method: 'DELETE', body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, confirm: true }) });
}
export async function recoverTask(task: TaskRecord, values: { scheduledDate: string | null; deadlineDate: string | null }): Promise<{ task: TaskRecord; original: TaskRecord }> {
  return apiRequest(`/tasks/${task.id}/recover`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, confirm: true, ...values }) });
}
export async function archiveTask(task: TaskRecord): Promise<{ task: TaskRecord }> {
  return apiRequest(`/tasks/${task.id}/archive`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: task.updatedAt }) });
}
export async function restoreTask(task: TaskRecord): Promise<{ task: TaskRecord }> {
  return apiRequest(`/tasks/${task.id}/restore`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: task.updatedAt }) });
}
export async function correctTaskOutcome(task: TaskRecord, status: TaskStatus | 'PENDING', notes: string | null): Promise<{ task: TaskRecord }> {
  return apiRequest(`/tasks/${task.id}/outcomes/correct`, { method: 'POST', body: JSON.stringify({
    expectedUpdatedAt: task.updatedAt, expectedOutcomeId: task.outcomes[0]?.id ?? null, status, notes, confirm: true,
  }) });
}
export async function createCategory(input: { name: string; color?: string }): Promise<{ category: TaskCategory }> {
  return apiRequest('/categories', { method: 'POST', body: JSON.stringify(input) });
}
export async function updateCategory(id: string, input: { name?: string; color?: string | null; active?: boolean }): Promise<{ category: TaskCategory }> {
  return apiRequest(`/categories/${id}`, { method: 'PATCH', body: JSON.stringify(input) });
}
export async function deactivateCategory(id: string): Promise<void> {
  return apiRequest(`/categories/${id}`, { method: 'DELETE' });
}
