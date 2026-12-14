import { describe, expect, it } from 'vitest';
import { sleepIntervalsOverlap, validateSleepInterval } from './domain.js';

describe('Sleep time semantics', () => {
  const now = new Date('2026-12-14T18:00:00.000Z');
  it('calculates overnight interval, subtracts known awake minutes and preserves unknown versus zero', () => {
    expect(validateSleepInterval('2026-12-13T16:00:00.000Z', '2026-12-14T00:00:00.000Z', 30, now)).toMatchObject({ elapsedMinutes: 480, durationMinutes: 450, estimated: false });
    expect(validateSleepInterval('2026-12-13T16:00:00.000Z', '2026-12-14T00:00:00.000Z', 0, now).durationMinutes).toBe(480);
    expect(validateSleepInterval('2026-12-13T16:00:00.000Z', '2026-12-14T00:00:00.000Z', null, now).estimated).toBe(true);
  });
  it('rejects invalid ordering, future wake time, fractional awake time, and awake time consuming the interval', () => {
    expect(() => validateSleepInterval('bad', '2026-12-14T00:00:00.000Z', null, now)).toThrowError(/Wake-up/);
    expect(() => validateSleepInterval('2026-12-14T01:00:00.000Z', '2026-12-14T00:00:00.000Z', null, now)).toThrowError(/Wake-up/);
    expect(() => validateSleepInterval('2026-12-14T17:00:00.000Z', '2026-12-14T19:00:00.000Z', null, now)).toThrowError(/future/);
    expect(() => validateSleepInterval('2026-12-14T16:00:00.000Z', '2026-12-14T17:00:00.000Z', 60, now)).toThrowError(/Awake time/);
    expect(() => validateSleepInterval('2026-12-14T16:00:00.000Z', '2026-12-14T17:00:00.000Z', 0.5, now)).toThrowError(/whole/);
  });
  it('allows adjacent sessions and detects only actual interval intersections', () => {
    expect(sleepIntervalsOverlap(new Date('2026-12-14T01:00Z'), new Date('2026-12-14T02:00Z'), new Date('2026-12-14T02:00Z'), new Date('2026-12-14T03:00Z'))).toBe(false);
    expect(sleepIntervalsOverlap(new Date('2026-12-14T01:00Z'), new Date('2026-12-14T03:00Z'), new Date('2026-12-14T02:00Z'), new Date('2026-12-14T04:00Z'))).toBe(true);
  });
});
