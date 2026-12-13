/** Shared calendar conventions for SatHSec-Zen. Actual timestamps remain UTC. */
export const APPLICATION_TIME_ZONE = 'Asia/Colombo';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_ONLY = /^(\d{2}):(\d{2})$/;

export type CalendarDateParts = { year: number; month: number; day: number };
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export function parseCalendarDate(value: string): CalendarDateParts | null {
  const match = DATE_ONLY.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    ? { year, month, day }
    : null;
}

export function isValidCalendarDate(value: string): boolean {
  return parseCalendarDate(value) !== null;
}

export function parseCalendarTime(value: string): { hour: number; minute: number } | null {
  const match = TIME_ONLY.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

export function calendarDateValue(value: string): Date {
  const date = parseCalendarDate(value);
  if (!date) throw new Error('Invalid calendar date.');
  return new Date(Date.UTC(date.year, date.month - 1, date.day));
}

export function calendarDateLabel(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function addCalendarDays(value: string, days: number): string {
  const date = parseCalendarDate(value);
  if (!date || !Number.isSafeInteger(days)) throw new Error('Invalid calendar date or day offset.');
  const result = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return calendarDateLabel(result);
}

export function compareCalendarDates(left: string, right: string): -1 | 0 | 1 {
  if (!parseCalendarDate(left) || !parseCalendarDate(right)) throw new Error('Invalid calendar date.');
  return left < right ? -1 : left > right ? 1 : 0;
}

export function isoWeekdayForCalendarDate(value: string): IsoWeekday {
  const day = calendarDateValue(value).getUTCDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

export function mondayOfCalendarWeek(value: string): string {
  return addCalendarDays(value, 1 - isoWeekdayForCalendarDate(value));
}

export function sundayOfCalendarWeek(value: string): string {
  return addCalendarDays(mondayOfCalendarWeek(value), 6);
}

export function dateTimeInZone(
  value: string,
  time: string,
  timezone: string,
): Date {
  const date = parseCalendarDate(value);
  const parsedTime = parseCalendarTime(time);
  if (!date || !parsedTime) throw new Error('Invalid local date or time.');

  const desired = Date.UTC(date.year, date.month - 1, date.day, parsedTime.hour, parsedTime.minute);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  let candidate = desired;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const values = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map((part) => [part.type, part.value]));
    const represented = Date.UTC(
      Number(values.year), Number(values.month) - 1, Number(values.day),
      Number(values.hour), Number(values.minute), Number(values.second),
    );
    const adjustment = desired - represented;
    candidate += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(candidate);
}

export function dateForInstantInZone(value: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value);
  const mapped = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${mapped.year}-${mapped.month}-${mapped.day}`;
}

export function dateStartInZone(value: string, timezone: string): Date {
  return dateTimeInZone(value, '00:00', timezone);
}

export function dateEndInZone(value: string, timezone: string): Date {
  return new Date(dateStartInZone(addCalendarDays(value, 1), timezone).getTime() - 1);
}

export function sriLankaDateForInstant(value: Date): string {
  return dateForInstantInZone(value, APPLICATION_TIME_ZONE);
}

export function currentSriLankaDate(now = new Date()): string {
  return sriLankaDateForInstant(now);
}

export function sriLankaTimeForInstant(value: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: APPLICATION_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(value);
  const mapped = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${mapped.hour}:${mapped.minute}`;
}

export function sriLankaDateTimeForInstant(value: Date): string {
  return `${sriLankaDateForInstant(value)}T${sriLankaTimeForInstant(value)}`;
}

export function sriLankaDateTimeToInstant(date: string, time: string): Date {
  const instant = dateTimeInZone(date, time, APPLICATION_TIME_ZONE);
  if (sriLankaDateTimeForInstant(instant) !== `${date}T${time}`) {
    throw new Error('Local date and time could not be represented in Asia/Colombo.');
  }
  return instant;
}

export function sriLankaDayStart(date: string): Date {
  return dateStartInZone(date, APPLICATION_TIME_ZONE);
}

export function sriLankaDayEnd(date: string): Date {
  return dateEndInZone(date, APPLICATION_TIME_ZONE);
}
