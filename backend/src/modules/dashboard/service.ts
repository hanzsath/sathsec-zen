import { prisma } from '../../db/prisma.js';
import { addCalendarDays, calendarDateValue, currentSriLankaDate, mondayOfCalendarWeek, dateTimeInZone, APPLICATION_TIME_ZONE } from '../../shared/tracking-time.js';
import { summarizeTasks } from '../tasks/service.js';
import { getDailyExecution } from '../timetable/service.js';
import { getSleepOverview } from '../sleep/service.js';

function dateValue(date: string) { return calendarDateValue(date); }

export function dashboardWeekRange(date: string) {
  const from = mondayOfCalendarWeek(date);
  return { from, to: addCalendarDays(from, 6) };
}

export function activityState(activity: { startTime: string; endTime: string; recorded: boolean; elapsedUnrecorded: boolean }, date: string, now: Date) {
  if (activity.recorded) return 'RECORDED';
  if (activity.elapsedUnrecorded) return 'ELAPSED_UNRECORDED';
  const start = dateTimeInZone(date, activity.startTime, APPLICATION_TIME_ZONE);
  const end = dateTimeInZone(date, activity.endTime, APPLICATION_TIME_ZONE);
  return now < start ? 'UPCOMING' : now < end ? 'ONGOING' : 'ELAPSED_UNRECORDED';
}

export async function getDashboardSummary(accountId: string, now = new Date()) {
  const today = currentSriLankaDate(now);
  const todayValue = dateValue(today);
  const week = dashboardWeekRange(today);
  const sevenDays = Array.from({ length: 7 }, (_, index) => addCalendarDays(today, index - 6));
  const dayStart = dateTimeInZone(today, '00:00', APPLICATION_TIME_ZONE);
  const tomorrowStart = dateTimeInZone(addCalendarDays(today, 1), '00:00', APPLICATION_TIME_ZONE);
  const todayWhere = { OR: [
    { scheduledDate: todayValue },
    { deadline: { gte: dayStart, lt: tomorrowStart } },
  ] };
  const actionableWhere = { accountId, archivedAt: null, status: 'PENDING' as const, OR: [
    { scheduledDate: todayValue }, { deadline: { lte: now } },
  ] };

  const [taskSummary, todayTasks, todayCount, completedToday, pendingToday, actionableTasks, agenda, waterGroups, goals, unresolvedWater,
    sessionCounts, latestSession, articleCount, favoriteCount, recentArticles] = await Promise.all([
    summarizeTasks(accountId, now),
    prisma.task.findMany({ where: { accountId, archivedAt: null, ...todayWhere }, select: { id: true, title: true, status: true, scheduledDate: true, deadline: true, priority: true, recoveryOfTaskId: true }, orderBy: [{ status: 'asc' }, { deadline: 'asc' }, { id: 'asc' }], take: 8 }),
    prisma.task.count({ where: { accountId, archivedAt: null, ...todayWhere } }),
    prisma.task.count({ where: { accountId, archivedAt: null, status: 'COMPLETED', ...todayWhere } }),
    prisma.task.count({ where: { accountId, archivedAt: null, status: 'PENDING', ...todayWhere } }),
    prisma.task.findMany({ where: actionableWhere, select: { id: true, title: true, status: true, scheduledDate: true, deadline: true, priority: true }, orderBy: [{ deadline: 'asc' }, { id: 'asc' }], take: 6 }),
    getDailyExecution(accountId, today),
    prisma.waterEntry.groupBy({ by: ['localDate'], where: { accountId, localDate: { in: sevenDays.map(dateValue) } }, _sum: { amountMl: true } }),
    Promise.all(sevenDays.map((date) => prisma.waterGoalHistory.findFirst({ where: { accountId, effectiveDate: { lte: dateValue(date) } }, orderBy: { effectiveDate: 'desc' }, select: { goalMl: true, effectiveDate: true } }))),
    prisma.waterEntry.count({ where: { accountId, localDate: null } }),
    prisma.trainingSession.groupBy({ by: ['status', 'type'], where: { accountId, correctedBy: null, status: { not: 'PLANNED' }, localDate: { gte: dateValue(week.from), lte: dateValue(week.to) } }, _count: { _all: true } }),
    prisma.trainingSession.findFirst({ where: { accountId, correctedBy: null, status: { not: 'PLANNED' } }, select: { id: true, title: true, type: true, status: true, localDate: true }, orderBy: [{ localDate: 'desc' }, { createdAt: 'desc' }] }),
    prisma.knowledgeArticle.count({ where: { accountId, archivedAt: null } }),
    prisma.knowledgeArticle.count({ where: { accountId, archivedAt: null, isFavorite: true } }),
    prisma.knowledgeArticle.findMany({ where: { accountId, archivedAt: null }, select: { id: true, title: true, updatedAt: true, category: { select: { id: true, name: true } } }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 5 }),
  ]);
  const sleep = await getSleepOverview(accountId, now);

  const totals = new Map(waterGroups.flatMap((group) => group.localDate ? [[group.localDate.toISOString().slice(0, 10), group._sum.amountMl ?? 0] as const] : []));
  const water = sevenDays.map((date, index) => ({
    date, totalMl: totals.get(date) ?? 0,
    goalMl: goals[index]?.goalMl ?? null,
    goalEffectiveDate: goals[index]?.effectiveDate.toISOString().slice(0, 10) ?? null,
  }));
  const todayWater = water.at(-1)!;
  const training = {
    week,
    total: sessionCounts.reduce((sum, row) => sum + row._count._all, 0),
    completed: sessionCounts.filter((row) => row.status === 'COMPLETED').reduce((sum, row) => sum + row._count._all, 0),
    partial: sessionCounts.filter((row) => row.status === 'PARTIAL').reduce((sum, row) => sum + row._count._all, 0),
    calisthenics: sessionCounts.filter((row) => row.type === 'CALISTHENICS').reduce((sum, row) => sum + row._count._all, 0),
    yoga: sessionCounts.filter((row) => row.type === 'YOGA').reduce((sum, row) => sum + row._count._all, 0),
    latest: latestSession ? { ...latestSession, localDate: latestSession.localDate.toISOString().slice(0, 10) } : null,
  };

  return {
    date: today, timezone: APPLICATION_TIME_ZONE,
    tasks: {
      counts: { dueToday: todayCount, completedToday, pendingToday, overdue: taskSummary.overdue },
      today: todayTasks.map((task) => ({ ...task, scheduledDate: task.scheduledDate?.toISOString().slice(0, 10) ?? null, deadline: task.deadline?.toISOString() ?? null })),
      actionable: actionableTasks.map((task) => ({
        ...task,
        scheduledDate: task.scheduledDate?.toISOString().slice(0, 10) ?? null,
        deadline: task.deadline?.toISOString() ?? null,
        scheduledToday: task.scheduledDate?.toISOString().slice(0, 10) === today || Boolean(task.deadline && task.deadline >= dayStart && task.deadline < tomorrowStart),
        olderOverdue: Boolean(task.deadline && task.deadline < dayStart),
      })),
    },
    timetable: agenda.activities.map((activity) => ({ ...activity, state: activityState(activity, today, now) })),
    timetableLimited: agenda.limited ?? false,
    water: { today: todayWater, history: water, unresolvedLegacyEntries: unresolvedWater, progressPercent: todayWater.goalMl ? todayWater.totalMl / todayWater.goalMl * 100 : null },
    training,
    sleep: { lastMain: sleep.lastMain ? { type: sleep.lastMain.type, durationMinutes: sleep.lastMain.durationMinutes, estimated: sleep.lastMain.estimated, wakeTime: sleep.lastMain.wakeTime } : null, todayHasRecords: sleep.today.hasRecords, todayTotalMinutes: sleep.today.totalMinutes, goalMinutes: sleep.today.goal.minutes, progressPercent: sleep.today.progressPercent },
    knowledge: { activeArticles: articleCount, favorites: favoriteCount, recent: recentArticles.map((article) => ({ ...article, updatedAt: article.updatedAt.toISOString() })) },
  };
}
