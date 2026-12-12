import { describe, expect, it } from 'vitest';
import { createActivitySchema, timetableQuerySchema, updateActivitySchema } from './schemas.js';

const valid = {
  title: 'Morning focus', weekdays: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '09:00', color: '#FBBF24', enabled: true,
};

describe('timetable request schemas', () => {
  it('accepts a recurring activity with ISO weekdays and a supported color', () => {
    expect(createActivitySchema.safeParse(valid).success).toBe(true);
  });

  it('rejects blank titles, duplicate/out-of-range weekdays, invalid times and overnight ranges', () => {
    expect(createActivitySchema.safeParse({ ...valid, title: '  ' }).success).toBe(false);
    expect(createActivitySchema.safeParse({ ...valid, weekdays: [1, 1] }).success).toBe(false);
    expect(createActivitySchema.safeParse({ ...valid, weekdays: [0] }).success).toBe(false);
    expect(createActivitySchema.safeParse({ ...valid, startTime: '24:00' }).success).toBe(false);
    expect(createActivitySchema.safeParse({ ...valid, startTime: '23:00', endTime: '01:00' }).success).toBe(false);
  });

  it('rejects unsupported colors and unknown input properties', () => {
    expect(createActivitySchema.safeParse({ ...valid, color: '#123456' }).success).toBe(false);
    expect(createActivitySchema.safeParse({ ...valid, accountId: 'untrusted' }).success).toBe(false);
  });

  it('validates date and view query values and optimistic update tokens', () => {
    expect(timetableQuerySchema.safeParse({ date: '2026-02-30' }).success).toBe(false);
    expect(timetableQuerySchema.safeParse({ view: 'month' }).success).toBe(false);
    expect(updateActivitySchema.safeParse({ expectedUpdatedAt: '2026-11-26T00:00:00Z', enabled: false }).success).toBe(true);
    expect(updateActivitySchema.safeParse({ expectedUpdatedAt: '2026-11-26T00:00:00Z', startTime: '22:00', endTime: '05:00' }).success).toBe(false);
  });
});
