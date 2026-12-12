import { localDateForInstant, localToday, nextLocalDate, parseLocalDate } from '../tasks/dates.js';

export const WEEKDAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export function dbDate(value: string): Date {
  const parts = parseLocalDate(value);
  if (!parts) throw new Error('Invalid local calendar date.');
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

export function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function addLocalDays(value: string, days: number): string {
  let result = value;
  if (days < 0) {
    for (let index = 0; index > days; index -= 1) {
      const parts = parseLocalDate(result);
      if (!parts) throw new Error('Invalid local calendar date.');
      const previous = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - 1));
      result = previous.toISOString().slice(0, 10);
    }
    return result;
  }
  for (let index = 0; index < days; index += 1) result = nextLocalDate(result);
  return result;
}

export function isoWeekdayForDate(value: string): IsoWeekday {
  const date = dbDate(value);
  const day = date.getUTCDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

export function mondayOfWeek(value: string): string {
  return addLocalDays(value, 1 - isoWeekdayForDate(value));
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

export { localDateForInstant, nextLocalDate, parseLocalDate };
