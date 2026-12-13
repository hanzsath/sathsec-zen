import {
  addCalendarDays,
  dateEndInZone,
  dateForInstantInZone,
  dateStartInZone,
  parseCalendarDate,
} from '../../shared/tracking-time.js';

export const parseLocalDate = parseCalendarDate;

export function localDateStart(value: string, timezone: string): Date {
  return dateStartInZone(value, timezone);
}

export function nextLocalDate(value: string): string {
  return addCalendarDays(value, 1);
}

export function localDateEnd(value: string, timezone: string): Date {
  return dateEndInZone(value, timezone);
}

export function localDateForInstant(value: Date, timezone: string): string {
  return dateForInstantInZone(value, timezone);
}

export function localToday(timezone: string, now = new Date()): string {
  return localDateForInstant(now, timezone);
}

export function deadlineFromLocalDate(value: string | null, timezone: string): Date | null {
  return value === null ? null : localDateEnd(value, timezone);
}
