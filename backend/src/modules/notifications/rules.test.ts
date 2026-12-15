import { describe, expect, it } from 'vitest';
import { dueWithin, isQuietTime, waterSlot } from './rules.js';
import { notificationListQuery, preferencesSchema } from './schemas.js';

describe('reminder timing rules', () => {
  it('uses cross-midnight quiet boundaries with 23:00 included and 06:00 excluded', () => {
    expect(isQuietTime('22:59')).toBe(false);
    expect(isQuietTime('23:00')).toBe(true);
    expect(isQuietTime('05:59')).toBe(true);
    expect(isQuietTime('06:00')).toBe(false);
  });

  it('evaluates only the current deterministic water interval slot', () => {
    expect(waterSlot('06:00', 60)).toEqual({ start: '06:00', end: '07:00', index: 0 });
    expect(waterSlot('07:59', 60)).toEqual({ start: '07:00', end: '08:00', index: 1 });
    expect(waterSlot('23:00', 60)).toBeNull();
    expect(waterSlot('05:59', 60)).toBeNull();
  });

  it('allows delivery only after its due instant and before its expiry instant', () => {
    const now = new Date('2026-12-14T05:30:00Z');
    expect(dueWithin(now, new Date('2026-12-14T05:30:00Z'), new Date('2026-12-14T06:00:00Z'))).toBe(true);
    expect(dueWithin(now, new Date('2026-12-14T05:31:00Z'), new Date('2026-12-14T06:00:00Z'))).toBe(false);
    expect(dueWithin(now, new Date('2026-12-14T05:00:00Z'), now)).toBe(false);
  });
});

describe('reminder request validation', () => {
  const valid = { modules: { tasks: false, timetable: false, water: false, sleep: false }, taskMinutes: 30, timetableMinutes: 15, waterMinutes: 60, sleepMinutes: 30, preferredBedtime: '22:30', quietStart: '23:00', quietEnd: '06:00' };
  it('accepts explicit per-module settings and rejects malformed or unbounded values', () => {
    expect(preferencesSchema.safeParse(valid).success).toBe(true);
    expect(preferencesSchema.safeParse({ ...valid, waterMinutes: 1 }).success).toBe(false);
    expect(preferencesSchema.safeParse({ ...valid, unknown: true }).success).toBe(false);
    expect(notificationListQuery.safeParse({ limit: '50' }).success).toBe(true);
    expect(notificationListQuery.safeParse({ limit: '51' }).success).toBe(false);
  });
});
