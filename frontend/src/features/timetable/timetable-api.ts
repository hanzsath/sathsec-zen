import { apiRequest } from '../../services/api';
import { fetchCategories, type TaskCategory } from '../tasks/task-api';

export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const WEEKDAYS: Array<{ value: IsoWeekday; label: string; short: string }> = [
  { value: 1, label: 'Monday', short: 'Mon' }, { value: 2, label: 'Tuesday', short: 'Tue' },
  { value: 3, label: 'Wednesday', short: 'Wed' }, { value: 4, label: 'Thursday', short: 'Thu' },
  { value: 5, label: 'Friday', short: 'Fri' }, { value: 6, label: 'Saturday', short: 'Sat' },
  { value: 7, label: 'Sunday', short: 'Sun' },
];
export const ACTIVITY_COLORS = ['#A78BFA', '#818CF8', '#34D399', '#38BDF8', '#FBBF24', '#F87171', '#F472B6', '#94A3B8'] as const;
export type ActivityColor = typeof ACTIVITY_COLORS[number];

export type ActivityCategory = Pick<TaskCategory, 'id' | 'name' | 'color' | 'active' | 'sortOrder'>;
export interface Activity {
  id: string; versionId: string; title: string; description: string | null; weekdays: IsoWeekday[];
  startTime: string; endTime: string; category: ActivityCategory | null; color: ActivityColor;
  enabled: boolean; archived?: boolean; effectiveStart: string; effectiveEnd: string | null; createdAt: string; updatedAt: string;
}
export interface Occurrence extends Activity { date: string; }
export interface ScheduleDay { date: string; weekday: IsoWeekday; activities: Occurrence[]; }
export interface TimetableResponse {
  view: 'day' | 'week'; timezone: string; date: string; weekStart?: string; weekEnd?: string;
  activities: Activity[]; day?: ScheduleDay; days?: ScheduleDay[];
}
export interface TimetableSummary {
  date: string; timezone: string; activitiesToday: number; activitiesThisWeek: number; scheduledMinutesToday: number;
  scheduledMinutesWeek: number; scheduledHoursToday: number; scheduledHoursWeek: number;
}
export interface CurrentAndNext {
  timezone: string; date: string; localTime: string; current: Occurrence | null;
  next: { activity: Occurrence; date: string } | null;
}
export interface ExecutionOccurrence {
  id: string | null; routineId: string; versionId: string; occurrenceDate: string; scheduledDate: string; title: string;
  legacyTitleFallback: boolean; startTime: string; endTime: string; plannedMinutes: number; status: 'PENDING' | 'COMPLETED' | 'MISSED' | 'SKIPPED' | 'CANCELLED';
  recorded: boolean; actualStartAt: string | null; actualEndAt: string | null; actualMinutes: number | null;
  outcomeRecordedAt: string | null; notes: string | null; updatedAt: string | null; elapsedUnrecorded: boolean; exceptionCancelled?: boolean;
}
export interface DailyExecution { date: string; timezone: string; activities: ExecutionOccurrence[]; }
export interface ActivityInput {
  title: string; description: string | null; weekdays: IsoWeekday[]; startTime: string; endTime: string;
  categoryId: string | null; color: ActivityColor; enabled: boolean;
}
export type ActivityFilters = { view: 'week' | 'day'; date: string; categoryId?: string };

function params(values: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
  return query.toString();
}

export async function fetchTimetable(filters: ActivityFilters, signal?: AbortSignal) {
  return apiRequest<TimetableResponse>(`/timetable?${params({ view: filters.view, date: filters.date, categoryId: filters.categoryId })}`, { signal });
}
export async function fetchTimetableSummary(date: string, categoryId?: string, signal?: AbortSignal) {
  return apiRequest<{ summary: TimetableSummary }>(`/timetable/summary?${params({ date, categoryId })}`, { signal });
}
export async function fetchCurrentAndNext(signal?: AbortSignal) {
  return apiRequest<CurrentAndNext>('/timetable/current', { signal });
}
export async function fetchDailyExecution(date: string, signal?: AbortSignal) {
  return apiRequest<DailyExecution>(`/timetable/execution?${params({ date })}`, { signal });
}
export async function recordExecution(input: { versionId: string; occurrenceDate: string; scheduledDate: string; startTime: string; endTime: string; status: 'COMPLETED' | 'MISSED' | 'SKIPPED'; actualStartAt?: string | null; actualEndAt?: string | null; notes?: string | null }) {
  return apiRequest<{ occurrence: ExecutionOccurrence }>('/timetable/occurrences', { method: 'POST', body: JSON.stringify(input) });
}
export async function updateExecution(id: string, values: { expectedUpdatedAt: string; status: 'COMPLETED' | 'MISSED' | 'SKIPPED'; actualStartAt?: string | null; actualEndAt?: string | null; notes?: string | null; confirmCorrection: boolean }) {
  return apiRequest<{ occurrence: ExecutionOccurrence }>(`/timetable/occurrences/${id}`, { method: 'PATCH', body: JSON.stringify(values) });
}
export async function fetchActivity(id: string, signal?: AbortSignal) {
  return apiRequest<{ activity: Activity }>(`/timetable/${id}`, { signal });
}
export async function fetchActivityCategories(signal?: AbortSignal) {
  return fetchCategories(false, signal);
}
export async function createActivity(input: ActivityInput) {
  return apiRequest<{ activity: Activity }>('/timetable', { method: 'POST', body: JSON.stringify(input) });
}
export async function updateActivity(id: string, values: Partial<ActivityInput> & { expectedUpdatedAt: string }) {
  return apiRequest<{ activity: Activity }>(`/timetable/${id}`, { method: 'PATCH', body: JSON.stringify(values) });
}
export async function removeActivity(activity: Activity) {
  return apiRequest<void>(`/timetable/${activity.id}`, { method: 'DELETE', body: JSON.stringify({ expectedUpdatedAt: activity.updatedAt }) });
}
