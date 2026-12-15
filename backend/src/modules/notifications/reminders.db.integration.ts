/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { PrismaClient } from '@prisma/client';
import type { Server } from 'node:http';
import { addCalendarDays, currentSriLankaDate, dateTimeInZone } from '../../shared/tracking-time.js';
import { toDatabaseTime, isoWeekdayForDate } from '../timetable/time.js';
import { evaluateReminders, listNotifications, savePreferences } from './service.js';
import { evaluatorLimit } from './routes.js';
import { updateTask } from '../tasks/service.js';
import { createWaterEntry } from '../water/service.js';

const expectedHost = 'sathsec-zen-reminders-it-db';
const expectedDatabase = 'sathsec_zen_reminders_it';
const runtimeRole = 'sathsec_zen_reminders_it_runtime';
const bootstrapRole = 'sathsec_zen_reminders_it_bootstrap';
const migratorRole = 'sathsec_zen_reminders_it_migrator';
const expectedMarker = 'sathsec-zen-reminders-integration-only';
const origin = 'http://localhost:5174';
const approved = process.env.ZEN_REMINDERS_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
function isolatedUrl(value: string, role: string): URL {
  const url = new URL(value);
  if (!approved || url.hostname !== expectedHost || url.port !== '5432' || url.pathname !== `/${expectedDatabase}` || decodeURIComponent(url.username) !== role) {
    throw new Error('Refusing reminder integration access outside the verified isolated database role and target.');
  }
  return url;
}
isolatedUrl(process.env.DATABASE_URL ?? '', runtimeRole);
const bootstrapUrl = isolatedUrl(process.env.ZEN_REMINDERS_IT_BOOTSTRAP_URL ?? '', bootstrapRole);
const fixtureUrl = isolatedUrl(process.env.ZEN_REMINDERS_IT_FIXTURE_URL ?? '', migratorRole);
const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
let prisma: PrismaClient;
let bootstrapPool: InstanceType<typeof Pool>;
let fixturePool: InstanceType<typeof Pool>;
let server: Server;
let api = '';
let accountId = '';
let csrf = '';
let ownerToken = '';
let app: typeof import('../../app.js').app;
const accountIds: string[] = [];

async function removeSyntheticOwners(): Promise<void> {
  if (!accountIds.length) return;
  await fixturePool.query('DELETE FROM routine_occurrences o USING routine_versions v, routines r WHERE o.routine_version_id=v.id AND v.routine_id=r.id AND r.account_id=ANY($1::uuid[])', [accountIds]);
  await fixturePool.query('DELETE FROM routine_exceptions e USING routine_versions v, routines r WHERE e.routine_version_id=v.id AND v.routine_id=r.id AND r.account_id=ANY($1::uuid[])', [accountIds]);
  await fixturePool.query('DELETE FROM routine_versions v USING routines r WHERE v.routine_id=r.id AND r.account_id=ANY($1::uuid[])', [accountIds]);
  await fixturePool.query('DELETE FROM routines WHERE account_id=ANY($1::uuid[])', [accountIds]);
  await fixturePool.query('DELETE FROM accounts WHERE id=ANY($1::uuid[])', [accountIds]);
  accountIds.length = 0;
}

function headers(unsafe = false): Record<string, string> {
  const token = ownerToken;
  const csrfToken = csrf;
  return { Cookie: `sathsec_zen_session=${token}; sathsec_zen_csrf=${csrfToken}`, ...(unsafe ? { Origin: origin, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' } : {}) };
}
function request(path: string, init?: RequestInit) {
  return fetch(`${api}${path}`, { ...init, headers: { ...headers(init?.method !== undefined && init.method !== 'GET'), ...(init?.headers ?? {}) } });
}
const defaultPreferences = {
  modules: { tasks: false, timetable: false, water: false, sleep: false },
  taskMinutes: 30, timetableMinutes: 15, waterMinutes: 60, sleepMinutes: 30,
  preferredBedtime: '22:30', quietStart: '23:00', quietEnd: '06:00',
};
async function save(patch: Partial<Omit<typeof defaultPreferences, 'modules'>> & { modules?: Partial<typeof defaultPreferences.modules> } = {}) {
  return request('/notifications/preferences', { method: 'PUT', body: JSON.stringify({ ...defaultPreferences, ...patch, modules: { ...defaultPreferences.modules, ...(patch.modules ?? {}) } }) });
}
async function evaluate() { return request('/notifications/evaluate', { method: 'POST', body: '{}' }); }
async function createOwner(label: string): Promise<{ id: string; token: string; csrfToken: string }> {
  const id = randomUUID();
  await bootstrapPool.query('INSERT INTO accounts (id, singleton_key, username, display_name, password_hash, created_at, updated_at) VALUES ($1::uuid, 1, $2, $3, $4, now(), now())', [id, `m17-${label}-${randomUUID()}`, `Synthetic ${label}`, 'not-a-login-credential']);
  accountIds.push(id);
  const session = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  await prisma.session.create({ data: { accountId: id, tokenHash: sha256(session), csrfTokenHash: sha256(csrfToken), expiresAt: new Date(Date.now() + 86_400_000), absoluteExpiresAt: new Date(Date.now() + 604_800_000) } });
  await prisma.appSettings.create({ data: { accountId: id, timezone: 'Asia/Colombo' } });
  return { id, token: session, csrfToken };
}

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent'; process.env.TRUSTED_ORIGINS = origin;
  const db = await import('../../db/prisma.js'); prisma = db.prisma;
  bootstrapPool = new Pool({ connectionString: bootstrapUrl.toString(), max: 2, connectionTimeoutMillis: 5000 });
  fixturePool = new Pool({ connectionString: fixtureUrl.toString(), max: 4, connectionTimeoutMillis: 5000 });
  await prisma.$connect();
  const identity = await prisma.$queryRaw<Array<{ database: string; role: string; marker: string | null; superuser: boolean; createDb: boolean; createSchema: boolean; readMigrations: boolean }>>`
    SELECT current_database() AS database, current_user AS role, shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser,
      has_database_privilege(current_user,current_database(),'CREATE') AS "createDb",
      has_schema_privilege(current_user,'public','CREATE') AS "createSchema",
      has_table_privilege(current_user,'public._prisma_migrations','SELECT') AS "readMigrations"
    FROM pg_database WHERE datname=current_database()`;
  const row = identity[0];
  if (!row || row.database !== expectedDatabase || row.role !== runtimeRole || row.marker !== expectedMarker || row.superuser || row.createDb || row.createSchema || row.readMigrations) throw new Error('Reminder runtime role or isolated database privilege boundary did not match.');
  const migrationCount = await fixturePool.query('SELECT count(*)::int AS count, count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS successful, count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int AS failed FROM public._prisma_migrations');
  if (migrationCount.rows[0]?.count !== 9 || migrationCount.rows[0]?.successful !== 9 || migrationCount.rows[0]?.failed !== 0) throw new Error('Isolated database does not have exactly nine successful migrations.');
  const { app: loadedApp } = await import('../../app.js'); app = loadedApp;
  server = await new Promise<Server>((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Reminder API failed to bind loopback.');
  api = `http://127.0.0.1:${address.port}/api/v1`;
}, 60_000);

beforeEach(async () => {
  await removeSyntheticOwners();
  const owner = await createOwner('owner'); accountId = owner.id; ownerToken = owner.token; csrf = owner.csrfToken;
});

afterAll(async () => {
  if (accountIds.length && prisma) await removeSyntheticOwners();
  if (prisma) await prisma.$disconnect();
  if (bootstrapPool) await bootstrapPool.end(); if (fixturePool) await fixturePool.end();
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

describe('M17 reminders against isolated PostgreSQL', () => {
  it('uses disabled defaults without creating preferences and enforces API security', async () => {
    expect((await request('/notifications/preferences')).status).toBe(200);
    const unauth = await fetch(`${api}/notifications/preferences`); expect(unauth.status).toBe(401);
    const response = await request('/notifications/preferences');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect((await response.json() as any).preferences).toMatchObject({ modules: defaultPreferences.modules, taskMinutes: 30, timetableMinutes: 15, waterMinutes: 60, sleepMinutes: 30, preferredBedtime: '22:30', quietStart: '23:00', quietEnd: '06:00', timezone: 'Asia/Colombo' });
    expect(await prisma.notificationPreference.count({ where: { accountId } })).toBe(0);
    expect((await evaluate()).status).toBe(200);
    expect(await prisma.notificationPreference.count({ where: { accountId } })).toBe(0);
    expect((await request('/notifications/preferences', { method: 'PUT', body: JSON.stringify(defaultPreferences), headers: { Origin: origin, 'X-CSRF-Token': 'invalid', 'Content-Type': 'application/json' } })).status).toBe(403);
    expect((await request('/notifications/preferences', { method: 'PUT', body: JSON.stringify(defaultPreferences), headers: { Origin: 'https://evil.invalid', 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } })).status).toBe(403);
    expect((await save({ taskMinutes: 0 })).status).toBe(422);
    const revokedToken = randomBytes(32).toString('base64url');
    await prisma.session.create({ data: { accountId, tokenHash: sha256(revokedToken), csrfTokenHash: sha256(randomBytes(32).toString('base64url')), expiresAt: new Date(Date.now() - 1000), absoluteExpiresAt: new Date(Date.now() + 60_000) } });
    expect((await fetch(`${api}/notifications/preferences`, { headers: { Cookie: `sathsec_zen_session=${revokedToken}` } })).status).toBe(401);
    const revokedSessionToken = randomBytes(32).toString('base64url');
    await prisma.session.create({ data: { accountId, tokenHash: sha256(revokedSessionToken), csrfTokenHash: sha256(randomBytes(32).toString('base64url')), expiresAt: new Date(Date.now() + 86_400_000), absoluteExpiresAt: new Date(Date.now() + 604_800_000), revokedAt: new Date() } });
    expect((await fetch(`${api}/notifications/preferences`, { headers: { Cookie: `sathsec_zen_session=${revokedSessionToken}` } })).status).toBe(401);
  });

  it('honors Colombo quiet-hour cutovers and does not replay a task reminder suppressed within quiet time', async () => {
    await save({ modules: { ...defaultPreferences.modules, tasks: true } });
    const deadline = dateTimeInZone('2026-12-14', '23:30', 'Asia/Colombo');
    await prisma.task.create({ data: { accountId, title: 'Quiet-hour boundary task', deadline } });
    const beforeQuiet = dateTimeInZone('2026-12-14', '22:59', 'Asia/Colombo');
    expect((await evaluateReminders(accountId, beforeQuiet)).created).toHaveLength(0);
    for (const local of [['2026-12-14', '23:00'], ['2026-12-15', '00:00'], ['2026-12-15', '05:59']] as const) {
      expect((await evaluateReminders(accountId, dateTimeInZone(local[0], local[1], 'Asia/Colombo'))).created).toHaveLength(0);
    }
    const startQuietEnd = dateTimeInZone('2026-12-15', '06:00', 'Asia/Colombo');
    const morningDeadline = dateTimeInZone('2026-12-15', '06:30', 'Asia/Colombo');
    await prisma.task.create({ data: { accountId, title: 'Quiet-hour end task', deadline: morningDeadline } });
    expect((await evaluateReminders(accountId, startQuietEnd)).created).toHaveLength(1);
  });

  it('persists preferences per owner and keeps a disable operation from deleting history', async () => {
    const enabled = await save({ modules: { ...defaultPreferences.modules, tasks: true } }); expect(enabled.status).toBe(200);
    expect((await request('/notifications/preferences')).status).toBe(200);
    const prefs = (await (await request('/notifications/preferences')).json() as any).preferences;
    expect(prefs.modules).toEqual({ tasks: true, timetable: false, water: false, sleep: false });
    const deadline = new Date(Date.now() + 10 * 60_000);
    await prisma.task.create({ data: { accountId, title: 'Synthetic due task', deadline, scheduledDate: new Date(`${currentSriLankaDate()}T00:00:00Z`) } });
    expect((await (await evaluate()).json() as any).created).toHaveLength(1);
    expect((await save()).status).toBe(200);
    expect((await (await evaluate()).json() as any).created).toHaveLength(0);
    expect(await prisma.notification.count({ where: { accountId } })).toBe(1);
    const disabledItem = (await (await request('/notifications')).json() as any).items[0];
    expect(disabledItem.active).toBe(false);
    expect(disabledItem.dismissedAt).toBeTruthy();
    expect((await save({ modules: { tasks: true } })).status).toBe(200);
    expect((await (await request('/notifications')).json() as any).items[0].active).toBe(false);
  });

  it('merges concurrent partial preference updates under the account lock', async () => {
    const update = (body: unknown) => request('/notifications/preferences', { method: 'PUT', body: JSON.stringify(body) });
    const results = await Promise.all([update({ modules: { tasks: true } }), update({ modules: { water: true } })]);
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    const preferences = (await (await request('/notifications/preferences')).json() as any).preferences;
    expect(preferences.modules).toEqual({ tasks: true, timetable: false, water: true, sleep: false });
  });

  it('keeps bounded notification history, read state, and idempotent dismissal persistent', async () => {
    await save({ modules: { ...defaultPreferences.modules, tasks: true } });
    await prisma.task.create({ data: { accountId, title: 'Dismissal persistence task', deadline: new Date(Date.now() + 10 * 60_000) } });
    const created = (await (await evaluate()).json() as any).created[0];
    expect(created?.id).toBeTruthy();
    const notification = await prisma.notification.findUniqueOrThrow({ where: { id: created.id } });
    const before = await prisma.notification.count({ where: { accountId } });
    expect((await request('/notifications?limit=999')).status).toBe(422);
    expect((await (await request('/notifications?limit=1')).json() as any).items).toHaveLength(1);
    expect(await prisma.notification.count({ where: { accountId } })).toBe(before);
    const read = await request(`/notifications/${notification.id}/read`, { method: 'POST', body: JSON.stringify({ confirm: true }) });
    expect(read.status).toBe(204);
    const lock = await fixturePool.connect();
    await lock.query('BEGIN'); await lock.query('SELECT id FROM accounts WHERE id=$1::uuid FOR UPDATE', [accountId]);
    const waitingEvaluation = evaluateReminders(accountId);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const dismissed = await request(`/notifications/${notification.id}/dismiss`, { method: 'POST', body: JSON.stringify({ confirm: true }) });
    expect(dismissed.status).toBe(204);
    await lock.query('COMMIT'); lock.release();
    expect((await waitingEvaluation).created).toHaveLength(0);
    expect((await request(`/notifications/${notification.id}/dismiss`, { method: 'POST', body: JSON.stringify({ confirm: true }) })).status).toBe(204);
    const persisted = await prisma.notification.findUnique({ where: { id: notification.id } });
    expect(persisted?.readAt).toBeInstanceOf(Date);
    expect(persisted?.dismissedAt).toBeInstanceOf(Date);
    expect((await (await evaluate()).json() as any).created).toHaveLength(0);
    expect(await prisma.notification.count({ where: { accountId } })).toBe(before);
    expect(await listNotifications(randomUUID(), 20)).toMatchObject({ items: [], nextCursor: null });
  });

  it('deduplicates concurrent evaluations on real independent PostgreSQL transactions', async () => {
    await save({ modules: { ...defaultPreferences.modules, tasks: true } });
    const task = await prisma.task.create({ data: { accountId, title: 'Concurrent reminder task', deadline: new Date(Date.now() + 12 * 60_000), scheduledDate: new Date(`${currentSriLankaDate()}T00:00:00Z`) } });
    await prisma.task.createMany({ data: [
      { accountId, title: 'Completed excluded task', status: 'COMPLETED', completedAt: new Date(), deadline: task.deadline },
      { accountId, title: 'Missed excluded task', status: 'MISSED', deadline: task.deadline },
      { accountId, title: 'Cancelled excluded task', status: 'CANCELLED', deadline: task.deadline },
      { accountId, title: 'Archived excluded task', status: 'COMPLETED', completedAt: new Date(), archivedAt: new Date(), deadline: task.deadline },
      { accountId, title: 'No deadline excluded task', status: 'PENDING' },
      { accountId, title: 'Expired deadline excluded task', status: 'PENDING', deadline: new Date(Date.now() - 60_000) },
    ] });
    const taskCount = await prisma.task.count({ where: { accountId } });
    const outcomeCount = await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } });
    evaluatorLimit.resetKey('127.0.0.1'); evaluatorLimit.resetKey('::ffff:127.0.0.1');
    const responses = await Promise.all(Array.from({ length: 8 }, () => evaluate()));
    expect(responses.every((response) => response.status === 200)).toBe(true);
    const totalReported = (await Promise.all(responses.map(async (response) => (await response.json() as any).created.length))).reduce((a, b) => a + b, 0);
    expect(totalReported).toBe(1);
    expect(await prisma.notification.count({ where: { accountId, dedupeKey: { contains: `task:${task.id}:` } } })).toBe(1);
    expect(await prisma.task.count({ where: { accountId } })).toBe(taskCount);
    expect(await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } })).toBe(outcomeCount);
    expect((await request(`/notifications/${randomUUID()}/dismiss`, { method: 'POST', body: JSON.stringify({ confirm: true }) })).status).toBe(404);
  });

  it('serializes an application preference disable before a waiting evaluation and binds reads to the owner', async () => {
    await save({ modules: { ...defaultPreferences.modules, tasks: true } });
    await prisma.task.create({ data: { accountId, title: 'Preference race task', deadline: new Date(Date.now() + 15 * 60_000) } });
    const lock = await fixturePool.connect();
    await lock.query('BEGIN'); await lock.query('SELECT id FROM accounts WHERE id=$1::uuid FOR UPDATE', [accountId]);
    const disabling = savePreferences(accountId, { modules: { tasks: false } });
    await new Promise((resolve) => setTimeout(resolve, 120));
    const waitingEvaluation = evaluateReminders(accountId);
    await lock.query('COMMIT'); lock.release();
    await disabling;
    expect((await waitingEvaluation).created).toHaveLength(0);
    const unknownAccount = randomUUID();
    expect((await listNotifications(unknownAccount, 20)).items).toEqual([]);
    expect((await evaluateReminders(unknownAccount)).created).toEqual([]);
    expect((await request(`/notifications?accountId=${unknownAccount}`)).status).toBe(422);
  });

  it('rechecks deadline changes and recent Water intake after waiting on the shared owner lock', async () => {
    await save({ modules: { ...defaultPreferences.modules, tasks: true } });
    const task = await prisma.task.create({ data: { accountId, title: 'Deadline mutation race', deadline: new Date(Date.now() + 12 * 60_000) } });
    const lock = await fixturePool.connect();
    await lock.query('BEGIN'); await lock.query('SELECT id FROM accounts WHERE id=$1::uuid FOR UPDATE', [accountId]);
    const currentTask = await prisma.task.findUniqueOrThrow({ where: { id: task.id }, select: { updatedAt: true } });
    const changingTask = updateTask(accountId, task.id, { expectedUpdatedAt: currentTask.updatedAt.toISOString(), deadlineDate: addCalendarDays(currentSriLankaDate(), 2) } as any);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const waitingTaskEvaluation = evaluateReminders(accountId);
    await lock.query('COMMIT'); lock.release();
    await changingTask;
    expect((await waitingTaskEvaluation).created).toHaveLength(0);

    const today = currentSriLankaDate();
    await save({ modules: { tasks: false, water: true }, waterMinutes: 60 });
    await prisma.waterGoalHistory.create({ data: { accountId, effectiveDate: new Date(`${today}T00:00:00Z`), goalMl: 3000 } });
    const waterLock = await fixturePool.connect();
    await waterLock.query('BEGIN'); await waterLock.query('SELECT id FROM accounts WHERE id=$1::uuid FOR UPDATE', [accountId]);
    const changingWater = createWaterEntry(accountId, { amountMl: 250, occurredAt: new Date().toISOString() } as any);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const waitingWaterEvaluation = evaluateReminders(accountId);
    await waterLock.query('COMMIT'); waterLock.release();
    await changingWater;
    expect((await waitingWaterEvaluation).created.length).toBeLessThanOrEqual(1);
    const inboxAfterWater = await listNotifications(accountId, 20);
    expect(inboxAfterWater.items.filter((item: any) => item.type === 'WATER_REMINDER' && item.active)).toHaveLength(0);
  });

  it('evaluates deterministic water slots and sleep bedtime without replaying expired windows', async () => {
    await save({ modules: { ...defaultPreferences.modules, water: true, sleep: true } });
    const fixedDate = '2026-12-14';
    expect((await evaluateReminders(accountId, dateTimeInZone(fixedDate, '07:00', 'Asia/Colombo'))).created.some((item) => item.type === 'WATER_REMINDER')).toBe(false);
    expect(await prisma.waterGoalHistory.count({ where: { accountId } })).toBe(0);
    await prisma.waterGoalHistory.create({ data: { accountId, effectiveDate: new Date(`${fixedDate}T00:00:00Z`), goalMl: 2000 } });
    const atWater = dateTimeInZone(fixedDate, '07:00', 'Asia/Colombo');
    expect((await evaluateReminders(accountId, atWater)).created.some((item) => item.type === 'WATER_REMINDER')).toBe(true);
    expect((await evaluateReminders(accountId, atWater)).created.filter((item) => item.type === 'WATER_REMINDER')).toHaveLength(0);
    await prisma.waterEntry.create({ data: { accountId, amountMl: 2000, occurredAt: dateTimeInZone(fixedDate, '08:00', 'Asia/Colombo'), localDate: new Date(`${fixedDate}T00:00:00Z`) } });
    expect((await evaluateReminders(accountId, dateTimeInZone(fixedDate, '08:30', 'Asia/Colombo'))).created.some((item) => item.type === 'WATER_REMINDER')).toBe(false);
    expect((await evaluateReminders(accountId, dateTimeInZone(fixedDate, '09:00', 'Asia/Colombo'))).created.some((item) => item.type === 'WATER_REMINDER')).toBe(false);
    expect(await prisma.waterGoalHistory.count({ where: { accountId } })).toBe(1);
    const atBedtimePrompt = dateTimeInZone(fixedDate, '22:00', 'Asia/Colombo');
    expect((await evaluateReminders(accountId, atBedtimePrompt)).created.some((item) => item.type === 'BEDTIME_REMINDER')).toBe(true);
    const nextMorning = dateTimeInZone('2026-12-15', '07:00', 'Asia/Colombo');
    expect((await evaluateReminders(accountId, nextMorning)).created.some((item) => item.type === 'BEDTIME_REMINDER')).toBe(false);
    const notifications = await prisma.notification.findMany({ where: { accountId }, select: { dedupeKey: true } });
    expect(notifications.some((item) => item.dedupeKey.includes('water:2026-12-14:1'))).toBe(true);
  });

  it('creates only timetable reminders for scheduled training and never creates occurrences', async () => {
    const today = currentSriLankaDate();
    const start = new Date(Date.now() + 8 * 60_000);
    const localStart = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(start);
    const [hour, minute] = localStart.split(':').map(Number);
    const endMinute = hour! * 60 + minute! + 30;
    const end = `${String(Math.floor(endMinute / 60) % 24).padStart(2, '0')}:${String(endMinute % 60).padStart(2, '0')}`;
    const isoDay = isoWeekdayForDate(today);
    await prisma.routine.create({ data: { accountId, title: 'Synthetic scheduled yoga', versions: { create: { version: 1, effectiveStart: new Date(`${today}T00:00:00Z`), weekdays: [isoDay === 7 ? 0 : isoDay], startTime: toDatabaseTime(localStart), endTime: toDatabaseTime(end), reminderMinutes: 15 } } } });
    await save({ modules: { ...defaultPreferences.modules, timetable: true } });
    const before = await prisma.routineOccurrence.count({ where: { routineVersion: { routine: { accountId } } } });
    const response = await evaluateReminders(accountId);
    expect(response.created.some((item: any) => item.type === 'UPCOMING_ACTIVITY')).toBe(true);
    expect(await prisma.routineOccurrence.count({ where: { routineVersion: { routine: { accountId } } } })).toBe(before);
  });

  it('keeps task, outcome, timetable, water, sleep, training and knowledge fixtures unchanged during evaluation', async () => {
    await save();
    const before = {
      tasks: await prisma.task.count({ where: { accountId } }), outcomes: await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } }),
      routines: await prisma.routine.count({ where: { accountId } }), occurrences: await prisma.routineOccurrence.count({ where: { routineVersion: { routine: { accountId } } } }),
      water: await prisma.waterEntry.count({ where: { accountId } }), waterGoals: await prisma.waterGoalHistory.count({ where: { accountId } }),
      sleep: await prisma.sleepEntry.count({ where: { accountId } }), sleepGoals: await prisma.sleepGoalHistory.count({ where: { accountId } }),
      training: await prisma.trainingSession.count({ where: { accountId } }), articles: await prisma.knowledgeArticle.count({ where: { accountId } }),
    };
    const dashboard = await request('/dashboard/summary');
    expect(dashboard.status).toBe(200);
    expect(dashboard.headers.get('cache-control')).toContain('no-store');
    expect((await dashboard.json() as any).timezone).toBe('Asia/Colombo');
    await evaluate();
    expect({
      tasks: await prisma.task.count({ where: { accountId } }), outcomes: await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } }),
      routines: await prisma.routine.count({ where: { accountId } }), occurrences: await prisma.routineOccurrence.count({ where: { routineVersion: { routine: { accountId } } } }),
      water: await prisma.waterEntry.count({ where: { accountId } }), waterGoals: await prisma.waterGoalHistory.count({ where: { accountId } }),
      sleep: await prisma.sleepEntry.count({ where: { accountId } }), sleepGoals: await prisma.sleepGoalHistory.count({ where: { accountId } }),
      training: await prisma.trainingSession.count({ where: { accountId } }), articles: await prisma.knowledgeArticle.count({ where: { accountId } }),
    }).toEqual(before);
  });

  it('keeps M17 notification data and M10 module reads compatible on the exact rollback API image', async () => {
    const rollbackApi = process.env.ZEN_REMINDERS_M10_COMPAT_URL;
    if (!rollbackApi?.startsWith('http://sathsec-zen-reminders-it-m10-api:4000/api/v1')) throw new Error('Exact isolated M10 rollback API target was not supplied.');
    await save({ modules: { ...defaultPreferences.modules, tasks: true } });
    const task = await prisma.task.create({ data: { accountId, title: 'M10 compatibility synthetic task', deadline: new Date(Date.now() + 10 * 60_000) } });
    const note = await prisma.notification.create({ data: { accountId, type: 'TASK_DEADLINE', dedupeKey: `${accountId}:TASK_DEADLINE:task:${task.id}:${task.deadline!.toISOString()}`, title: 'Synthetic preserved reminder', body: 'Synthetic only' } });
    const before = {
      notifications: await prisma.notification.count({ where: { accountId } }), preferences: await prisma.notificationPreference.count({ where: { accountId } }),
      tasks: await prisma.task.count({ where: { accountId } }), outcomes: await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } }),
      routines: await prisma.routine.count({ where: { accountId } }), water: await prisma.waterEntry.count({ where: { accountId } }),
      sleep: await prisma.sleepEntry.count({ where: { accountId } }), training: await prisma.trainingSession.count({ where: { accountId } }),
      articles: await prisma.knowledgeArticle.count({ where: { accountId } }),
    };
    let readyStatus = 0;
    let readyBody = '';
    for (let attempt = 0; attempt < 30 && readyStatus !== 200; attempt += 1) {
      try { const response = await fetch(`${rollbackApi}/health/ready`); readyStatus = response.status; if (readyStatus !== 200) readyBody = await response.text(); } catch { await new Promise((resolve) => setTimeout(resolve, 500)); }
    }
    expect(readyStatus, `M10 readiness returned: ${readyBody}`).toBe(200);
    expect((await fetch(`${rollbackApi}/health/live`)).status).toBe(200);
    for (const path of ['/tasks', '/timetable/current', '/water', '/sleep/overview', '/training/exercises', '/knowledge/articles', '/dashboard/summary', '/auth/sessions', '/auth/login-history']) {
      const response = await fetch(`${rollbackApi}${path}`, { headers: { Cookie: `sathsec_zen_session=${ownerToken}; sathsec_zen_csrf=${csrf}` } });
      expect(response.status, `M10 rollback route ${path}`).toBe(200);
    }
    expect(await prisma.notification.findUnique({ where: { id: note.id } })).not.toBeNull();
    expect({
      notifications: await prisma.notification.count({ where: { accountId } }), preferences: await prisma.notificationPreference.count({ where: { accountId } }),
      tasks: await prisma.task.count({ where: { accountId } }), outcomes: await prisma.taskOutcomeHistory.count({ where: { task: { accountId } } }),
      routines: await prisma.routine.count({ where: { accountId } }), water: await prisma.waterEntry.count({ where: { accountId } }),
      sleep: await prisma.sleepEntry.count({ where: { accountId } }), training: await prisma.trainingSession.count({ where: { accountId } }),
      articles: await prisma.knowledgeArticle.count({ where: { accountId } }),
    }).toEqual(before);
  });
});
