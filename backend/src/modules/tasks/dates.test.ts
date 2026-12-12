import { describe, expect, it } from 'vitest';
import { deadlineFromLocalDate, localDateEnd, localDateForInstant, localDateStart, localToday, parseLocalDate } from './dates.js';

describe('task calendar dates', () => {
  it('preserves Asia/Colombo date-only deadlines as an inclusive local day', () => {
    const deadline = deadlineFromLocalDate('2026-11-27', 'Asia/Colombo')!;
    expect(deadline.toISOString()).toBe('2026-11-27T18:29:59.999Z');
    expect(localDateForInstant(deadline, 'Asia/Colombo')).toBe('2026-11-27');
  });

  it('calculates local day boundaries in UTC and handles the next local date', () => {
    expect(localDateStart('2026-11-27', 'Asia/Colombo').toISOString()).toBe('2026-11-26T18:30:00.000Z');
    expect(localDateEnd('2026-11-27', 'Asia/Colombo').toISOString()).toBe('2026-11-27T18:29:59.999Z');
    expect(localToday('Asia/Colombo', new Date('2026-11-26T19:00:00Z'))).toBe('2026-11-27');
  });

  it('switches local today exactly at the Asia/Colombo and account timezone UTC boundaries', () => {
    expect(localToday('Asia/Colombo', new Date('2026-11-26T18:29:59.999Z'))).toBe('2026-11-26');
    expect(localToday('Asia/Colombo', new Date('2026-11-26T18:30:00.000Z'))).toBe('2026-11-27');
    expect(localToday('UTC', new Date('2026-11-26T23:59:59.999Z'))).toBe('2026-11-26');
    expect(localToday('UTC', new Date('2026-11-27T00:00:00.000Z'))).toBe('2026-11-27');
    expect(localToday('Pacific/Auckland', new Date('2026-11-26T11:00:00.000Z'))).toBe('2026-11-27');
  });

  it('rejects invalid calendar dates', () => {
    expect(parseLocalDate('2026-02-30')).toBeNull();
    expect(parseLocalDate('2026-2-03')).toBeNull();
  });
});
