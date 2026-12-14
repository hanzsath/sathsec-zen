import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma, summarizeTasks, getDailyExecution, getSleepOverview } = vi.hoisted(() => ({
  prisma: {
    task: { findMany: vi.fn(), count: vi.fn() },
    waterEntry: { groupBy: vi.fn(), count: vi.fn() },
    waterGoalHistory: { findFirst: vi.fn() },
    trainingSession: { groupBy: vi.fn(), findFirst: vi.fn() },
    knowledgeArticle: { count: vi.fn(), findMany: vi.fn() },
  },
  summarizeTasks: vi.fn(), getDailyExecution: vi.fn(), getSleepOverview: vi.fn(),
}));

vi.mock('../../db/prisma.js', () => ({ prisma }));
vi.mock('../tasks/service.js', () => ({ summarizeTasks }));
vi.mock('../timetable/service.js', () => ({ getDailyExecution }));
vi.mock('../sleep/service.js', () => ({ getSleepOverview }));

import { activityState, dashboardWeekRange, getDashboardSummary } from './service.js';

describe('dashboard summary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.task.findMany.mockResolvedValue([]);
    prisma.task.count.mockResolvedValue(0);
    summarizeTasks.mockResolvedValue({ overdue: 0 });
    getDailyExecution.mockResolvedValue({ activities: [] });
    getSleepOverview.mockResolvedValue({ lastMain: null, today: { hasRecords: false, totalMinutes: 0, goal: { minutes: 480 }, progressPercent: null } });
    prisma.waterEntry.groupBy.mockResolvedValue([]);
    prisma.waterEntry.count.mockResolvedValue(0);
    prisma.waterGoalHistory.findFirst.mockResolvedValue(null);
    prisma.trainingSession.groupBy.mockResolvedValue([]);
    prisma.trainingSession.findFirst.mockResolvedValue(null);
    prisma.knowledgeArticle.count.mockResolvedValue(0);
    prisma.knowledgeArticle.findMany.mockResolvedValue([]);
  });

  it('uses Colombo date and Monday-to-Sunday week boundaries', () => {
    expect(dashboardWeekRange('2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(dashboardWeekRange('2026-12-14')).toEqual({ from: '2026-12-14', to: '2026-12-20' });
  });

  it('distinguishes upcoming, elapsed-unrecorded and recorded timetable activities', () => {
    const now = new Date('2026-12-14T05:00:00.000Z');
    expect(activityState({ startTime: '12:00', endTime: '13:00', recorded: false, elapsedUnrecorded: false }, '2026-12-14', now)).toBe('UPCOMING');
    expect(activityState({ startTime: '09:00', endTime: '10:00', recorded: false, elapsedUnrecorded: true }, '2026-12-14', now)).toBe('ELAPSED_UNRECORDED');
    expect(activityState({ startTime: '09:00', endTime: '10:00', recorded: true, elapsedUnrecorded: false }, '2026-12-14', now)).toBe('RECORDED');
  });

  it('returns bounded, owner-scoped summaries without invoking mutation services', async () => {
    const now = new Date('2026-12-13T18:29:59.000Z');
    prisma.task.count.mockResolvedValueOnce(4).mockResolvedValueOnce(1).mockResolvedValueOnce(3);
    prisma.task.findMany.mockResolvedValueOnce([{ id: 't1', title: 'Today', status: 'PENDING', scheduledDate: new Date('2026-12-14T00:00:00Z'), deadline: null, priority: 'MEDIUM', recoveryOfTaskId: null }]).mockResolvedValueOnce([]);
    prisma.waterEntry.groupBy.mockResolvedValueOnce([{ localDate: new Date('2026-12-13T00:00:00Z'), _sum: { amountMl: 750 } }]);
    prisma.waterGoalHistory.findFirst.mockImplementation(async ({ where }: { where: { effectiveDate: { lte: Date } } }) => where.effectiveDate.lte.toISOString().slice(0, 10) === '2026-12-13' ? { goalMl: 2000, effectiveDate: new Date('2026-12-01T00:00:00Z') } : null);
    prisma.trainingSession.groupBy.mockResolvedValueOnce([{ status: 'COMPLETED', type: 'YOGA', _count: { _all: 1 } }]);
    prisma.knowledgeArticle.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
    const summary = await getDashboardSummary('owner-id', now);
    expect(summary.date).toBe('2026-12-13'); // The instant is before Colombo midnight.
    expect(summary.timezone).toBe('Asia/Colombo');
    expect(summary.tasks.counts).toEqual({ dueToday: 4, completedToday: 1, pendingToday: 3, overdue: 0 });
    expect(summary.water.history).toHaveLength(7);
    expect(summary.water.today.totalMl).toBe(750);
    expect(summary.water.progressPercent).toBe(37.5);
    expect(summary.knowledge).toEqual({ activeArticles: 3, favorites: 1, recent: [] });
    expect(summary.sleep).toEqual({ lastMain: null, todayHasRecords: false, todayTotalMinutes: 0, goalMinutes: 480, progressPercent: null });
    expect(prisma.task.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.task.findMany.mock.calls.every(([query]) => query.where.accountId === 'owner-id' && query.take <= 8)).toBe(true);
    expect(getDailyExecution).toHaveBeenCalledWith('owner-id', '2026-12-13');
    expect(prisma.waterEntry.count).toHaveBeenCalledWith({ where: { accountId: 'owner-id', localDate: null } });
  });
});
