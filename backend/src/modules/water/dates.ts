import { localDateForInstant, localToday, parseLocalDate } from '../tasks/dates.js';

export const WATER_TIMEZONE = 'Asia/Colombo';

export function waterLocalDate(instant: Date): string {
  return localDateForInstant(instant, WATER_TIMEZONE);
}

export function waterToday(now = new Date()): string {
  return localToday(WATER_TIMEZONE, now);
}

export function waterDateValue(value: string): Date {
  if (!parseLocalDate(value)) throw new Error('Invalid Water calendar date.');
  return new Date(`${value}T00:00:00.000Z`);
}
