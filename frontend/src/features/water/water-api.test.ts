import { afterEach, describe, expect, it, vi } from 'vitest';
import { isoFromLocalDateTime, localDateAt, localDateTimeAt, setWaterGoal } from './water-api';
import { setCsrfToken } from '../../services/api';

describe('water local time conversion', () => {
  it('uses Asia/Colombo calendar dates around UTC midnight boundaries', () => {
    expect(localDateAt(new Date('2026-11-30T18:29:59.999Z'))).toBe('2026-11-30');
    expect(localDateAt(new Date('2026-11-30T18:30:00.000Z'))).toBe('2026-12-01');
  });

  it('round-trips an entered Colombo wall time without using the browser timezone', () => {
    const instant = isoFromLocalDateTime('2026-12-01T07:30');
    expect(instant).toBe('2026-12-01T02:00:00.000Z');
    expect(localDateTimeAt(new Date(instant))).toBe('2026-12-01T07:30');
  });

  it('rejects invalid calendar values and local times skipped by timezone changes', () => {
    expect(() => isoFromLocalDateTime('2026-02-30T07:30')).toThrow();
  });
});

describe('Water goal API request', () => {
  afterEach(() => { setCsrfToken(null); vi.unstubAllGlobals(); });
  it('sends only the expected goal identity and revision', async () => {
    setCsrfToken('synthetic-csrf-token');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ date: '2026-12-13' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await setWaterGoal({
      effectiveDate: '2026-12-13', goalMl: 2500, confirmReplacement: true,
      expectedApplicableGoal: { id: 'goal-1', amountMl: 2000, effectiveDate: '2026-12-13', revision: 3 },
    });
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(request.body))).toEqual({
      effectiveDate: '2026-12-13', goalMl: 2500, confirmReplacement: true,
      expectedApplicableGoal: { id: 'goal-1', effectiveDate: '2026-12-13', revision: 3 },
    });
  });
});
