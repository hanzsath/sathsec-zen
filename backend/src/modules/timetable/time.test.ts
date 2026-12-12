import { describe, expect, it } from 'vitest';
import {
  addLocalDays, dateKey, dbDate, fromDatabaseTime, fromDatabaseWeekdays, isoWeekdayForDate,
  isoWeekdayForInstant, localDateForNow, localTimeForInstant, minutesBetween, mondayOfWeek,
  toDatabaseTime, toDatabaseWeekdays,
} from './time.js';

describe('weekly timetable local time helpers', () => {
  it('uses ISO weekdays with Monday as week start across Sunday to Monday', () => {
    expect(isoWeekdayForDate('2026-11-29')).toBe(7);
    expect(isoWeekdayForDate('2026-11-30')).toBe(1);
    expect(mondayOfWeek('2026-11-29')).toBe('2026-11-23');
    expect(mondayOfWeek('2026-11-30')).toBe('2026-11-30');
    expect(addLocalDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addLocalDays('2027-01-01', -1)).toBe('2026-12-31');
  });

  it('converts account wall-clock date and weekday independently of UTC offset', () => {
    const instant = new Date('2026-11-26T18:30:00.000Z');
    expect(localDateForNow(instant, 'Asia/Colombo')).toBe('2026-11-27');
    expect(localTimeForInstant(instant, 'Asia/Colombo')).toBe('00:00');
    expect(isoWeekdayForInstant(instant, 'Asia/Colombo')).toBe(5);
  });

  it('maps Monday-first ISO weekdays to the existing Sunday-zero database convention', () => {
    expect(toDatabaseWeekdays([1, 3, 7])).toEqual([1, 3, 0]);
    expect(fromDatabaseWeekdays([0, 1, 3])).toEqual([1, 3, 7]);
  });

  it('round-trips local wall-clock times through PostgreSQL TIME values', () => {
    expect(fromDatabaseTime(toDatabaseTime('08:05'))).toBe('08:05');
    expect(fromDatabaseTime(toDatabaseTime('23:59'))).toBe('23:59');
    expect(minutesBetween('08:00', '09:30')).toBe(90);
    expect(dateKey(dbDate('2026-02-01'))).toBe('2026-02-01');
  });
});
