import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { archiveTask, correctTaskOutcome, createCategory, createTask, deactivateCategory, fetchCategories, fetchTaskSummary, fetchTasks, recoverTask, removeTask, restoreTask, updateCategory, updateTask, type TaskFilters, type TaskInput, type TaskRecord, type TaskStatus } from './task-api';

export const taskKeys = {
  all: ['tasks'] as const,
  list: (filters: TaskFilters) => ['tasks', 'list', filters] as const,
  summary: ['tasks', 'summary'] as const,
  categories: (includeInactive: boolean) => ['categories', includeInactive] as const,
};

export function useTasks(filters: TaskFilters) {
  return useQuery({ queryKey: taskKeys.list(filters), queryFn: ({ signal }) => fetchTasks(filters, signal), placeholderData: keepPreviousData });
}
export function useTaskSummary() {
  return useQuery({ queryKey: taskKeys.summary, queryFn: ({ signal }) => fetchTaskSummary(signal) });
}
export function useCategories(includeInactive = false) {
  return useQuery({ queryKey: taskKeys.categories(includeInactive), queryFn: ({ signal }) => fetchCategories(includeInactive, signal) });
}

function useRefreshTasks() {
  const client = useQueryClient();
  return () => Promise.all([
    client.invalidateQueries({ queryKey: taskKeys.all }),
    client.invalidateQueries({ queryKey: ['categories'] }),
  ]);
}

export function useCreateTask() {
  const refresh = useRefreshTasks();
  return useMutation({ mutationFn: (input: TaskInput) => createTask(input), onSuccess: refresh });
}
export function useUpdateTask() {
  const refresh = useRefreshTasks();
  return useMutation({ mutationFn: ({ id, values }: { id: string; values: Partial<TaskInput> & { status?: TaskStatus; expectedUpdatedAt: string } }) => updateTask(id, values), onSuccess: refresh });
}
export function useDeleteTask() {
  const refresh = useRefreshTasks();
  return useMutation({ mutationFn: (task: TaskRecord) => removeTask(task), onSuccess: refresh });
}
export function useRecoverTask() { const refresh = useRefreshTasks(); return useMutation({ mutationFn: ({ task, values }: { task: TaskRecord; values: { scheduledDate: string | null; deadlineDate: string | null } }) => recoverTask(task, values), onSuccess: refresh }); }
export function useArchiveTask() { const refresh = useRefreshTasks(); return useMutation({ mutationFn: archiveTask, onSuccess: refresh }); }
export function useRestoreTask() { const refresh = useRefreshTasks(); return useMutation({ mutationFn: restoreTask, onSuccess: refresh }); }
export function useCorrectTaskOutcome() { const refresh = useRefreshTasks(); return useMutation({ mutationFn: ({ task, status, notes }: { task: TaskRecord; status: TaskStatus | 'PENDING'; notes: string | null }) => correctTaskOutcome(task, status, notes), onSuccess: refresh }); }
export function useCreateCategory() {
  const refresh = useRefreshTasks();
  return useMutation({ mutationFn: createCategory, onSuccess: refresh });
}
export function useUpdateCategory() {
  const refresh = useRefreshTasks();
  return useMutation({ mutationFn: ({ id, values }: { id: string; values: { name?: string; color?: string | null; active?: boolean } }) => updateCategory(id, values), onSuccess: refresh });
}
export function useDeactivateCategory() {
  const refresh = useRefreshTasks();
  return useMutation({ mutationFn: deactivateCategory, onSuccess: refresh });
}
