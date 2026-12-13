import {
  APPLICATION_TIME_ZONE,
  calendarDateValue,
  currentSriLankaDate,
  sriLankaDateForInstant,
} from '../../shared/tracking-time.js';

export const WATER_TIMEZONE = APPLICATION_TIME_ZONE;

export function waterLocalDate(instant: Date): string {
  return sriLankaDateForInstant(instant);
}

export function waterToday(now = new Date()): string {
  return currentSriLankaDate(now);
}

export function waterDateValue(value: string): Date {
  try {
    return calendarDateValue(value);
  } catch {
    throw new Error('Invalid Water calendar date.');
  }
}
