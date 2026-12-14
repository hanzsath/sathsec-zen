import { describe, expect, it } from 'vitest';
import { createSleepEntry, deleteSleepEntry, setSleepGoal, updateSleepEntry } from './schemas.js';

const valid = { type: 'MAIN', bedtime: '2026-12-13T16:00:00.000Z', wakeTime: '2026-12-14T00:00:00.000Z', awakeMinutes: null, quality: 'GREAT', notes: 'Rested' };
describe('Sleep request validation', () => {
  it('accepts sleep and nap records while preserving null and zero awake values', () => {
    expect(createSleepEntry.safeParse(valid).success).toBe(true);
    expect(createSleepEntry.safeParse({ ...valid, type: 'NAP', awakeMinutes: 0 }).success).toBe(true);
  });
  it('rejects malformed, fractional, negative and unbounded values', () => {
    expect(createSleepEntry.safeParse({ ...valid, awakeMinutes: -1 }).success).toBe(false);
    expect(createSleepEntry.safeParse({ ...valid, awakeMinutes: 0.25 }).success).toBe(false);
    expect(createSleepEntry.safeParse({ ...valid, notes: 'x'.repeat(4001) }).success).toBe(false);
    expect(createSleepEntry.safeParse({ ...valid, unexpected: true }).success).toBe(false);
  });
  it('requires stale-write tokens, explicit deletion confirmation, and bounded goals', () => {
    expect(updateSleepEntry.safeParse({ expectedUpdatedAt: valid.wakeTime, awakeMinutes: 0 }).success).toBe(true);
    expect(updateSleepEntry.safeParse({ expectedUpdatedAt: valid.wakeTime }).success).toBe(false);
    expect(deleteSleepEntry.safeParse({ expectedUpdatedAt: valid.wakeTime, confirm: false }).success).toBe(false);
    expect(setSleepGoal.safeParse({ goalMinutes: 480 }).success).toBe(true);
    expect(setSleepGoal.safeParse({ goalMinutes: 0 }).success).toBe(false);
  });
});
