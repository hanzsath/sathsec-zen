import { describe, expect, it } from 'vitest';
import {
  APPLICATION_TIME_ZONE,
  addCalendarDays,
  calendarDateValue,
  compareCalendarDates,
  currentSriLankaDate,
  dateEndInZone,
  dateStartInZone,
  isValidCalendarDate,
  isoWeekdayForCalendarDate,
  mondayOfCalendarWeek,
  parseCalendarDate,
  parseCalendarTime,
  sriLankaDateForInstant,
  sriLankaDateTimeForInstant,
  sriLankaDateTimeToInstant,
  sriLankaDayEnd,
  sriLankaDayStart,
  sriLankaTimeForInstant,
  sundayOfCalendarWeek,
} from './tracking-time.js';

describe('shared tracking calendar conventions', () => {
  it('uses the fixed application timezone and crosses Sri Lanka midnight correctly', () => {
    expect(APPLICATION_TIME_ZONE).toBe('Asia/Colombo');
    const before = new Date('2026-12-12T18:29:59.999Z');
    const midnight = new Date('2026-12-12T18:30:00.000Z');
    expect(sriLankaDateForInstant(before)).toBe('2026-12-12');
    expect(sriLankaDateForInstant(midnight)).toBe('2026-12-13');
    expect(currentSriLankaDate(midnight)).toBe('2026-12-13');
    expect(sriLankaDayStart('2026-12-13').toISOString()).toBe('2026-12-12T18:30:00.000Z');
    expect(sriLankaDayEnd('2026-12-13').toISOString()).toBe('2026-12-13T18:29:59.999Z');
  });

  it('converts between Colombo wall time and UTC without using host timezone', () => {
    const instant = sriLankaDateTimeToInstant('2026-12-13', '00:00');
    expect(instant.toISOString()).toBe('2026-12-12T18:30:00.000Z');
    expect(sriLankaDateTimeForInstant(instant)).toBe('2026-12-13T00:00');
    expect(sriLankaTimeForInstant(instant)).toBe('00:00');
    expect(dateStartInZone('2026-12-13', APPLICATION_TIME_ZONE)).toEqual(instant);
    expect(dateEndInZone('2026-12-13', APPLICATION_TIME_ZONE).toISOString()).toBe('2026-12-13T18:29:59.999Z');
  });

  it('validates dates including leap years and rejects malformed dates and times', () => {
    expect(parseCalendarDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(isValidCalendarDate('2025-02-29')).toBe(false);
    expect(isValidCalendarDate('2026-04-31')).toBe(false);
    expect(isValidCalendarDate('2026-2-03')).toBe(false);
    expect(parseCalendarTime('23:59')).toEqual({ hour: 23, minute: 59 });
    expect(parseCalendarTime('24:00')).toBeNull();
    expect(parseCalendarTime('12:60')).toBeNull();
    expect(parseCalendarTime('2:05')).toBeNull();
    expect(() => sriLankaDateTimeToInstant('2026-12-13', '24:00')).toThrow();
  });

  it('performs arithmetic and comparison across month, year and leap-day boundaries', () => {
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addCalendarDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addCalendarDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addCalendarDays('2024-02-29', 1)).toBe('2024-03-01');
    expect(compareCalendarDates('2026-01-01', '2026-01-02')).toBe(-1);
    expect(compareCalendarDates('2026-01-02', '2026-01-02')).toBe(0);
    expect(compareCalendarDates('2026-01-03', '2026-01-02')).toBe(1);
    expect(calendarDateValue('2026-12-13').toISOString()).toBe('2026-12-13T00:00:00.000Z');
    expect(() => calendarDateValue('2026-02-30')).toThrow();
  });

  it('uses Monday through Sunday weeks and preserves a captured calendar date', () => {
    expect(isoWeekdayForCalendarDate('2026-11-29')).toBe(7);
    expect(isoWeekdayForCalendarDate('2026-11-30')).toBe(1);
    expect(mondayOfCalendarWeek('2026-11-29')).toBe('2026-11-23');
    expect(mondayOfCalendarWeek('2026-11-30')).toBe('2026-11-30');
    expect(sundayOfCalendarWeek('2026-11-29')).toBe('2026-11-29');
    expect(sundayOfCalendarWeek('2026-11-30')).toBe('2026-12-06');
    const captured = '2026-12-13';
    expect(captured).toBe('2026-12-13');
    expect(sriLankaDateForInstant(new Date('2026-12-12T18:30:00.000Z'))).toBe(captured);
  });
});
