import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ exerciseFindFirst: vi.fn(), sessionFindMany: vi.fn() }));
vi.mock('../../db/prisma.js', () => ({ prisma: { trainingExercise: { findFirst: mocks.exerciseFindFirst }, trainingSession: { findMany: mocks.sessionFindMany } } }));

import { exerciseProgress } from './service.js';

const exerciseId = 'a0f809c1-5b38-451f-b8ca-56af75ef4521';
const group = (sets: unknown[]) => ({ exerciseId, sets });
const performanceSet = (actualRepetitions: number | null, plannedRepetitions: number | null, actualHoldSeconds: number | null, plannedHoldSeconds: number | null) => ({ actualRepetitions, plannedRepetitions, actualHoldSeconds, plannedHoldSeconds });

beforeEach(() => {
  mocks.exerciseFindFirst.mockReset().mockResolvedValue({ id: exerciseId, name: 'Push-up', type: 'CALISTHENICS', trackingMode: 'REPETITIONS' });
  mocks.sessionFindMany.mockReset().mockResolvedValue([
    { localDate: new Date('2026-12-14T00:00:00.000Z'), status: 'COMPLETED', exercises: [group([performanceSet(8, 8, 0, null), performanceSet(1, 4, null, null)])] },
    { localDate: new Date('2026-12-15T00:00:00.000Z'), status: 'PARTIAL', exercises: [group([performanceSet(0, 0, 90, 60)])] },
    { localDate: new Date('2026-12-16T00:00:00.000Z'), status: 'MISSED', exercises: [group([performanceSet(null, 10, null, null)])] },
  ]);
});

describe('Training exercise progress', () => {
  it('keeps zero separate from unrecorded, reports repetition and duration metrics separately, and groups weeks in Colombo dates', async () => {
    const result = await exerciseProgress('owner-id', exerciseId, {});
    expect(result.totalSuccessfulRepetitions).toBe(9);
    expect(result.bestSetRepetitions).toBe(8);
    expect(result.plannedRepetitions).toBe(22);
    expect(result.repetitionAchievementPercent).toBeCloseTo(40.9, 1);
    expect(result.totalActualHoldSeconds).toBe(90);
    expect(result.bestHoldSeconds).toBe(90);
    expect(result.holdAchievementPercent).toBe(150);
    expect(result.outcomeCounts).toEqual({ COMPLETED: 1, PARTIAL: 1, MISSED: 1 });
    expect(result.weeklyConsistency).toEqual([{ weekStarting: '2026-12-14', sessions: 2 }]);
    expect(result.trend).toEqual([
      { date: '2026-12-14', repetitions: 9, holdSeconds: 0 },
      { date: '2026-12-15', repetitions: 0, holdSeconds: 90 },
    ]);
  });

  it('scopes the exercise to its owner and queries only effective session revisions', async () => {
    await exerciseProgress('owner-id', exerciseId, { from: '2026-12-01', to: '2026-12-31' });
    expect(mocks.exerciseFindFirst).toHaveBeenCalledWith({ where: { id: exerciseId, accountId: 'owner-id' }, select: { id: true, name: true, type: true, trackingMode: true } });
    expect(mocks.sessionFindMany.mock.calls[0]?.[0].where).toMatchObject({ accountId: 'owner-id', correctedBy: null, exercises: { some: { exerciseId } }, localDate: { gte: new Date('2026-12-01T00:00:00.000Z'), lte: new Date('2026-12-31T00:00:00.000Z') } });
  });

  it('returns a safe not-found error for another owner’s exercise', async () => {
    mocks.exerciseFindFirst.mockResolvedValueOnce(null);
    await expect(exerciseProgress('other-owner', exerciseId, {})).rejects.toMatchObject({ status: 404, code: 'TRAINING_EXERCISE_NOT_FOUND' });
    expect(mocks.sessionFindMany).not.toHaveBeenCalled();
  });
});
