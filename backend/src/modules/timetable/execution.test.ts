/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbDate, toDatabaseTime } from './time.js';
import { getDailyExecution, recordOccurrence, updateOccurrence } from './service.js';

const state = vi.hoisted(() => ({
  routines: [] as any[], version: null as any, rows: [] as any[],
  routine: null as any, tick: 0,
}));

vi.mock('../../db/prisma.js', () => {
  const prisma: any = {
    routine: { findMany: vi.fn(async () => state.routines) },
    routineVersion: { findFirst: vi.fn(async () => state.version) },
    routineOccurrence: {
      findMany: vi.fn(async () => state.rows.filter((row) => row.scheduledDate.toISOString().slice(0, 10) === '2026-12-07').map((row) => ({ ...row, routineVersion: { ...state.version, routine: state.routine } }))),
      findFirst: vi.fn(async ({ where }: any) => state.rows.find((row) => row.id === where.id || (where.routineVersionId && row.routineVersionId === where.routineVersionId && row.occurrenceDate.getTime() === where.occurrenceDate.getTime())) ?? null),
      create: vi.fn(async ({ data }: any) => { const row = { id: crypto.randomUUID(), createdAt: new Date(), updatedAt: new Date(Date.now() + (++state.tick)), ...data }; state.rows.push(row); return row; }),
      updateMany: vi.fn(async ({ where, data }: any) => { const row = state.rows.find((item) => item.id === where.id && item.updatedAt.getTime() === where.updatedAt.getTime()); if (!row) return { count: 0 }; Object.assign(row, data, { updatedAt: new Date(Date.now() + (++state.tick)) }); return { count: 1 }; }),
    },
    $queryRaw: vi.fn(async () => [{ id: 'owner' }]),
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  return { prisma };
});

const accountId = 'c8c0bd32-817b-4bb7-a5ae-6880e67975a4';
const routineId = 'da84fc48-69ef-46aa-8dad-20db707e5d4c';
const versionId = '3de71837-58c9-4e16-a743-d2477b1eea84';
const date = '2026-12-07';

beforeEach(() => {
  state.tick = 0;
  state.routine = { id: routineId, accountId, title: 'Focus session', active: true, archivedAt: null };
  state.version = { id: versionId, routineId, effectiveStart: dbDate('2026-01-01'), effectiveEnd: null, weekdays: [1], startTime: toDatabaseTime('09:00'), endTime: toDatabaseTime('10:00'), exceptions: [], routine: state.routine };
  state.routines = [{ ...state.routine, versions: [state.version] }];
  state.rows = [];
});

describe('timetable daily execution', () => {
  it('calculates a planned activity on demand in the selected Colombo calendar date', async () => {
    const result = await getDailyExecution(accountId, date);
    expect(result.timezone).toBe('Asia/Colombo');
    expect(result.activities).toHaveLength(1);
    expect(result.activities[0]).toMatchObject({ title: 'Focus session', scheduledDate: date, startTime: '09:00', endTime: '10:00', plannedMinutes: 60, status: 'PENDING', recorded: false });
  });

  it('records an immutable plan snapshot and rejects duplicate logical occurrence writes', async () => {
    const input = { versionId, occurrenceDate: date, scheduledDate: date, startTime: '09:00', endTime: '10:00', status: 'COMPLETED' as const, actualStartAt: '2026-12-07T18:00:00.000Z', actualEndAt: '2026-12-08T00:30:00.000Z', notes: null };
    const result = await recordOccurrence(accountId, input);
    expect(result.occurrence).toMatchObject({ title: 'Focus session', status: 'COMPLETED', plannedMinutes: 60, actualMinutes: 390, recorded: true });
    state.routine.title = 'Renamed session';
    await expect(recordOccurrence(accountId, input)).rejects.toMatchObject({ code: 'OCCURRENCE_EXISTS' });
    const agenda = await getDailyExecution(accountId, date);
    expect(agenda.activities[0]?.title).toBe('Focus session');
  });

  it('requires explicit correction confirmation and rejects stale occurrence tokens', async () => {
    const created = await recordOccurrence(accountId, { versionId, occurrenceDate: date, scheduledDate: date, startTime: '09:00', endTime: '10:00', status: 'MISSED' });
    const id = created.occurrence.id!;
    await expect(updateOccurrence(accountId, id, { expectedUpdatedAt: created.occurrence.updatedAt!, status: 'SKIPPED', confirmCorrection: false })).rejects.toMatchObject({ code: 'OCCURRENCE_CORRECTION_CONFIRMATION_REQUIRED' });
    await expect(updateOccurrence(accountId, id, { expectedUpdatedAt: '2026-01-01T00:00:00.000Z', status: 'COMPLETED', confirmCorrection: true })).rejects.toMatchObject({ code: 'OCCURRENCE_CHANGED' });
  });
});
