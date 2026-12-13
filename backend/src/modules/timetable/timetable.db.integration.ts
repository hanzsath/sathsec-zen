/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { PrismaClient } from '@prisma/client';
import type { Server } from 'node:http';
import { addLocalDays, dbDate, isoWeekdayForDate, localDateForNow, toDatabaseTime } from './time.js';
import { getCurrentAndNext, summarizeTimetable } from './service.js';
import { localToday } from '../tasks/dates.js';

const archiveProfile = process.env.ZEN_TIMETABLE_IT_PROFILE === 'm54b-archive';
const expectedHost = archiveProfile ? 'sathsec-zen-archive-it-db' : 'sathsec-zen-timetable-it-db';
const expectedDatabase = archiveProfile ? 'sathsec_zen_archive_it' : 'sathsec_zen_timetable_it';
const expectedRuntimeRole = 'sathsec_zen_timetable_it_runtime';
const expectedBootstrapRole = 'sathsec_zen_timetable_it_bootstrap';
const expectedMarker = archiveProfile ? 'sathsec-zen-archive-integration-only' : 'sathsec-zen-timetable-integration-only';
const approved = process.env.ZEN_TIMETABLE_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
function verifyUrl(value: string, username: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Timetable integration database URL is unavailable.'); }
  if (!approved || !['postgresql:', 'postgres:'].includes(url.protocol) || url.hostname !== expectedHost || url.port !== '5432' || url.pathname !== `/${expectedDatabase}` || decodeURIComponent(url.username) !== username) {
    throw new Error('Refusing timetable integration tests: approval flag, host, database, port or role is not the isolated target.');
  }
  return url;
}
verifyUrl(process.env.DATABASE_URL ?? '', expectedRuntimeRole);
const bootstrapUrl = verifyUrl(process.env.ZEN_TIMETABLE_IT_BOOTSTRAP_URL ?? '', expectedBootstrapRole);
const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const origin = 'http://localhost:5174';
const fixedNow = new Date('2026-11-26T19:30:00.000Z'); // Friday 01:00 in Asia/Colombo.
const fixedToday = localDateForNow(fixedNow, 'Asia/Colombo');

let prisma: PrismaClient;
let bootstrapPool: InstanceType<typeof Pool>;
let fixturePool: InstanceType<typeof Pool>;
let server: Server;
let baseUrl = '';
let accountId = '';
let cookie = '';
let csrf = '';
let isolatedDatabaseVerified = false;
let app: typeof import('../../app.js').app;

async function assertIsolatedDatabase(): Promise<void> {
  const identity = await prisma.$queryRaw<Array<{
    database: string; role: string; marker: string | null; superuser: boolean;
    canCreateDatabase: boolean; canCreateSchema: boolean; canReadMigrations: boolean;
    canInsertRoutines: boolean; canWriteTasks: boolean;
  }>>`
    SELECT current_database() AS database, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
      has_database_privilege(current_user, current_database(), 'CREATE') AS "canCreateDatabase",
      has_schema_privilege(current_user, 'public', 'CREATE') AS "canCreateSchema",
      has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS "canReadMigrations",
      has_table_privilege(current_user, 'public.routines', 'INSERT') AS "canInsertRoutines",
      has_table_privilege(current_user, 'public.tasks', 'INSERT') AS "canWriteTasks"
    FROM pg_database WHERE datname = current_database()
  `;
  const runtime = identity[0];
  if (!runtime || runtime.database !== expectedDatabase || runtime.role !== expectedRuntimeRole || runtime.marker !== expectedMarker || runtime.superuser ||
      runtime.canCreateDatabase || runtime.canCreateSchema || runtime.canReadMigrations || !runtime.canInsertRoutines || !runtime.canWriteTasks) {
    throw new Error('Refusing timetable integration tests: isolated runtime database identity or privileges failed.');
  }
  const bootstrap = await bootstrapPool.query(`
    SELECT current_database() AS database, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
      has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_database,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_schema,
      has_table_privilege(current_user, 'public.accounts', 'INSERT') AS can_insert_account,
      has_table_privilege(current_user, 'public.app_settings', 'INSERT') AS can_insert_settings,
      has_table_privilege(current_user, 'public.sessions', 'INSERT') AS can_insert_session,
      has_table_privilege(current_user, 'public.routines', 'INSERT') AS can_insert_routine
    FROM pg_database WHERE datname = current_database()
  `);
  const fixture = bootstrap.rows[0];
  if (!fixture || fixture.database !== expectedDatabase || fixture.role !== expectedBootstrapRole || fixture.marker !== expectedMarker || fixture.superuser ||
      fixture.can_create_database || fixture.can_create_schema || !fixture.can_insert_account || !fixture.can_insert_settings || !fixture.can_insert_session || fixture.can_insert_routine) {
    throw new Error('Refusing timetable integration tests: restricted synthetic-owner bootstrap role verification failed.');
  }
  const [accounts, routines, categories, tasks, sessions] = await Promise.all([
    prisma.account.count(), prisma.routine.count(), prisma.category.count(), prisma.task.count(), prisma.session.count(),
  ]);
  if ([accounts, routines, categories, tasks, sessions].some((count) => count !== 0)) {
    throw new Error('Refusing timetable integration tests: isolated database is not fresh.');
  }
  isolatedDatabaseVerified = true;
}

async function clearSyntheticRecords(): Promise<void> {
  await fixturePool.query('DELETE FROM task_outcome_history');
  await fixturePool.query('DELETE FROM tasks WHERE recovery_of_task_id IS NOT NULL');
  await fixturePool.query('DELETE FROM tasks');
  await fixturePool.query('DELETE FROM routine_occurrences');
  await prisma.routineException.deleteMany();
  await prisma.routineVersion.deleteMany();
  await prisma.task.deleteMany();
  await prisma.routine.deleteMany();
  await prisma.category.deleteMany();
  await prisma.session.deleteMany();
  await prisma.appSettings.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.notificationPreference.deleteMany();
  await prisma.waterEntry.deleteMany();
  await prisma.waterGoalHistory.deleteMany();
  await prisma.sleepEntry.deleteMany();
  await prisma.sleepGoalHistory.deleteMany();
  await prisma.securityEvent.deleteMany();
  await prisma.loginAttempt.deleteMany();
  await prisma.account.deleteMany();
}

async function createSyntheticOwner(): Promise<void> {
  accountId = randomUUID();
  await bootstrapPool.query(`
    INSERT INTO accounts (id, singleton_key, username, display_name, password_hash, created_at, updated_at)
    VALUES ($1::uuid, 1, $2, 'Synthetic timetable owner', 'not-a-login-credential', now(), now())
  `, [accountId, `timetable-it-${randomUUID()}`]);
  await bootstrapPool.query('INSERT INTO app_settings (id, account_id, timezone, created_at, updated_at) VALUES ($1::uuid, $2::uuid, $3, now(), now())', [randomUUID(), accountId, 'Asia/Colombo']);
  const sessionToken = randomBytes(32).toString('base64url');
  csrf = randomBytes(32).toString('base64url');
  await prisma.session.create({ data: {
    accountId, tokenHash: sha256(sessionToken), csrfTokenHash: sha256(csrf),
    expiresAt: new Date(Date.now() + 86_400_000), absoluteExpiresAt: new Date(Date.now() + 604_800_000),
  } });
  cookie = `sathsec_zen_session=${sessionToken}; sathsec_zen_csrf=${csrf}`;
}

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent';
  process.env.TRUSTED_ORIGINS = origin;
  const database = await import('../../db/prisma.js');
  prisma = database.prisma;
  bootstrapPool = new Pool({ connectionString: bootstrapUrl.toString(), max: 2, connectionTimeoutMillis: 5000 });
  const fixtureUrl = new URL(process.env.ZEN_TIMETABLE_IT_FIXTURE_URL ?? '');
  if (fixtureUrl.hostname !== expectedHost || fixtureUrl.port !== '5432' || fixtureUrl.pathname !== `/${expectedDatabase}` || decodeURIComponent(fixtureUrl.username) !== 'sathsec_zen_timetable_it_migrator') throw new Error('Refusing timetable fixture cleanup: migrator URL is not the isolated test database.');
  fixturePool = new Pool({ connectionString: fixtureUrl.toString(), max: 1, connectionTimeoutMillis: 5000 });
  const fixtureIdentity = await fixturePool.query(`SELECT current_database() AS database, current_user AS role, shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname=current_database()`);
  if (fixtureIdentity.rows[0]?.database !== expectedDatabase || fixtureIdentity.rows[0]?.role !== 'sathsec_zen_timetable_it_migrator' || fixtureIdentity.rows[0]?.marker !== expectedMarker) throw new Error('Refusing timetable fixture cleanup: isolated migrator identity check failed.');
  await prisma.$connect();
  await assertIsolatedDatabase();
  ({ app } = await import('../../app.js'));
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Timetable integration API failed to bind loopback.');
  baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
}, 60_000);

beforeEach(async () => {
  if (!isolatedDatabaseVerified) throw new Error('Isolated database verification did not complete.');
  await clearSyntheticRecords();
  await createSyntheticOwner();
});

afterAll(async () => {
  if (prisma && isolatedDatabaseVerified) await clearSyntheticRecords();
  if (bootstrapPool) await bootstrapPool.end();
  if (fixturePool) await fixturePool.end();
  if (prisma) await prisma.$disconnect();
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function headers(unsafe = false): Record<string, string> {
  return { Cookie: cookie, ...(unsafe ? { Origin: origin, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : {}) };
}
function postActivity(input: Record<string, unknown>, requestHeaders = headers(true)) {
  return fetch(`${baseUrl}/timetable`, { method: 'POST', headers: requestHeaders, body: JSON.stringify(input) });
}
function patchActivity(id: string, expectedUpdatedAt: string, changes: Record<string, unknown>, requestHeaders = headers(true)) {
  return fetch(`${baseUrl}/timetable/${id}`, { method: 'PATCH', headers: requestHeaders, body: JSON.stringify({ expectedUpdatedAt, ...changes }) });
}
function deleteActivity(id: string, expectedUpdatedAt: string) {
  return fetch(`${baseUrl}/timetable/${id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt }) });
}
function recordOccurrence(input: Record<string, unknown>) {
  return fetch(`${baseUrl}/timetable/occurrences`, { method: 'POST', headers: headers(true), body: JSON.stringify(input) });
}
async function makeActivity(input: Record<string, unknown> = { title: 'Synthetic activity', weekdays: [1], startTime: '08:00', endTime: '09:00', color: '#FBBF24' }) {
  const response = await postActivity(input);
  if (response.status !== 201) throw new Error(`Synthetic activity creation failed with ${response.status}.`);
  return (await response.json() as { activity: any }).activity;
}
async function makeCategory(name = 'Learning') {
  const response = await fetch(`${baseUrl}/categories`, { method: 'POST', headers: headers(true), body: JSON.stringify({ name }) });
  if (response.status !== 201) throw new Error(`Synthetic category creation failed with ${response.status}.`);
  return (await response.json() as { category: any }).category;
}
async function makeRawRoutine(input: { title: string; weekdays: number[]; start: string; end: string; active?: boolean; effectiveStart: string }) {
  return prisma.routine.create({ data: {
    accountId, title: input.title, active: input.active ?? true,
    versions: { create: {
      version: 1, effectiveStart: dbDate(input.effectiveStart), weekdays: input.weekdays,
      startTime: toDatabaseTime(input.start), endTime: toDatabaseTime(input.end), color: '#FBBF24',
    } },
  }, include: { versions: true } });
}

const base = { title: 'Focus block', weekdays: [1], startTime: '08:00', endTime: '09:00', color: '#FBBF24', enabled: true };

describe('isolated PostgreSQL timetable integration', () => {
  it('rejects unauthenticated, invalid-session, bad-Origin, bad-CSRF, invalid-ID and owner spoofing without writes', async () => {
    expect((await fetch(`${baseUrl}/timetable`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/timetable`, { headers: { Cookie: 'sathsec_zen_session=malformed' } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/timetable/not-a-uuid`, { headers: headers() })).status).toBe(422);
    expect((await postActivity(base, { Cookie: cookie, 'Content-Type': 'application/json' })).status).toBe(403);
    expect((await postActivity(base, { ...headers(true), Origin: 'https://untrusted.invalid' })).status).toBe(403);
    expect((await postActivity(base, { ...headers(true), 'X-CSRF-Token': 'X'.repeat(43) })).status).toBe(403);
    expect((await postActivity({ ...base, accountId: randomUUID() })).status).toBe(422);
    await expect(prisma.account.create({ data: { singletonKey: 1, username: 'second-timetable-owner', displayName: 'Second synthetic owner', passwordHash: 'synthetic-only' } })).rejects.toMatchObject({ code: 'P2002' });
    expect(await prisma.routine.count()).toBe(0);
  });

  it('creates and reads an owner-scoped recurring activity with multiple ISO weekdays', async () => {
    const created = await makeActivity({ ...base, weekdays: [1, 3, 7] });
    expect(created.weekdays).toEqual([1, 3, 7]);
    const stored = await prisma.routineVersion.findUniqueOrThrow({ where: { id: created.versionId } });
    expect(stored.weekdays).toEqual([1, 3, 0]);
    const detail = await fetch(`${baseUrl}/timetable/${created.id}`, { headers: headers() });
    expect(detail.status).toBe(200);
    expect((await detail.json() as any).activity).toMatchObject({ id: created.id, title: 'Focus block', weekdays: [1, 3, 7] });
    expect((await fetch(`${baseUrl}/timetable/${randomUUID()}`, { headers: headers() })).status).toBe(404);
  });

  it('rejects duplicate weekdays, equal/invalid times, overnight schedules and invalid categories', async () => {
    for (const changes of [
      { weekdays: [1, 1] }, { weekdays: [0] }, { weekdays: [] }, { startTime: '08:00', endTime: '08:00' },
      { startTime: '24:00', endTime: '25:00' }, { startTime: '23:00', endTime: '01:00' }, { categoryId: randomUUID() },
    ]) expect((await postActivity({ ...base, ...changes })).status).toBe(422);
    expect(await prisma.routine.count()).toBe(0);
  });

  it('supports early-morning and late-night wall-clock ranges and accepts adjacent activities', async () => {
    expect((await postActivity({ ...base, title: 'Early', startTime: '00:00', endTime: '00:30' })).status).toBe(201);
    expect((await postActivity({ ...base, title: 'Adjacent morning', startTime: '00:30', endTime: '01:00' })).status).toBe(201);
    expect((await postActivity({ ...base, title: 'Late', weekdays: [2], startTime: '23:58', endTime: '23:59' })).status).toBe(201);
    expect(await prisma.routine.count()).toBe(3);
  });

  it('rejects exact, partial, contained and containing overlaps while allowing identical times on other weekdays', async () => {
    expect((await postActivity({ ...base, title: 'Base', weekdays: [1, 3], startTime: '08:00', endTime: '10:00' })).status).toBe(201);
    const conflicts = [
      ['Exact', [1], '08:00', '10:00'], ['Partial start', [1], '07:30', '08:30'],
      ['Partial end', [3], '09:30', '10:30'], ['Contained', [1], '08:30', '09:30'],
      ['Containing', [3], '07:00', '11:00'],
    ] as const;
    for (const [title, weekdays, startTime, endTime] of conflicts) {
      const response = await postActivity({ ...base, title, weekdays, startTime, endTime });
      expect(response.status).toBe(409);
      expect((await response.json() as any).error.code).toBe('SCHEDULE_OVERLAP');
    }
    expect((await postActivity({ ...base, title: 'Different weekday', weekdays: [2], startTime: '08:00', endTime: '10:00' })).status).toBe(201);
    expect(await prisma.routine.count()).toBe(2);
  });

  it('rolls back a multi-weekday activity when only one selected weekday conflicts', async () => {
    await postActivity({ ...base, title: 'Monday block', weekdays: [1], startTime: '08:00', endTime: '09:00' });
    await postActivity({ ...base, title: 'Wednesday block', weekdays: [3], startTime: '10:00', endTime: '11:00' });
    const response = await postActivity({ ...base, title: 'Conflicts Wednesday only', weekdays: [2, 3], startTime: '10:30', endTime: '11:30' });
    expect(response.status).toBe(409);
    expect(await prisma.routine.count()).toBe(2);
    expect(await prisma.routineVersion.count()).toBe(2);
  });

  it('ignores disabled blocks, detects re-enable conflicts, and excludes the edited routine from itself', async () => {
    const active = await makeActivity({ ...base, title: 'Enabled' });
    const disabled = await makeActivity({ ...base, title: 'Disabled', enabled: false });
    expect((await patchActivity(active.id, active.updatedAt, { description: 'Same schedule; no self-conflict' })).status).toBe(200);
    expect((await patchActivity(disabled.id, disabled.updatedAt, { enabled: true })).status).toBe(409);
    const state = await prisma.routine.findUniqueOrThrow({ where: { id: disabled.id } });
    expect(state.active).toBe(false);
  });

  it('performs create/edit/archive with optimistic timestamps and preserves routine versions', async () => {
    const created = await makeActivity({ ...base, title: 'Versioned activity' });
    const oldStart = dbDate('2026-11-20');
    await prisma.routineVersion.update({ where: { id: created.versionId }, data: { effectiveStart: oldStart } });
    const edited = await patchActivity(created.id, created.updatedAt, { title: 'Updated title', startTime: '09:00', endTime: '10:00' });
    expect(edited.status).toBe(200);
    const { activity: changed } = await edited.json() as any;
    expect(changed.title).toBe('Updated title');
    expect(changed.startTime).toBe('09:00');
    expect(await prisma.routineVersion.count({ where: { routineId: created.id } })).toBe(2);
    const versions = await prisma.routineVersion.findMany({ where: { routineId: created.id }, orderBy: { effectiveStart: 'asc' } });
    expect(versions[0]?.effectiveEnd).toEqual(dbDate(addLocalDays(localToday('Asia/Colombo'), -1)));
    expect(versions[0]?.startTime).toEqual(toDatabaseTime('08:00'));
    expect(versions[1]?.startTime).toEqual(toDatabaseTime('09:00'));
    expect((await patchActivity(created.id, created.updatedAt, { title: 'Stale title' })).status).toBe(409);
    const removal = await fetch(`${baseUrl}/timetable/${created.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: changed.updatedAt }) });
    expect(removal.status).toBe(204);
    expect(await prisma.routineVersion.count({ where: { routineId: created.id } })).toBe(2);
  });

  it('retrieves an old effective definition from a historical view and current detail returns the current version', async () => {
    const created = await makeActivity({ ...base, title: 'Historical view', weekdays: [1], startTime: '08:00', endTime: '09:00' });
    await prisma.routineVersion.update({ where: { id: created.versionId }, data: { effectiveStart: dbDate('2026-11-20') } });
    await patchActivity(created.id, created.updatedAt, { startTime: '09:00', endTime: '10:00' });
    const historicalDate = '2026-11-23';
    const historical = await fetch(`${baseUrl}/timetable?view=day&date=${historicalDate}`, { headers: headers() });
    expect(historical.status).toBe(200);
    expect((await historical.json() as any).day.activities[0]?.startTime).toBe('08:00');
    const current = await fetch(`${baseUrl}/timetable/${created.id}`, { headers: headers() });
    expect((await current.json() as any).activity.startTime).toBe('09:00');
  });

  it('archives idempotently, hides normal management rows, and preserves only pre-archive historical schedules', async () => {
    const today = localToday('Asia/Colombo');
    const beforeArchiveDate = addLocalDays(today, -7);
    const activity = await makeActivity({ ...base, title: 'Archived activity', weekdays: [isoWeekdayForDate(today)] });
    await prisma.routineVersion.update({ where: { id: activity.versionId }, data: { effectiveStart: dbDate(addLocalDays(beforeArchiveDate, -7)) } });
    const response = await deleteActivity(activity.id, activity.updatedAt);
    expect(response.status).toBe(204);
    const archived = await prisma.routine.findUniqueOrThrow({ where: { id: activity.id } });
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(archived.active).toBe(true);
    expect((await deleteActivity(activity.id, activity.updatedAt)).status).toBe(204);

    const historical = await fetch(`${baseUrl}/timetable?view=day&date=${beforeArchiveDate}&includeDisabled=true`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    expect(historical.day.activities.map((item: any) => item.id)).toContain(activity.id);
    expect(historical.activities.map((item: any) => item.id)).toContain(activity.id);
    const current = await fetch(`${baseUrl}/timetable?view=day&date=${today}&includeDisabled=true`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    expect(current.day.activities.map((item: any) => item.id)).not.toContain(activity.id);
    expect(current.activities.map((item: any) => item.id)).not.toContain(activity.id);
    expect((await fetch(`${baseUrl}/timetable/summary?date=${today}`, { headers: headers() }).then((value) => value.json() as Promise<any>)).summary.activitiesToday).toBe(0);
    expect((await patchActivity(activity.id, archived.updatedAt.toISOString(), { enabled: true })).status).toBe(409);
  });

  it('requires the current timestamp for a first archive and preserves disabled state', async () => {
    const disabled = await makeActivity({ ...base, title: 'Disabled archive target', enabled: false });
    const stillDisabled = await makeActivity({ ...base, title: 'Visible disabled target', enabled: false, weekdays: [2] });
    const staleFirstDelete = await deleteActivity(disabled.id, new Date(new Date(disabled.updatedAt).getTime() + 1_000).toISOString());
    expect(staleFirstDelete.status).toBe(409);
    const untouched = await prisma.routine.findUniqueOrThrow({ where: { id: disabled.id } });
    expect(untouched.archivedAt).toBeNull();
    expect(untouched.active).toBe(false);

    expect((await deleteActivity(disabled.id, disabled.updatedAt)).status).toBe(204);
    const archived = await prisma.routine.findUniqueOrThrow({ where: { id: disabled.id } });
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(archived.active).toBe(false);
    const manager = await fetch(`${baseUrl}/timetable?includeDisabled=true`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    expect(manager.activities.map((item: any) => item.id)).not.toContain(disabled.id);
    expect(manager.activities.map((item: any) => item.id)).toContain(stillDisabled.id);
  });

  it('uses the fixed Colombo calendar date as the archive boundary and preserves read-only history', async () => {
    const routine = await makeRawRoutine({ title: 'Archive boundary', weekdays: [1], start: '08:00', end: '09:00', effectiveStart: '2026-11-20' });
    await prisma.routine.update({ where: { id: routine.id }, data: { archivedAt: new Date('2026-11-24T00:30:00.000Z') } });

    const beforeColomboBoundary = await fetch(`${baseUrl}/timetable?view=day&date=2026-11-23`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    const onColomboBoundary = await fetch(`${baseUrl}/timetable?view=day&date=2026-11-24`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    const afterColomboBoundary = await fetch(`${baseUrl}/timetable?view=day&date=2026-11-25`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    expect(beforeColomboBoundary.day.activities.map((item: any) => item.id)).toContain(routine.id);
    expect(beforeColomboBoundary.day.activities.find((item: any) => item.id === routine.id).archived).toBe(true);
    expect(onColomboBoundary.day.activities.map((item: any) => item.id)).not.toContain(routine.id);
    expect(afterColomboBoundary.day.activities.map((item: any) => item.id)).not.toContain(routine.id);
    expect((await fetch(`${baseUrl}/timetable/summary?date=2026-11-23`, { headers: headers() }).then((value) => value.json() as Promise<any>)).summary.activitiesToday).toBe(1);
    expect((await fetch(`${baseUrl}/timetable/summary?date=2026-11-24`, { headers: headers() }).then((value) => value.json() as Promise<any>)).summary.activitiesToday).toBe(0);
    expect((await patchActivity(routine.id, routine.updatedAt.toISOString(), { title: 'Historical write attempt' })).status).toBe(409);

    await prisma.appSettings.update({ where: { accountId }, data: { timezone: 'America/Los_Angeles' } });
    const timezoneBoundary = await fetch(`${baseUrl}/timetable?view=day&date=2026-11-23`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    expect(timezoneBoundary.day.activities.map((item: any) => item.id)).toContain(routine.id);
  });

  it('archives active routines safely against concurrent edit and preserves the winning transaction ordering', async () => {
    const activity = await makeActivity({ ...base, title: 'Archive edit race' });
    const [edit, archive] = await Promise.all([
      patchActivity(activity.id, activity.updatedAt, { title: 'Race edit winner' }),
      deleteActivity(activity.id, activity.updatedAt),
    ]);
    expect([[edit.status, archive.status], [archive.status, edit.status]].some((pair) =>
      (pair[0] === 200 && pair[1] === 409) || (pair[0] === 409 && pair[1] === 204),
    )).toBe(true);
    const stored = await prisma.routine.findUniqueOrThrow({ where: { id: activity.id } });
    expect(stored.archivedAt === null ? edit.status === 200 && archive.status === 409 : archive.status === 204).toBe(true);
    expect(stored.active).toBe(true);
    expect(await prisma.routineVersion.count({ where: { routineId: activity.id } })).toBe(1);
  });

  it('rejects concurrent stale archives and preserves the original archive timestamp on retries', async () => {
    const activity = await makeActivity({ ...base, title: 'Repeated archive race' });
    const [first, second] = await Promise.all([
      deleteActivity(activity.id, activity.updatedAt),
      deleteActivity(activity.id, activity.updatedAt),
    ]);
    expect([first.status, second.status].sort()).toEqual([204, 204]);
    const archived = await prisma.routine.findUniqueOrThrow({ where: { id: activity.id } });
    const originalArchiveTime = archived.archivedAt?.toISOString();
    expect(originalArchiveTime).toBeTruthy();
    expect((await deleteActivity(activity.id, '2000-01-01T00:00:00.000Z')).status).toBe(204);
    expect((await prisma.routine.findUniqueOrThrow({ where: { id: activity.id } })).archivedAt?.toISOString()).toBe(originalArchiveTime);
  });

  it('allows a new active activity to claim an archived activity time block', async () => {
    const activity = await makeActivity({ ...base, title: 'Archived slot' });
    expect((await deleteActivity(activity.id, activity.updatedAt)).status).toBe(204);
    const replacement = await postActivity({ ...base, title: 'Replacement slot' });
    expect(replacement.status).toBe(201);
    expect(await prisma.routine.count({ where: { accountId, active: true, archivedAt: null } })).toBe(1);
  });

  it('serializes archive versus enable and archive versus conflicting creation', async () => {
    const disabled = await makeActivity({ ...base, title: 'Disabled archive race', enabled: false });
    const [enable, archiveDisabled] = await Promise.all([
      patchActivity(disabled.id, disabled.updatedAt, { enabled: true }),
      deleteActivity(disabled.id, disabled.updatedAt),
    ]);
    expect([[enable.status, archiveDisabled.status], [archiveDisabled.status, enable.status]].some((pair) =>
      (pair[0] === 200 && pair[1] === 409) || (pair[0] === 409 && pair[1] === 204),
    )).toBe(true);
    const disabledState = await prisma.routine.findUniqueOrThrow({ where: { id: disabled.id } });
    expect(disabledState.archivedAt === null ? enable.status === 200 && archiveDisabled.status === 409 : archiveDisabled.status === 204).toBe(true);

    await clearSyntheticRecords(); await createSyntheticOwner();
    const existing = await makeActivity({ ...base, title: 'Archive create race' });
    const [archive, create] = await Promise.all([
      deleteActivity(existing.id, existing.updatedAt),
      postActivity({ ...base, title: 'Concurrent replacement' }),
    ]);
    expect([[archive.status, create.status], [create.status, archive.status]].some((pair) =>
      (pair[0] === 204 && pair[1] === 201) || (pair[0] === 409 && pair[1] === 204),
    )).toBe(true);
    const original = await prisma.routine.findUniqueOrThrow({ where: { id: existing.id } });
    expect(original.archivedAt === null ? archive.status === 409 && create.status === 409 : archive.status === 204).toBe(true);
    expect(await prisma.routine.count({ where: { accountId, active: true, archivedAt: null } })).toBeLessThanOrEqual(1);
  });

  it('allows archive and category deactivation to commit without losing preserved history', async () => {
    const category = await makeCategory('Archive category race');
    const activity = await makeActivity({ ...base, categoryId: category.id });
    const [archive, deactivation] = await Promise.all([
      deleteActivity(activity.id, activity.updatedAt),
      fetch(`${baseUrl}/categories/${category.id}`, { method: 'DELETE', headers: headers(true) }),
    ]);
    expect(archive.status).toBe(204);
    expect(deactivation.status).toBe(204);
    const stored = await prisma.routine.findUniqueOrThrow({ where: { id: activity.id } });
    expect(stored.archivedAt).toBeInstanceOf(Date);
    expect(await prisma.routineVersion.count({ where: { routineId: activity.id } })).toBe(1);
    expect((await prisma.routineVersion.findFirstOrThrow({ where: { routineId: activity.id } })).categoryId).toBe(category.id);
    expect((await prisma.category.findUniqueOrThrow({ where: { id: category.id } })).active).toBe(false);
  });

  it('integrates shared categories, retains inactive links, and rejects new assignment to inactive categories', async () => {
    const category = await makeCategory();
    const activity = await makeActivity({ ...base, categoryId: category.id });
    const deactivated = await fetch(`${baseUrl}/categories/${category.id}`, { method: 'DELETE', headers: headers(true) });
    expect(deactivated.status).toBe(204);
    const detail = await fetch(`${baseUrl}/timetable/${activity.id}`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    expect(detail.activity.category).toMatchObject({ id: category.id, active: false });
    expect((await patchActivity(activity.id, activity.updatedAt, { title: 'Cannot keep inactive assignment' })).status).toBe(422);
    expect((await postActivity({ ...base, title: 'Inactive category rejected', categoryId: category.id })).status).toBe(422);
    expect(await prisma.task.count({ where: { accountId } })).toBe(0);
  });

  it('uses fixed Colombo timezone despite account settings and verifies real schedule summaries against PostgreSQL', async () => {
    const relation = await makeRawRoutine({ title: 'Daily test activity', weekdays: [0, 1, 2, 3, 4, 5, 6], start: '00:30', end: '01:30', effectiveStart: '2026-11-23' });
    const currentStart = await getCurrentAndNext(accountId, fixedNow);
    expect(currentStart.date).toBe(fixedToday);
    expect(currentStart.current?.id).toBe(relation.id);
    expect(currentStart.next?.date).toBe('2026-11-28');
    const exactEnd = await getCurrentAndNext(accountId, new Date('2026-11-26T20:00:00.000Z')); // Friday 01:30 local.
    expect(exactEnd.current).toBeNull();
    expect(exactEnd.next?.activity.id).toBe(relation.id);
    const summary = await summarizeTimetable(accountId, fixedToday);
    expect(summary).toMatchObject({ date: fixedToday, timezone: 'Asia/Colombo', activitiesToday: 1, activitiesThisWeek: 7, scheduledMinutesToday: 60, scheduledMinutesWeek: 420 });
    await prisma.appSettings.update({ where: { accountId }, data: { timezone: 'Pacific/Auckland' } });
    const changedZone = await getCurrentAndNext(accountId, fixedNow);
    expect(changedZone.timezone).toBe('Asia/Colombo');
    expect(changedZone.date).toBe(localDateForNow(fixedNow, 'Asia/Colombo'));
    expect(changedZone.localTime).toBe('01:00');
    expect((await fetch(`${baseUrl}/timetable/current`, { headers: headers() }).then((value) => value.json() as Promise<any>)).timezone).toBe('Asia/Colombo');
  });

  it('maps Sunday and Monday into the correct Monday-first weekly boundaries', async () => {
    const monday = '2026-11-23'; const sunday = '2026-11-29';
    const sundayRoutine = await makeRawRoutine({ title: 'Sunday', weekdays: [0], start: '08:00', end: '09:00', effectiveStart: '2026-11-20' });
    const mondayRoutine = await makeRawRoutine({ title: 'Monday', weekdays: [1], start: '08:00', end: '09:00', effectiveStart: '2026-11-20' });
    const week = await fetch(`${baseUrl}/timetable?date=${sunday}&view=week`, { headers: headers() }).then((value) => value.json() as Promise<any>);
    expect(week.weekStart).toBe(monday);
    expect(week.weekEnd).toBe(sunday);
    expect(week.days[0].weekday).toBe(1);
    expect(week.days[0].activities[0].id).toBe(mondayRoutine.id);
    expect(week.days[6].weekday).toBe(7);
    expect(week.days[6].activities[0].id).toBe(sundayRoutine.id);
  });

  it('records a real daily occurrence, preserves its plan snapshot, and rejects duplicate or stale writes', async () => {
    const routine = await makeRawRoutine({ title: 'Historical execution title', weekdays: [1], start: '08:00', end: '09:00', effectiveStart: '2026-11-20' });
    const date = '2026-11-23';
    const url = `${baseUrl}/timetable/execution?date=${date}`;
    const agenda = await fetch(url, { headers: headers() }).then((response) => response.json() as Promise<any>);
    const planned = agenda.activities.find((item: any) => item.routineId === routine.id);
    expect(planned).toMatchObject({ title: 'Historical execution title', startTime: '08:00', endTime: '09:00', recorded: false, elapsedUnrecorded: true });

    const input = {
      versionId: routine.versions[0].id, occurrenceDate: date, scheduledDate: date, startTime: '08:00', endTime: '09:00',
      status: 'COMPLETED', actualStartAt: '2026-11-23T18:00:00.000Z', actualEndAt: '2026-11-23T19:00:00.000Z', notes: 'Synthetic cross-midnight execution',
    };
    const concurrentRecords = await Promise.all([0, 1].map(() => fetch(`${baseUrl}/timetable/occurrences`, { method: 'POST', headers: headers(true), body: JSON.stringify(input) })));
    expect(concurrentRecords.map((response) => response.status).sort()).toEqual([201, 409]);
    const recorded = concurrentRecords.find((response) => response.status === 201)!;
    const occurrence = (await recorded.json() as any).occurrence;
    expect(occurrence).toMatchObject({ title: 'Historical execution title', legacyTitleFallback: false, status: 'COMPLETED', actualMinutes: 60, notes: 'Synthetic cross-midnight execution' });
    expect(occurrence.scheduledDate).toBe(date);
    expect((await prisma.$queryRaw<Array<{ canDelete: boolean; canUpdate: boolean }>>`
      SELECT has_table_privilege(current_user, 'public.routine_occurrences', 'DELETE') AS "canDelete",
             has_table_privilege(current_user, 'public.routine_occurrences', 'UPDATE') AS "canUpdate"
    `)[0]).toEqual({ canDelete: false, canUpdate: true });
    const effectivePrivileges = await prisma.$queryRaw<Array<{ isSuperuser: boolean; canCreateSchema: boolean; canReadMigrations: boolean; ownsOccurrenceTable: boolean }>>`
      SELECT r.rolsuper AS "isSuperuser",
             has_schema_privilege(current_user, 'public', 'CREATE') AS "canCreateSchema",
             has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS "canReadMigrations",
             pg_has_role(current_user, c.relowner, 'MEMBER') AS "ownsOccurrenceTable"
        FROM pg_roles r CROSS JOIN pg_class c
       WHERE r.rolname=current_user AND c.oid='public.routine_occurrences'::regclass
    `;
    expect(effectivePrivileges[0]).toEqual({ isSuperuser: false, canCreateSchema: false, canReadMigrations: false, ownsOccurrenceTable: false });
    await expect(prisma.$executeRaw`DELETE FROM routine_occurrences WHERE id=${occurrence.id}::uuid`).rejects.toBeTruthy();
    await expect(prisma.$executeRaw`INSERT INTO routine_occurrences (id,routine_version_id,occurrence_date,scheduled_date,start_time,end_time,status,actual_start_at,actual_end_at,outcome_recorded_at) VALUES (${randomUUID()}::uuid,${routine.versions[0].id}::uuid,'2026-11-24'::date,'2026-11-24'::date,'09:00'::time,'10:00'::time,'COMPLETED','2026-11-24T05:00:00Z'::timestamptz,'2026-11-24T04:00:00Z'::timestamptz,now())`).rejects.toBeTruthy();
    await expect(prisma.$executeRaw`INSERT INTO routine_occurrences (id,routine_version_id,occurrence_date,scheduled_date,start_time,end_time,status) VALUES (${randomUUID()}::uuid,${routine.versions[0].id}::uuid,'2026-11-24'::date,'2026-11-23'::date,'08:00'::time,'09:00'::time,'MISSED')`).rejects.toBeTruthy();
    await expect(prisma.$executeRaw`INSERT INTO routine_occurrences (id,routine_version_id,occurrence_date,scheduled_date,start_time,end_time,status) VALUES (${randomUUID()}::uuid,${routine.versions[0].id}::uuid,'2026-11-23'::date,'2026-11-24'::date,'09:00'::time,'10:00'::time,'MISSED')`).rejects.toBeTruthy();

    const duplicate = await fetch(`${baseUrl}/timetable/occurrences`, { method: 'POST', headers: headers(true), body: JSON.stringify(input) });
    expect(duplicate.status).toBe(409);
    await prisma.routine.update({ where: { id: routine.id }, data: { title: 'Current routine title changed' } });
    const history = await fetch(url, { headers: headers() }).then((response) => response.json() as Promise<any>);
    expect(history.activities.find((item: any) => item.id === occurrence.id).title).toBe('Historical execution title');

    const corrections = await Promise.all([
      fetch(`${baseUrl}/timetable/occurrences/${occurrence.id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: occurrence.updatedAt, status: 'MISSED', confirmCorrection: true }) }),
      fetch(`${baseUrl}/timetable/occurrences/${occurrence.id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: occurrence.updatedAt, status: 'SKIPPED', confirmCorrection: true }) }),
    ]);
    expect(corrections.map((response) => response.status).sort()).toEqual([200, 409]);
    const stale = await fetch(`${baseUrl}/timetable/occurrences/${occurrence.id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify({
      expectedUpdatedAt: occurrence.updatedAt, status: 'SKIPPED', confirmCorrection: true,
    }) });
    expect(stale.status).toBe(409);
  });

  it('preserves the correct routine plan when edits happen before or after occurrence recording', async () => {
    const today = localDateForNow(new Date(), 'Asia/Colombo');
    const weekday = isoWeekdayForDate(today);
    const routineWeekday = weekday === 7 ? 0 : weekday;
    const inputFor = (versionId: string, startTime: string, endTime: string) => ({
      versionId, occurrenceDate: today, scheduledDate: today, startTime, endTime, status: 'COMPLETED',
    });

    const editFirst = await makeRawRoutine({ title: 'Before edit', weekdays: [routineWeekday], start: '08:00', end: '09:00', effectiveStart: addLocalDays(today, -2) });
    const edited = await patchActivity(editFirst.id, editFirst.updatedAt.toISOString(), {
      title: 'After edit', startTime: '10:00', endTime: '11:00',
    });
    expect(edited.status).toBe(200);
    const editedBody = await edited.json() as any;
    const newVersionId = editedBody.activity.versionId as string;
    expect(newVersionId).not.toBe(editFirst.versions[0].id);
    const recordAfterEdit = await recordOccurrence(inputFor(newVersionId, '10:00', '11:00'));
    expect(recordAfterEdit.status).toBe(201);
    const afterEditOccurrence = (await recordAfterEdit.json() as any).occurrence;
    expect(afterEditOccurrence).toMatchObject({ title: 'After edit', versionId: newVersionId, startTime: '10:00', endTime: '11:00' });

    const recordFirst = await makeRawRoutine({ title: 'Original recorded title', weekdays: [routineWeekday], start: '12:00', end: '13:00', effectiveStart: addLocalDays(today, -2) });
    const originalVersionId = recordFirst.versions[0].id as string;
    const recordBeforeEdit = await recordOccurrence(inputFor(originalVersionId, '12:00', '13:00'));
    expect(recordBeforeEdit.status).toBe(201);
    const beforeEditOccurrence = (await recordBeforeEdit.json() as any).occurrence;
    const routineEdit = await patchActivity(recordFirst.id, recordFirst.updatedAt.toISOString(), {
      title: 'Renamed after recording', startTime: '14:00', endTime: '15:00',
    });
    expect(routineEdit.status).toBe(200);
    const editedRoutine = (await routineEdit.json() as any).activity;
    expect(editedRoutine.versionId).not.toBe(originalVersionId);
    const storedOccurrence = await prisma.routineOccurrence.findUniqueOrThrow({ where: { id: beforeEditOccurrence.id } });
    expect(storedOccurrence).toMatchObject({
      routineVersionId: originalVersionId, startTime: toDatabaseTime('12:00'), endTime: toDatabaseTime('13:00'),
      titleSnapshot: 'Original recorded title', status: 'COMPLETED',
    });
    const agenda = await fetch(`${baseUrl}/timetable/execution?date=${today}`, { headers: headers() }).then((response) => response.json() as Promise<any>);
    expect(agenda.activities.find((item: any) => item.id === beforeEditOccurrence.id)).toMatchObject({
      title: 'Original recorded title', versionId: originalVersionId, startTime: '12:00', endTime: '13:00', status: 'COMPLETED',
    });
  });

  it('keeps a concurrent routine edit and occurrence creation consistent', async () => {
    const today = localDateForNow(new Date(), 'Asia/Colombo');
    const weekday = isoWeekdayForDate(today);
    const routineWeekday = weekday === 7 ? 0 : weekday;
    const routine = await makeRawRoutine({ title: 'Concurrent routine edit', weekdays: [routineWeekday], start: '08:00', end: '09:00', effectiveStart: addLocalDays(today, -2) });
    const [editResponse, recordResponse] = await Promise.all([
      patchActivity(routine.id, routine.updatedAt.toISOString(), { title: 'Concurrent routine edit updated', startTime: '10:00', endTime: '11:00' }),
      recordOccurrence({ versionId: routine.versions[0].id, occurrenceDate: today, scheduledDate: today, startTime: '08:00', endTime: '09:00', status: 'COMPLETED' }),
    ]);
    expect(editResponse.status).toBe(200);
    expect([201, 404, 409]).toContain(recordResponse.status);
    const versions = await prisma.routineVersion.findMany({ where: { routineId: routine.id }, orderBy: { version: 'asc' } });
    expect(versions).toHaveLength(2);
    const occurrences = await prisma.routineOccurrence.findMany({ where: { routineVersion: { routineId: routine.id } } });
    expect(occurrences.length).toBe(recordResponse.status === 201 ? 1 : 0);
    if (occurrences[0]) {
      expect(occurrences[0]).toMatchObject({
        routineVersionId: routine.versions[0].id, titleSnapshot: 'Concurrent routine edit',
        startTime: toDatabaseTime('08:00'), endTime: toDatabaseTime('09:00'), status: 'COMPLETED',
      });
    }
    const currentVersion = versions.find((version) => version.version === 2);
    expect(currentVersion).toMatchObject({ startTime: toDatabaseTime('10:00'), endTime: toDatabaseTime('11:00') });
  });

  it('serializes archive and cross-version logical occurrence writes in both orderings', async () => {
    const today = localDateForNow(new Date(), 'Asia/Colombo');
    const yesterday = addLocalDays(today, -1);
    const isoDay = isoWeekdayForDate(today);
    const dbDay = isoDay === 7 ? 0 : isoDay;
    const yesterdayIsoDay = isoWeekdayForDate(yesterday);
    const yesterdayDbDay = yesterdayIsoDay === 7 ? 0 : yesterdayIsoDay;
    const routine = await makeRawRoutine({ title: 'Cross-version logical slot', weekdays: [yesterdayDbDay], start: '08:00', end: '09:00', effectiveStart: yesterday });
    const firstVersion = routine.versions[0]!;
    await prisma.routineVersion.update({ where: { id: firstVersion.id }, data: { effectiveEnd: dbDate(yesterday) } });
    await prisma.routineException.create({ data: {
      routineVersionId: firstVersion.id, occurrenceDate: dbDate(yesterday), kind: 'RESCHEDULE',
      replacementDate: dbDate(today), replacementStartTime: toDatabaseTime('10:00'), replacementEndTime: toDatabaseTime('11:00'),
    } });
    const secondVersion = await prisma.routineVersion.create({ data: {
      routineId: routine.id, version: 2, effectiveStart: dbDate(today), weekdays: [dbDay],
      startTime: toDatabaseTime('10:00'), endTime: toDatabaseTime('11:00'), color: '#FBBF24',
    } });
    const rescheduledInput = { versionId: firstVersion.id, occurrenceDate: yesterday, scheduledDate: today, startTime: '10:00', endTime: '11:00', status: 'COMPLETED' };
    const regularInput = { versionId: secondVersion.id, occurrenceDate: today, scheduledDate: today, startTime: '10:00', endTime: '11:00', status: 'MISSED' };
    const crossVersionRace = await Promise.all([recordOccurrence(rescheduledInput), recordOccurrence(regularInput)]);
    expect(crossVersionRace.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await prisma.routineOccurrence.count({ where: { routineVersion: { routineId: routine.id }, scheduledDate: dbDate(today), startTime: toDatabaseTime('10:00') } })).toBe(1);

    const archiveAfterRecord = await makeActivity({ title: 'Record before archive', weekdays: [isoDay], startTime: '12:00', endTime: '13:00' });
    const recordFirst = await recordOccurrence({ versionId: archiveAfterRecord.versionId, occurrenceDate: today, scheduledDate: today, startTime: '12:00', endTime: '13:00', status: 'COMPLETED' });
    expect(recordFirst.status).toBe(201);
    const recordedId = (await recordFirst.json() as any).occurrence.id as string;
    expect((await deleteActivity(archiveAfterRecord.id, archiveAfterRecord.updatedAt)).status).toBe(204);
    expect((await prisma.routineOccurrence.findUniqueOrThrow({ where: { id: recordedId } })).status).toBe('COMPLETED');

    const archiveBeforeRecord = await makeActivity({ title: 'Archive before record', weekdays: [isoDay], startTime: '14:00', endTime: '15:00' });
    expect((await deleteActivity(archiveBeforeRecord.id, archiveBeforeRecord.updatedAt)).status).toBe(204);
    const blockedRecord = await recordOccurrence({ versionId: archiveBeforeRecord.versionId, occurrenceDate: today, scheduledDate: today, startTime: '14:00', endTime: '15:00', status: 'COMPLETED' });
    expect(blockedRecord.status).toBe(409);
    expect(await prisma.routineOccurrence.count({ where: { routineVersionId: archiveBeforeRecord.versionId } })).toBe(0);
  });

  it('serializes simultaneous overlapping creates and permits concurrent non-overlapping creates', async () => {
    const overlapping = await Promise.all([
      postActivity({ ...base, title: 'Concurrent one' }), postActivity({ ...base, title: 'Concurrent two' }),
    ]);
    expect(overlapping.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await prisma.routine.count()).toBe(1);
    await clearSyntheticRecords(); await createSyntheticOwner();
    const distinct = await Promise.all([
      postActivity({ ...base, title: 'Concurrent morning', startTime: '08:00', endTime: '09:00' }),
      postActivity({ ...base, title: 'Concurrent afternoon', startTime: '14:00', endTime: '15:00' }),
    ]);
    expect(distinct.map((response) => response.status).sort()).toEqual([201, 201]);
    expect(await prisma.routine.count()).toBe(2);
  });

  it('serializes concurrent edits that would overlap and rejects same-version stale writes', async () => {
    const first = await makeActivity({ ...base, title: 'First', startTime: '08:00', endTime: '09:00' });
    const second = await makeActivity({ ...base, title: 'Second', startTime: '10:00', endTime: '11:00' });
    const moving = await Promise.all([
      patchActivity(first.id, first.updatedAt, { startTime: '09:00', endTime: '10:00' }),
      patchActivity(second.id, second.updatedAt, { startTime: '08:30', endTime: '09:30' }),
    ]);
    expect(moving.map((response) => response.status).sort()).toEqual([200, 409]);
    const current = await prisma.routine.findMany({ where: { accountId }, orderBy: { title: 'asc' } });
    const changedRoutine = current.find((item) => item.title === 'First' || item.title === 'Second')!;
    const sameVersion = await Promise.all([
      patchActivity(changedRoutine.id, changedRoutine.updatedAt.toISOString(), { title: 'Winner A' }),
      patchActivity(changedRoutine.id, changedRoutine.updatedAt.toISOString(), { title: 'Winner B' }),
    ]);
    expect(sameVersion.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await prisma.routine.count()).toBe(2);
  });

  it('serializes concurrent create/re-enable and concurrent re-enable conflicts', async () => {
    const disabled = await makeActivity({ ...base, title: 'Disabled slot', enabled: false });
    const [created, reenabled] = await Promise.all([
      postActivity({ ...base, title: 'Concurrent active create' }),
      patchActivity(disabled.id, disabled.updatedAt, { enabled: true }),
    ]);
    expect([created.status, reenabled.status].filter((status) => status === 409)).toHaveLength(1);
    expect([created.status, reenabled.status].filter((status) => status === 200 || status === 201)).toHaveLength(1);
    await clearSyntheticRecords(); await createSyntheticOwner();
    const left = await makeActivity({ ...base, title: 'Left disabled', enabled: false });
    const right = await makeActivity({ ...base, title: 'Right disabled', enabled: false });
    const [leftEnabled, rightEnabled] = await Promise.all([
      patchActivity(left.id, left.updatedAt, { enabled: true }), patchActivity(right.id, right.updatedAt, { enabled: true }),
    ]);
    expect([leftEnabled.status, rightEnabled.status].sort()).toEqual([200, 409]);
    expect(await prisma.routine.count({ where: { accountId, active: true } })).toBe(1);
  });

  it('serializes concurrent edit/delete requests and leaves one consistent routine state', async () => {
    const activity = await makeActivity();
    const [edit, remove] = await Promise.all([
      patchActivity(activity.id, activity.updatedAt, { title: 'Edited concurrently' }),
      fetch(`${baseUrl}/timetable/${activity.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: activity.updatedAt }) }),
    ]);
    const outcome = [edit.status, remove.status].sort((left, right) => left - right);
    expect([[200, 204], [204, 409], [200, 409]]).toContainEqual(outcome);
    const stored = await prisma.routine.findUniqueOrThrow({ where: { id: activity.id } });
    expect(typeof stored.active).toBe('boolean');
    if (remove.status === 204) expect(stored.archivedAt).toBeInstanceOf(Date);
    else expect(stored.archivedAt).toBeNull();
    expect(stored.active).toBe(true);
    expect(await prisma.routineVersion.count({ where: { routineId: activity.id } })).toBe(1);
  });

  it('coordinates shared category assignment with concurrent category deactivation', async () => {
    const category = await makeCategory('Concurrent category');
    const [assignment, deactivation] = await Promise.all([
      postActivity({ ...base, title: 'Category race', categoryId: category.id }),
      fetch(`${baseUrl}/categories/${category.id}`, { method: 'DELETE', headers: headers(true) }),
    ]);
    expect(deactivation.status).toBe(204);
    expect([201, 422]).toContain(assignment.status);
    const active = assignment.status === 201 ? (await assignment.json() as any).activity : null;
    if (active) expect((await prisma.routineVersion.findUniqueOrThrow({ where: { id: active.versionId } })).categoryId).toBe(category.id);
    const categoryState = await prisma.category.findUniqueOrThrow({ where: { id: category.id } });
    expect(categoryState.active).toBe(false);
    expect(await prisma.task.count({ where: { accountId } })).toBe(0);
  });

  it('does not create dated occurrences or change task records; runtime database errors roll back and stay generic', async () => {
    const task = await prisma.task.create({ data: { accountId, title: 'Synthetic untouched task' } });
    const before = await prisma.task.count({ where: { accountId } });
    await makeActivity();
    expect(await prisma.routineOccurrence.count()).toBe(0);
    expect(await prisma.routineException.count()).toBe(0);
    const privateText = 'private synthetic\u0000 activity content';
    const response = await postActivity({ ...base, title: privateText, startTime: '10:00', endTime: '11:00' });
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(body).toContain('INTERNAL_ERROR');
    expect(body).not.toContain(privateText);
    expect(body).not.toContain('invalid byte sequence');
    expect(await prisma.routine.count()).toBe(1);
    expect(await prisma.task.count({ where: { accountId } })).toBe(before);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).title).toBe('Synthetic untouched task');
  });

  it('enforces existing database recurrence checks and denies runtime migration-table access', async () => {
    const activity = await makeActivity();
    await expect(prisma.routineVersion.create({ data: {
      routineId: activity.id, version: 99, effectiveStart: dbDate(localToday('Asia/Colombo')),
      weekdays: [7], startTime: toDatabaseTime('08:00'), endTime: toDatabaseTime('09:00'), color: '#FBBF24',
    } })).rejects.toBeTruthy();
    await expect(prisma.$queryRaw`SELECT * FROM public._prisma_migrations LIMIT 1`).rejects.toBeTruthy();
    expect(await prisma.routineVersion.count({ where: { routineId: activity.id } })).toBe(1);
  });
});
