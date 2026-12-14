/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { tx, prisma } = vi.hoisted(() => {
  const tx: any = { $queryRaw: vi.fn(async () => []), sleepEntry: { findFirst: vi.fn(async () => null), create: vi.fn(), updateMany: vi.fn(), findFirstOrThrow: vi.fn() }, sleepGoalHistory: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() } };
  const prisma: any = { $transaction: vi.fn(async (callback: (transaction: any) => unknown) => callback(tx)), sleepEntry: { deleteMany: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() }, sleepGoalHistory: { findFirst: vi.fn(), create: vi.fn() }, appSettings: { findUnique: vi.fn() } };
  return { tx, prisma };
});
vi.mock('../../db/prisma.js', () => ({ prisma }));
import { createSleepEntry, getSleepDay } from './service.js';

describe('Sleep persistence service with mocked transactions', () => {
  beforeEach(() => { vi.clearAllMocks(); tx.sleepEntry.findFirst.mockResolvedValue(null); });
  it('takes the owner lock before checking overlaps and writing the wake-date-attributed entry', async () => {
    const saved = { id: 'entry-1', accountId: 'owner-1', type: 'MAIN', bedtime: new Date('2026-12-13T16:00:00Z'), wakeTime: new Date('2026-12-14T00:00:00Z'), awakeMinutes: 0, quality: null, notes: null, createdAt: new Date(), updatedAt: new Date() };
    tx.sleepEntry.create.mockResolvedValue(saved);
    const result = await createSleepEntry('owner-1', { type: 'MAIN', bedtime: saved.bedtime.toISOString(), wakeTime: saved.wakeTime.toISOString(), awakeMinutes: 0 }, new Date('2026-12-15T00:00:00Z'));
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.sleepEntry.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ accountId: 'owner-1', bedtime: { lt: saved.wakeTime }, wakeTime: { gt: saved.bedtime } }) }));
    expect(tx.sleepEntry.create).toHaveBeenCalledOnce();
    expect(result.localWakeDate).toBe('2026-12-14');
    expect(result.estimated).toBe(false);
  });
  it('uses the settings default without creating a goal when no effective history exists', async () => {
    prisma.sleepEntry.findMany.mockResolvedValue([]);
    prisma.sleepGoalHistory.findFirst.mockResolvedValue(null);
    prisma.appSettings.findUnique.mockResolvedValue({ defaultSleepGoalMinutes: 450 });
    const result = await getSleepDay('owner-1', '2026-12-14');
    expect(result.goal).toMatchObject({ minutes: 450, source: 'default' });
    expect(prisma.sleepGoalHistory.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'owner-1', effectiveDate: { lte: new Date('2026-12-14T00:00:00.000Z') } } }));
    expect(prisma.sleepGoalHistory.create).not.toHaveBeenCalled();
  });
  it('selects the historical effective goal and subtracts recorded awake time from daily totals', async () => {
    prisma.sleepEntry.findMany.mockResolvedValue([{ id: 'entry-2', accountId: 'owner-1', type: 'MAIN', bedtime: new Date('2026-12-13T16:00:00Z'), wakeTime: new Date('2026-12-14T00:00:00Z'), awakeMinutes: 45, quality: 'GOOD', notes: null, createdAt: new Date(), updatedAt: new Date() }]);
    prisma.sleepGoalHistory.findFirst.mockResolvedValue({ id: 'goal-1', goalMinutes: 420, effectiveDate: new Date('2026-12-10T00:00:00Z') });
    prisma.appSettings.findUnique.mockResolvedValue({ defaultSleepGoalMinutes: 480 });
    const result = await getSleepDay('owner-1', '2026-12-14');
    expect(result).toMatchObject({ hasRecords: true, mainMinutes: 435, napMinutes: 0, totalMinutes: 435, goal: { minutes: 420, source: 'history', effectiveDate: '2026-12-10' }, progressPercent: 435 / 420 * 100 });
  });
  it('keeps overlapping legacy entries visible but excludes later overlaps from daily aggregates', async () => {
    const now = new Date('2026-12-14T00:00:00Z');
    prisma.sleepEntry.findMany.mockResolvedValue([
      { id: 'later', accountId: 'owner-1', type: 'NAP', bedtime: new Date('2026-12-13T23:00:00Z'), wakeTime: new Date('2026-12-14T01:00:00Z'), awakeMinutes: null, quality: null, notes: null, createdAt: now, updatedAt: now },
      { id: 'earlier', accountId: 'owner-1', type: 'MAIN', bedtime: new Date('2026-12-13T22:00:00Z'), wakeTime: new Date('2026-12-14T00:30:00Z'), awakeMinutes: null, quality: null, notes: null, createdAt: now, updatedAt: now },
    ]);
    prisma.sleepGoalHistory.findFirst.mockResolvedValue(null); prisma.appSettings.findUnique.mockResolvedValue({ defaultSleepGoalMinutes: 480 });
    const result = await getSleepDay('owner-1', '2026-12-14');
    expect(result.entries).toHaveLength(2); expect(result.overlapCount).toBe(1); expect(result.mainMinutes).toBe(150); expect(result.napMinutes).toBe(0); expect(result.totalMinutes).toBe(150);
  });
});
