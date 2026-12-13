import { apiRequest } from '../../services/api';

export const WATER_TIMEZONE = 'Asia/Colombo';
export const QUICK_ADD_AMOUNTS_ML = [150, 250, 500] as const;
export const MAX_WATER_ENTRY_ML = 10_000;

export interface WaterEntry {
  id: string;
  amountMl: number;
  occurredAt: string;
  localDate: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface WaterGoal { id: string; amountMl: number; effectiveDate: string; revision: number; }
export interface WaterDay { date: string; timezone: string; entries: WaterEntry[]; totalMl: number; entryCount: number; goal: WaterGoal | null; progressPercent: number | null; remainingMl: number | null; noGoal: boolean; }
export interface WaterEntryInput { amountMl: number; occurredAt?: string; }
export interface WaterUpdateInput extends Partial<WaterEntryInput> { expectedUpdatedAt: string; }
export interface WaterUnresolved { entries: WaterEntry[]; nextCursor: string | null; }
export interface WaterGoalInput { effectiveDate: string; goalMl: number; expectedApplicableGoal: WaterGoal | null; confirmReplacement: boolean; }

export function localDateAt(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: WATER_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function localDateTimeAt(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: WATER_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

export function isoFromLocalDateTime(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error('Enter a valid local date and time.');
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const desired = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  const checkDate = new Date(Date.UTC(year!, month! - 1, day!));
  if (checkDate.getUTCFullYear() !== year || checkDate.getUTCMonth() !== month! - 1 || checkDate.getUTCDate() !== day || hour! > 23 || minute! > 59) {
    throw new Error('Enter a valid local date and time.');
  }
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: WATER_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let candidate = desired;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const values = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map((part) => [part.type, part.value]));
    const represented = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), Number(values.hour), Number(values.minute));
    const adjustment = desired - represented;
    candidate += adjustment;
    if (adjustment === 0) break;
  }
  if (localDateTimeAt(new Date(candidate)) !== value) throw new Error('That local time does not exist in Asia/Colombo.');
  return new Date(candidate).toISOString();
}

export async function fetchWaterDay(date: string, signal?: AbortSignal): Promise<WaterDay> {
  return apiRequest<WaterDay>(`/water?date=${encodeURIComponent(date)}`, { signal });
}
export async function fetchWaterUnresolved(cursor?: string, signal?: AbortSignal): Promise<WaterUnresolved> {
  return apiRequest<WaterUnresolved>(`/water/unresolved${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { signal });
}
export async function createWaterEntry(input: WaterEntryInput): Promise<{ entry: WaterEntry }> {
  return apiRequest('/water', { method: 'POST', body: JSON.stringify(input) });
}
export async function updateWaterEntry(id: string, input: WaterUpdateInput): Promise<{ entry: WaterEntry }> {
  return apiRequest(`/water/${id}`, { method: 'PATCH', body: JSON.stringify(input) });
}
export async function deleteWaterEntry(entry: WaterEntry): Promise<void> {
  return apiRequest(`/water/${entry.id}`, { method: 'DELETE', body: JSON.stringify({ expectedUpdatedAt: entry.updatedAt }) });
}
export async function setWaterGoal(input: WaterGoalInput): Promise<WaterDay> {
  const expectedApplicableGoal = input.expectedApplicableGoal
    ? { id: input.expectedApplicableGoal.id, effectiveDate: input.expectedApplicableGoal.effectiveDate, revision: input.expectedApplicableGoal.revision }
    : null;
  return apiRequest('/water/goals/today', { method: 'POST', body: JSON.stringify({ ...input, expectedApplicableGoal }) });
}
export async function attributeWaterEntry(entry: WaterEntry, confirmedLocalDate: string): Promise<{ entry: WaterEntry }> {
  return apiRequest(`/water/unresolved/${entry.id}/attribute`, {
    method: 'POST',
    body: JSON.stringify({ expectedUpdatedAt: entry.updatedAt, confirmedLocalDate, confirm: true }),
  });
}
