import { apiRequest } from '../../services/api';
import { isoFromLocalDateTime } from '../water/water-api';

export type SleepEntryType = 'MAIN' | 'NAP';
export type SleepQuality = 'POOR' | 'FAIR' | 'GOOD' | 'GREAT';
export interface SleepEntry { id: string; type: SleepEntryType; bedtime: string; wakeTime: string; awakeMinutes: number | null; quality: SleepQuality | null; notes: string | null; createdAt: string; updatedAt: string; localWakeDate: string; elapsedMinutes: number; durationMinutes: number; estimated: boolean; }
export interface SleepOverview { date: string; timezone: string; today: { date: string; entries: SleepEntry[]; hasRecords: boolean; overlapCount: number; totalMinutes: number; mainMinutes: number; napMinutes: number; goal: { minutes: number; effectiveDate: string | null; source: string }; progressPercent: number | null }; lastMain: SleepEntry | null; latestQuality: SleepQuality | null; goalMinutes: number; history: Array<{ date: string; mainMinutes: number; napMinutes: number; totalMinutes: number; hasRecords: boolean; overlapCount: number }>; entries: SleepEntry[]; weeklyAverageMinutes: number | null; recordedDays: number; }
export interface SleepInput { type: SleepEntryType; bedtime: string; wakeTime: string; awakeMinutes: number | null; quality: SleepQuality | null; notes: string | null; }

export function localDateTimeAt(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}
export const sleepApi = {
  overview: (signal?: AbortSignal) => apiRequest<SleepOverview>('/sleep/overview', { signal }),
  day: (date: string, signal?: AbortSignal) => apiRequest<SleepOverview['today'] & { timezone: string }>(`/sleep?date=${encodeURIComponent(date)}`, { signal }),
  create: (input: Omit<SleepInput, 'bedtime' | 'wakeTime'> & { bedtime: string; wakeTime: string }) => apiRequest<{ entry: SleepEntry }>('/sleep', { method: 'POST', body: JSON.stringify(input) }),
  update: (entry: SleepEntry, input: Partial<Omit<SleepInput, 'bedtime' | 'wakeTime'>> & { bedtime?: string; wakeTime?: string }) => apiRequest<{ entry: SleepEntry }>(`/sleep/${entry.id}`, { method: 'PATCH', body: JSON.stringify({ ...input, expectedUpdatedAt: entry.updatedAt }) }),
  remove: (entry: SleepEntry) => apiRequest<void>(`/sleep/${entry.id}`, { method: 'DELETE', body: JSON.stringify({ expectedUpdatedAt: entry.updatedAt, confirm: true }) }),
  setGoal: (goalMinutes: number) => apiRequest<SleepOverview['today']>('/sleep/goals/today', { method: 'POST', body: JSON.stringify({ goalMinutes }) }),
  localDateTimeToInstant: isoFromLocalDateTime,
};
