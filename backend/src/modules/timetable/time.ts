import { localDateForInstant, localToday } from '../tasks/dates.js';
import {
  addCalendarDays,
  calendarDateLabel,
  calendarDateValue,
  isoWeekdayForCalendarDate,
  mondayOfCalendarWeek,
} from '../../shared/tracking-time.js';

export const WEEKDAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export type { IsoWeekday } from '../../shared/tracking-time.js';
import type { IsoWeekday } from '../../shared/tracking-time.js';

export function dbDate(value: string): Date {
  try {
    return calendarDateValue(value);
  } catch {
    throw new Error('Invalid local calendar date.');
  }
}

export function dateKey(value: Date): string {
  return calendarDateLabel(value);
}

export function addLocalDays(value: string, days: number): string {
  return addCalendarDays(value, days);
}

export function isoWeekdayForDate(value: string): IsoWeekday {
  return isoWeekdayForCalendarDate(value);
}

export function mondayOfWeek(value: string): string {
  return mondayOfCalendarWeek(value);
}

export function isoWeekdayForInstant(value: Date, timezone: string): IsoWeekday {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(value);
  const indexes: Record<string, IsoWeekday> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return indexes[weekday]!;
}

export function localTimeForInstant(value: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(value);
  const mapped = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${mapped.hour}:${mapped.minute}`;
}

export function localDateForNow(value: Date, timezone: string): string {
  return localToday(timezone, value);
}

export function toDatabaseWeekdays(weekdays: readonly IsoWeekday[]): number[] {
  return weekdays.map((weekday) => weekday === 7 ? 0 : weekday);
}

export function fromDatabaseWeekdays(weekdays: readonly number[]): IsoWeekday[] {
  return weekdays.map((weekday) => (weekday === 0 ? 7 : weekday) as IsoWeekday).sort((a, b) => a - b);
}

export function toDatabaseTime(value: string): Date {
  return new Date(`1970-01-01T${value}:00.000Z`);
}

export function fromDatabaseTime(value: Date): string {
  return `${String(value.getUTCHours()).padStart(2, '0')}:${String(value.getUTCMinutes()).padStart(2, '0')}`;
}

export function minutesBetween(start: string, end: string): number {
  const [startHour, startMinute] = start.split(':').map(Number);
  const [endHour, endMinute] = end.split(':').map(Number);
  return (endHour! * 60 + endMinute!) - (startHour! * 60 + startMinute!);
}

export function dateInRange(value: string, start: Date, end: Date): boolean {
  const key = value;
  return key >= dateKey(start) && key <= dateKey(end);
}

export { localDateForInstant };
