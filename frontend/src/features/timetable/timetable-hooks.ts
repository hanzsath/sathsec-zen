import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createActivity, fetchActivityCategories, fetchCurrentAndNext, fetchDailyExecution, fetchTimetable, fetchTimetableSummary, recordExecution, removeActivity, updateActivity, updateExecution, type Activity, type ActivityFilters, type ActivityInput } from './timetable-api';

export const timetableKeys = {
  all: ['timetable'] as const,
  schedule: (filters: ActivityFilters) => ['timetable', 'schedule', filters] as const,
  summary: (date: string, categoryId?: string) => ['timetable', 'summary', date, categoryId] as const,
  current: ['timetable', 'current'] as const,
  execution: (date: string) => ['timetable', 'execution', date] as const,
  categories: ['categories', false] as const,
};

export function useTimetable(filters: ActivityFilters) {
  return useQuery({ queryKey: timetableKeys.schedule(filters), queryFn: ({ signal }) => fetchTimetable(filters, signal), placeholderData: keepPreviousData });
}
export function useTimetableSummary(date: string, categoryId?: string) {
  return useQuery({ queryKey: timetableKeys.summary(date, categoryId), queryFn: ({ signal }) => fetchTimetableSummary(date, categoryId, signal) });
}
export function useCurrentAndNext() {
  return useQuery({ queryKey: timetableKeys.current, queryFn: ({ signal }) => fetchCurrentAndNext(signal), refetchInterval: 30_000, staleTime: 15_000 });
}
export function useDailyExecution(date: string) {
  return useQuery({ queryKey: timetableKeys.execution(date), queryFn: ({ signal }) => fetchDailyExecution(date, signal) });
}
export function useActivityCategories() {
  return useQuery({ queryKey: timetableKeys.categories, queryFn: ({ signal }) => fetchActivityCategories(signal), staleTime: 60_000 });
}

function useRefreshTimetable() {
  const client = useQueryClient();
  return () => Promise.all([
    client.invalidateQueries({ queryKey: timetableKeys.all }),
    client.invalidateQueries({ queryKey: timetableKeys.current }),
    client.invalidateQueries({ queryKey: ['timetable', 'execution'] }),
  ]);
}
export function useRecordExecution() { const refresh = useRefreshTimetable(); return useMutation({ mutationFn: recordExecution, onSuccess: refresh }); }
export function useUpdateExecution() { const refresh = useRefreshTimetable(); return useMutation({ mutationFn: ({ id, values }: { id: string; values: Parameters<typeof updateExecution>[1] }) => updateExecution(id, values), onSuccess: refresh }); }
export function useCreateActivity() {
  const refresh = useRefreshTimetable();
  return useMutation({ mutationFn: (input: ActivityInput) => createActivity(input), onSuccess: refresh });
}
export function useUpdateActivity() {
  const refresh = useRefreshTimetable();
  return useMutation({ mutationFn: ({ id, values }: { id: string; values: Partial<ActivityInput> & { expectedUpdatedAt: string } }) => updateActivity(id, values), onSuccess: refresh });
}
export function useRemoveActivity() {
  const refresh = useRefreshTimetable();
  return useMutation({ mutationFn: (activity: Activity) => removeActivity(activity), onSuccess: refresh });
}
