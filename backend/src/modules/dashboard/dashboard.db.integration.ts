/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Server } from 'node:http';
import { calendarDateValue, currentSriLankaDate, addCalendarDays } from '../../shared/tracking-time.js';
import { toDatabaseTime, isoWeekdayForDate } from '../timetable/time.js';
import { getDashboardSummary } from './service.js';
import { summarizeTasks } from '../tasks/service.js';
import { getDailyExecution } from '../timetable/service.js';
import { getWaterDay } from '../water/service.js';
import { listHistory } from '../training/service.js';
import { listArticles } from '../knowledge/service.js';
import { getSleepOverview } from '../sleep/service.js';

const host = 'sathsec-zen-knowledge-it-db';
const databaseName = 'sathsec_zen_knowledge_it';
const marker = 'sathsec-zen-knowledge-integration-only';
const runtimeRole = 'sathsec_zen_knowledge_it_runtime';
const approved = process.env.ZEN_KNOWLEDGE_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
const runtimeUrl = new URL(process.env.DATABASE_URL ?? '');
if (!approved || runtimeUrl.hostname !== host || runtimeUrl.port !== '5432' || runtimeUrl.pathname !== `/${databaseName}` || decodeURIComponent(runtimeUrl.username) !== runtimeRole) {
  throw new Error('Refusing Dashboard integration tests outside the exact isolated PostgreSQL target.');
}
const origin = 'http://localhost:5174';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
let prisma: PrismaClient;
let server: Server;
let accountId = '';
let api = '';
let cookie = '';
let csrf = '';
let today = '';
let ids: Record<string, string> = {};
let beforeCounts: Record<string, number> = {};

async function request(path: string, authenticated = true) {
  return fetch(`${api}${path}`, { headers: authenticated ? { Cookie: cookie } : {} });
}

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent';
  process.env.TRUSTED_ORIGINS = origin;
  const database = await import('../../db/prisma.js');
  prisma = database.prisma;
  await prisma.$connect();
  const identity = await prisma.$queryRaw<Array<{ database: string; role: string; marker: string | null; superuser: boolean; createDb: boolean; createSchema: boolean }>>`
    SELECT current_database() AS database, current_user AS role, shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser,
      has_database_privilege(current_user, current_database(), 'CREATE') AS "createDb",
      has_schema_privilege(current_user, 'public', 'CREATE') AS "createSchema"
    FROM pg_database WHERE datname=current_database()`;
  const current = identity[0];
  if (!current || current.database !== databaseName || current.role !== runtimeRole || current.marker !== marker || current.superuser || current.createDb || current.createSchema) {
    throw new Error('Dashboard integration runtime identity or privilege boundary does not match the isolated target.');
  }
  const owner = await prisma.account.findUnique({ where: { username: 'knowledge-it-owner' }, select: { id: true } });
  if (!owner) throw new Error('Expected synthetic Knowledge test owner is unavailable.');
  accountId = owner.id;
  today = currentSriLankaDate();
  ids = Object.fromEntries(['pendingTask', 'completedTask', 'overdueTask', 'archivedTask', 'taskOutcome', 'taskOutcomeCorrection', 'routinePending', 'routineRecorded', 'occurrence', 'trainingOriginal', 'trainingCorrection', 'trainingLatest', 'waterToday', 'waterLegacy', 'goalOld', 'goalNew', 'article', 'archivedArticle', 'sleepEntry'].map((key) => [key, randomUUID()]));
  const now = new Date();
  const yesterday = addCalendarDays(today, -1);
  const sixDaysAgo = addCalendarDays(today, -6);
  const monday = calendarDateValue(addCalendarDays(today, 1 - (isoWeekdayForDate(today) as number)));
  beforeCounts = {
    tasks: await prisma.task.count({ where: { accountId } }),
    taskOutcomes: await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } }),
    occurrences: await prisma.routineOccurrence.count({ where: { routineVersion: { routine: { accountId } } } }),
    water: await prisma.waterEntry.count({ where: { accountId } }),
    goals: await prisma.waterGoalHistory.count({ where: { accountId } }),
    sessions: await prisma.trainingSession.count({ where: { accountId } }),
    articles: await prisma.knowledgeArticle.count({ where: { accountId } }),
    revisions: await prisma.knowledgeArticleRevision.count({ where: { accountId } }),
    attachments: await prisma.knowledgeAttachment.count({ where: { accountId } }),
    sleepEntries: await prisma.sleepEntry.count({ where: { accountId } }),
    sleepGoals: await prisma.sleepGoalHistory.count({ where: { accountId } }),
  };

  await prisma.task.createMany({ data: [
    { id: ids.pendingTask, accountId, title: 'Dashboard synthetic due today', scheduledDate: calendarDateValue(today), status: 'PENDING' },
    { id: ids.completedTask, accountId, title: 'Dashboard synthetic completed today', scheduledDate: calendarDateValue(today), status: 'COMPLETED', completedAt: now },
    { id: ids.overdueTask, accountId, title: 'Dashboard synthetic overdue', scheduledDate: calendarDateValue(yesterday), deadline: new Date(now.getTime() - 86_400_000), status: 'PENDING' },
    { id: ids.archivedTask, accountId, title: 'Dashboard synthetic archived', scheduledDate: calendarDateValue(today), archivedAt: now, status: 'PENDING' },
  ] });
  await prisma.taskOutcomeHistory.create({ data: { id: ids.taskOutcome, taskId: ids.completedTask, status: 'COMPLETED', titleSnapshot: 'Dashboard synthetic completed today' } });
  await prisma.taskOutcomeHistory.create({ data: { id: ids.taskOutcomeCorrection, taskId: ids.completedTask, status: 'COMPLETED', titleSnapshot: 'Dashboard synthetic completed today', correctsOutcomeId: ids.taskOutcome } });
  await prisma.waterGoalHistory.createMany({ data: [
    { id: ids.goalOld, accountId, effectiveDate: calendarDateValue(sixDaysAgo), goalMl: 1800 },
    { id: ids.goalNew, accountId, effectiveDate: calendarDateValue(yesterday), goalMl: 2400 },
  ] });
  await prisma.waterEntry.create({ data: { id: ids.waterToday, accountId, amountMl: 650, occurredAt: now, localDate: calendarDateValue(today) } });
  await prisma.waterEntry.create({ data: { id: ids.waterLegacy, accountId, amountMl: 100, occurredAt: now, localDate: null } });
  await prisma.sleepEntry.create({ data: { id: ids.sleepEntry, accountId, type: 'MAIN', bedtime: new Date(now.getTime() - 7 * 60 * 60_000), wakeTime: new Date(now.getTime() - 60 * 60_000), awakeMinutes: 30, updatedAt: now } });

  const weekday = isoWeekdayForDate(today) === 7 ? 0 : isoWeekdayForDate(today);
  const routineA = await prisma.routine.create({ data: { accountId, title: 'Dashboard synthetic earlier', versions: { create: { version: 1, effectiveStart: calendarDateValue(today), weekdays: [weekday], startTime: toDatabaseTime('08:00'), endTime: toDatabaseTime('08:30') } } }, include: { versions: true } });
  const routineB = await prisma.routine.create({ data: { accountId, title: 'Dashboard synthetic later', versions: { create: { version: 1, effectiveStart: calendarDateValue(today), weekdays: [weekday], startTime: toDatabaseTime('09:00'), endTime: toDatabaseTime('09:30') } } }, include: { versions: true } });
  ids.routinePending = routineA.id;
  ids.routineRecorded = routineB.id;
  await prisma.routineOccurrence.create({ data: { id: ids.occurrence, routineVersionId: routineB.versions[0]!.id, occurrenceDate: calendarDateValue(today), scheduledDate: calendarDateValue(today), startTime: toDatabaseTime('09:00'), endTime: toDatabaseTime('09:30'), status: 'COMPLETED', completedAt: now, titleSnapshot: 'Dashboard synthetic recorded snapshot', outcomeRecordedAt: now } });

  const original = await prisma.trainingSession.create({ data: { id: ids.trainingOriginal, accountId, title: 'Dashboard superseded training', type: 'CALISTHENICS', localDate: monday, status: 'PLANNED', createdAt: new Date(now.getTime() - 4000) } });
  await prisma.trainingSession.update({ where: { id: original.id }, data: { status: 'COMPLETED', finishedAt: new Date(now.getTime() - 3000) } });
  const replacement = await prisma.trainingSession.create({ data: { id: ids.trainingCorrection, accountId, title: 'Dashboard corrected training', type: 'YOGA', localDate: calendarDateValue(today), status: 'PLANNED', correctsSessionId: original.id, correctionReason: 'Synthetic dashboard correction', createdAt: new Date(now.getTime() - 2000) } });
  await prisma.trainingSession.update({ where: { id: replacement.id }, data: { status: 'PARTIAL', finishedAt: new Date(now.getTime() - 1000) } });
  const latest = await prisma.trainingSession.create({ data: { id: ids.trainingLatest, accountId, title: 'Dashboard latest training', type: 'CALISTHENICS', localDate: calendarDateValue(today), status: 'PLANNED', createdAt: now } });
  await prisma.trainingSession.update({ where: { id: latest.id }, data: { status: 'COMPLETED', finishedAt: now } });
  await prisma.knowledgeArticle.create({ data: { id: ids.article, accountId, title: 'Dashboard synthetic knowledge', markdownBody: 'private-body-must-not-be-returned', isFavorite: true, updatedAt: now } });
  await prisma.knowledgeArticle.create({ data: { id: ids.archivedArticle, accountId, title: 'Dashboard synthetic archived knowledge', archivedAt: now } });

  const token = randomBytes(32).toString('base64url');
  csrf = randomBytes(32).toString('base64url');
  await prisma.session.create({ data: { accountId, tokenHash: sha256(token), csrfTokenHash: sha256(csrf), expiresAt: new Date(now.getTime() + 86_400_000), absoluteExpiresAt: new Date(now.getTime() + 604_800_000) } });
  cookie = `sathsec_zen_session=${token}; sathsec_zen_csrf=${csrf}`;
  const { app } = await import('../../app.js');
  server = await new Promise<Server>((resolve) => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Dashboard API did not bind to loopback.');
  api = `http://127.0.0.1:${address.port}/api/v1`;
}, 60_000);

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (prisma) await prisma.$disconnect();
});

describe('M15 Dashboard isolated PostgreSQL API', () => {
  it('requires authentication and returns private no-store headers', async () => {
    const response = await request('/dashboard/summary', false);
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('pragma')).toBe('no-cache');
  });

  it('projects synthetic module data accurately in Colombo without exposing private bodies', async () => {
    const response = await request('/dashboard/summary');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const summary = await response.json() as any;
    expect(summary.date).toBe(today);
    expect(summary.timezone).toBe('Asia/Colombo');
    expect(summary.tasks.counts).toMatchObject({ dueToday: 2, completedToday: 1, pendingToday: 1, overdue: 1 });
    expect(summary.tasks.today.map((task: any) => task.id)).toContain(ids.pendingTask);
    expect(summary.tasks.today.map((task: any) => task.id)).toContain(ids.completedTask);
    expect(summary.tasks.today.map((task: any) => task.id)).not.toContain(ids.archivedTask);
    expect(summary.tasks.actionable.find((task: any) => task.id === ids.overdueTask)?.olderOverdue).toBe(true);
    expect(summary.timetable.map((activity: any) => activity.startTime)).toEqual([...summary.timetable.map((activity: any) => activity.startTime)].sort());
    expect(summary.timetable.find((activity: any) => activity.id === ids.occurrence)?.state).toBe('RECORDED');
    expect(summary.timetable.some((activity: any) => activity.id === null && activity.title === 'Dashboard synthetic earlier')).toBe(true);
    expect(summary.water.today).toMatchObject({ date: today, totalMl: 650, goalMl: 2400 });
    expect(summary.water.progressPercent).toBeCloseTo(650 / 2400 * 100);
    expect(summary.water.history[0]).toMatchObject({ date: addCalendarDays(today, -6), goalMl: 1800 });
    expect(summary.water.history[summary.water.history.length - 2]).toMatchObject({ date: addCalendarDays(today, -1), goalMl: 2400 });
    expect(summary.water.unresolvedLegacyEntries).toBe(1);
    expect(summary.training.total).toBe(2);
    expect(summary.training.completed).toBe(1);
    expect(summary.training.partial).toBe(1);
    expect(summary.training.calisthenics).toBe(1);
    expect(summary.training.yoga).toBe(1);
    expect(summary.training.latest.id).toBe(ids.trainingLatest);
    expect(summary.sleep).toMatchObject({ lastMain: { type: 'MAIN', durationMinutes: 330, estimated: false }, todayHasRecords: true, todayTotalMinutes: 330, goalMinutes: 480 });
    expect(summary.training.week.from).toBe(addCalendarDays(today, 1 - isoWeekdayForDate(today)));
    expect(summary.training.week.to).toBe(addCalendarDays(summary.training.week.from, 6));
    expect(summary.knowledge.activeArticles).toBeGreaterThanOrEqual(beforeCounts.articles + 1);
    expect(summary.knowledge.favorites).toBeGreaterThanOrEqual(1);
    expect(summary.knowledge.recent.some((article: any) => article.id === ids.article)).toBe(true);
    expect(summary.knowledge.recent.some((article: any) => article.id === ids.archivedArticle)).toBe(false);
    expect(JSON.stringify(summary)).not.toContain('private-body-must-not-be-returned');

    const [taskModule, agendaModule, waterModule, trainingModule, knowledgeModule, sleepModule] = await Promise.all([
      summarizeTasks(accountId), getDailyExecution(accountId, today), getWaterDay(accountId, today),
      listHistory(accountId, { from: summary.training.week.from, to: summary.training.week.to, limit: 100 }),
      listArticles(accountId, { archived: 'false', limit: 100 }),
      getSleepOverview(accountId),
    ]);
    expect(summary.tasks.counts.overdue).toBe(taskModule.overdue);
    expect(summary.timetable.map((activity: any) => activity.id)).toEqual(agendaModule.activities.map((activity) => activity.id));
    expect(summary.water.today.totalMl).toBe(waterModule.totalMl);
    expect(summary.water.today.goalMl).toBe(waterModule.goal?.amountMl ?? null);
    const effectiveTraining = trainingModule.items.filter((session: any) => session.correctedBy === null && session.status !== 'PLANNED');
    expect(summary.training.total).toBe(effectiveTraining.length);
    expect(summary.knowledge.activeArticles).toBe(knowledgeModule.articles.length);
    expect(summary.sleep.todayTotalMinutes).toBe(sleepModule.today.totalMinutes);
    expect(knowledgeModule.articles.some((article) => article.id === ids.article)).toBe(true);
  });

  it('returns a truthful empty projection for an account with no records', async () => {
    const empty = await getDashboardSummary(randomUUID());
    expect(empty.tasks.counts).toEqual({ dueToday: 0, completedToday: 0, pendingToday: 0, overdue: 0 });
    expect(empty.timetable).toEqual([]);
    expect(empty.water.today.totalMl).toBe(0);
    expect(empty.water.today.goalMl).toBeNull();
    expect(empty.water.progressPercent).toBeNull();
    expect(empty.training.total).toBe(0);
    expect(empty.training.latest).toBeNull();
    expect(empty.sleep).toMatchObject({ lastMain: null, todayHasRecords: false, todayTotalMinutes: 0, progressPercent: null });
    expect(empty.knowledge.activeArticles).toBe(0);
    expect(empty.knowledge.favorites).toBe(0);
    expect(empty.knowledge.recent).toEqual([]);
  });

  it('leaves task, timetable, water, training and knowledge records unchanged while loading', async () => {
    const before = {
      tasks: await prisma.task.count({ where: { accountId } }),
      taskOutcomes: await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } }),
      occurrences: await prisma.routineOccurrence.count({ where: { routineVersion: { routine: { accountId } } } }),
      water: await prisma.waterEntry.count({ where: { accountId } }),
      goals: await prisma.waterGoalHistory.count({ where: { accountId } }),
      sessions: await prisma.trainingSession.count({ where: { accountId } }),
      articles: await prisma.knowledgeArticle.count({ where: { accountId } }),
      revisions: await prisma.knowledgeArticleRevision.count({ where: { accountId } }),
      attachments: await prisma.knowledgeAttachment.count({ where: { accountId } }),
      sleepEntries: await prisma.sleepEntry.count({ where: { accountId } }),
      sleepGoals: await prisma.sleepGoalHistory.count({ where: { accountId } }),
    };
    expect(before.tasks).toBe(beforeCounts.tasks + 4);
    expect(before.taskOutcomes).toBe(beforeCounts.taskOutcomes + 2);
    expect(before.occurrences).toBe(beforeCounts.occurrences + 1);
    expect(before.water).toBe(beforeCounts.water + 2);
    expect(before.goals).toBe(beforeCounts.goals + 2);
    expect(before.sessions).toBe(beforeCounts.sessions + 3);
    expect(before.articles).toBe(beforeCounts.articles + 2);
    expect(before.sleepEntries).toBe(beforeCounts.sleepEntries + 1);
    const response = await request('/dashboard/summary');
    expect(response.status).toBe(200);
    const after = {
      tasks: await prisma.task.count({ where: { accountId } }),
      taskOutcomes: await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } }),
      occurrences: await prisma.routineOccurrence.count({ where: { routineVersion: { routine: { accountId } } } }),
      water: await prisma.waterEntry.count({ where: { accountId } }),
      goals: await prisma.waterGoalHistory.count({ where: { accountId } }),
      sessions: await prisma.trainingSession.count({ where: { accountId } }),
      articles: await prisma.knowledgeArticle.count({ where: { accountId } }),
      revisions: await prisma.knowledgeArticleRevision.count({ where: { accountId } }),
      attachments: await prisma.knowledgeAttachment.count({ where: { accountId } }),
      sleepEntries: await prisma.sleepEntry.count({ where: { accountId } }),
      sleepGoals: await prisma.sleepGoalHistory.count({ where: { accountId } }),
    };
    expect(after).toEqual(before);
  });
});
