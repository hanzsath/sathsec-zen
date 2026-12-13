/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Server } from 'node:http';
import type { PrismaClient } from '@prisma/client';

const expectedHost = 'sathsec-zen-tasks-it-db';
const expectedDatabase = 'sathsec_zen_tasks_it';
const expectedRuntimeRole = 'sathsec_zen_tasks_it_app';
const expectedMarker = 'sathsec-zen-tasks-integration-only';
const approved = process.env.ZEN_TASKS_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
const databaseUrl = process.env.DATABASE_URL ?? '';
let parsedUrl: URL;
try { parsedUrl = new URL(databaseUrl); }
catch { throw new Error('Task database tests require the approved isolated database URL.'); }
if (!approved || parsedUrl.hostname !== expectedHost || parsedUrl.pathname !== `/${expectedDatabase}` || decodeURIComponent(parsedUrl.username) !== expectedRuntimeRole || parsedUrl.port !== '5432') {
  throw new Error('Refusing task database tests: approval flag, host, database, port or runtime role is not the isolated target.');
}

const origin = 'http://localhost:5174';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const fixtureUrl = new URL(process.env.ZEN_TASKS_IT_FIXTURE_URL ?? '');
if (fixtureUrl.hostname !== expectedHost || fixtureUrl.port !== '5432' || fixtureUrl.pathname !== `/${expectedDatabase}` || decodeURIComponent(fixtureUrl.username) !== 'sathsec_zen_tasks_it_migrator') {
  throw new Error('Refusing task fixture cleanup: migrator URL is not the isolated test database.');
}
let fixturePool: InstanceType<typeof Pool>;
let prisma: PrismaClient;
let server: Server;
let baseUrl: string;
let app: typeof import('../../app.js').app;
let accountId = '';
let cookie = '';
let csrf = '';
let isolatedDatabaseVerified = false;

async function assertIsolatedDatabase(): Promise<void> {
  const identity = await prisma.$queryRaw<Array<{ database: string; role: string; marker: string | null; superuser: boolean; canCreateDatabase: boolean; canCreateSchema: boolean; canReadMigrations: boolean }>>`
    SELECT current_database() AS database, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
      has_database_privilege(current_user, current_database(), 'CREATE') AS "canCreateDatabase",
      has_schema_privilege(current_user, 'public', 'CREATE') AS "canCreateSchema",
      has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS "canReadMigrations"
    FROM pg_database WHERE datname = current_database()
  `;
  const current = identity[0];
  if (!current || current.database !== expectedDatabase || current.role !== expectedRuntimeRole || current.marker !== expectedMarker || current.superuser || current.canCreateDatabase || current.canCreateSchema || current.canReadMigrations) {
    throw new Error('Refusing task database tests: isolated database identity or runtime privilege checks failed.');
  }
  const [accounts, sessions, attempts, events, tasks, categories] = await Promise.all([
    prisma.account.count(), prisma.session.count(), prisma.loginAttempt.count(), prisma.securityEvent.count(),
    prisma.task.count(), prisma.category.count(),
  ]);
  if ([accounts, sessions, attempts, events, tasks, categories].some((count) => count !== 0)) {
    throw new Error('Refusing task database tests: expected a fresh isolated database with no records.');
  }
  isolatedDatabaseVerified = true;
}

async function clearSyntheticRecords(): Promise<void> {
  await fixturePool.query('DELETE FROM task_outcome_history');
  await fixturePool.query('DELETE FROM tasks WHERE recovery_of_task_id IS NOT NULL');
  await prisma.task.deleteMany();
  await prisma.category.deleteMany();
  await prisma.session.deleteMany();
  await prisma.appSettings.deleteMany();
  await prisma.securityEvent.deleteMany();
  await prisma.loginAttempt.deleteMany();
  await prisma.account.deleteMany();
}

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent';
  process.env.TRUSTED_ORIGINS = origin;
  const database = await import('../../db/prisma.js');
  prisma = database.prisma;
  await prisma.$connect();
  fixturePool = new Pool({ connectionString: fixtureUrl.toString(), max: 1, connectionTimeoutMillis: 5000 });
  const fixtureIdentity = await fixturePool.query(`SELECT current_database() AS database, current_user AS role, shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname=current_database()`);
  if (fixtureIdentity.rows[0]?.database !== expectedDatabase || fixtureIdentity.rows[0]?.role !== 'sathsec_zen_tasks_it_migrator' || fixtureIdentity.rows[0]?.marker !== expectedMarker) throw new Error('Refusing task fixture cleanup: isolated migrator identity check failed.');
  await assertIsolatedDatabase();
  ({ app } = await import('../../app.js'));
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Task integration API failed to bind loopback.');
  baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
}, 60_000);

beforeEach(async () => {
  if (!isolatedDatabaseVerified) throw new Error('Isolated database verification did not complete.');
  await clearSyntheticRecords();
  const account = await prisma.account.create({ data: {
    singletonKey: 1, username: 'task-integration-owner', displayName: 'Synthetic task test owner', passwordHash: 'not-a-login-credential',
  } });
  accountId = account.id;
  await prisma.appSettings.create({ data: { accountId, timezone: 'Asia/Colombo' } });
  const rawSession = randomBytes(32).toString('base64url');
  csrf = randomBytes(32).toString('base64url');
  await prisma.session.create({ data: {
    accountId, tokenHash: sha256(rawSession), csrfTokenHash: sha256(csrf),
    expiresAt: new Date(Date.now() + 86_400_000), absoluteExpiresAt: new Date(Date.now() + 604_800_000),
  } });
  cookie = `sathsec_zen_session=${rawSession}; sathsec_zen_csrf=${csrf}`;
});

afterAll(async () => {
  if (prisma && isolatedDatabaseVerified) await clearSyntheticRecords();
  if (prisma) await prisma.$disconnect();
  if (fixturePool) await fixturePool.end();
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function headers(unsafe = false): Record<string, string> {
  return { Cookie: cookie, ...(unsafe ? { Origin: origin, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : {}) };
}
function postTask(input: Record<string, unknown>) {
  return fetch(`${baseUrl}/tasks`, { method: 'POST', headers: headers(true), body: JSON.stringify(input) });
}
function patchTask(id: string, expectedUpdatedAt: string, changes: Record<string, unknown>) {
  return fetch(`${baseUrl}/tasks/${id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt, ...changes }) });
}
function recoverTask(id: string, expectedUpdatedAt: string) {
  return fetch(`${baseUrl}/tasks/${id}/recover`, { method: 'POST', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt, confirm: true }) });
}
function correctOutcome(id: string, expectedUpdatedAt: string, expectedOutcomeId: string, status: 'COMPLETED' | 'MISSED') {
  return fetch(`${baseUrl}/tasks/${id}/outcomes/correct`, { method: 'POST', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt, expectedOutcomeId, status, confirm: true }) });
}
function archiveTask(id: string, expectedUpdatedAt: string) {
  return fetch(`${baseUrl}/tasks/${id}/archive`, { method: 'POST', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt }) });
}
function deleteTask(id: string, expectedUpdatedAt: string) {
  return fetch(`${baseUrl}/tasks/${id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt, confirm: true }) });
}
async function makeTask(input: Record<string, unknown> = { title: 'Synthetic task' }) {
  const response = await postTask(input);
  if (response.status !== 201) throw new Error(`Synthetic task creation failed with ${response.status}.`);
  return (await response.json() as { task: any }).task;
}
function makeLegacyTask(title: string, status: 'MISSED' | 'COMPLETED' = 'MISSED') {
  return prisma.task.create({ data: { accountId, title, status } });
}

describe('isolated PostgreSQL task module integration', () => {
  it('rejects unauthenticated, invalid-session, missing-origin and missing-CSRF requests without writes', async () => {
    expect((await fetch(`${baseUrl}/tasks`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/tasks`, { headers: { Cookie: 'sathsec_zen_session=malformed' } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/tasks/not-a-uuid`, { headers: headers() })).status).toBe(422);
    expect((await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'No write' }) })).status).toBe(403);
    expect((await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: { ...headers(true), Origin: 'https://untrusted.example' }, body: JSON.stringify({ title: 'No write' }) })).status).toBe(403);
    expect(await prisma.task.count()).toBe(0);
  });

  it('rejects mass assignment and proves database single-owner and task constraints', async () => {
    const massAssignment = await postTask({ title: 'No owner override', accountId: randomUUID() });
    expect(massAssignment.status).toBe(422);
    await expect(prisma.account.create({ data: { singletonKey: 1, username: 'second-test-owner', displayName: 'Second', passwordHash: 'synthetic' } })).rejects.toMatchObject({ code: 'P2002' });
    await expect(prisma.$executeRaw`
      INSERT INTO tasks (id, account_id, title, priority, status, created_at, updated_at)
      VALUES (${randomUUID()}::uuid, ${accountId}::uuid, '   ', 'MEDIUM', 'PENDING', now(), now())
    `).rejects.toBeTruthy();
    expect(await prisma.task.count()).toBe(0);
  });

  it('returns a generic error for an internal database failure without exposing task content', async () => {
    const privateInvalidTitle = 'synthetic-private\u0000content';
    const response = await postTask({ title: privateInvalidTitle });
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(body).toContain('INTERNAL_ERROR');
    expect(body).not.toContain(privateInvalidTitle);
    expect(body).not.toContain('invalid byte sequence');
    expect(await prisma.task.count()).toBe(0);
  });

  it('records terminal outcomes, preserves snapshots, and corrects an outcome by appending history', async () => {
    const created = await makeTask({ title: 'First task', description: 'Synthetic private text', priority: 'LOW' });
    const detail = await fetch(`${baseUrl}/tasks/${created.id}`, { headers: headers() });
    expect((await detail.json() as any).task.title).toBe('First task');
    const edited = await patchTask(created.id, created.updatedAt, { title: 'Edited task', description: 'Updated synthetic text', priority: 'HIGH' });
    const { task: updated } = await edited.json() as any;
    expect(edited.status).toBe(200);
    expect(updated.title).toBe('Edited task');

    const complete = await patchTask(created.id, updated.updatedAt, { status: 'COMPLETED' });
    const { task: completed } = await complete.json() as any;
    expect(complete.status).toBe(200);
    expect(completed.completedAt).toBeTruthy();
    expect((await patchTask(created.id, completed.updatedAt, { status: 'PENDING' })).status).toBe(422);
    const outcomeResponse = await fetch(`${baseUrl}/tasks/${created.id}/outcomes`, { headers: headers() });
    const outcomeBody = await outcomeResponse.json() as any;
    expect(outcomeBody.outcomes).toHaveLength(1);
    expect(outcomeBody.outcomes[0]).toMatchObject({ status: 'COMPLETED', titleSnapshot: 'Edited task' });
    const changedTask = await patchTask(created.id, completed.updatedAt, { title: 'Current title changed' }).then((response) => response.json() as Promise<any>);
    expect(changedTask.task.outcomes[0].titleSnapshot).toBe('Edited task');
    const correction = await fetch(`${baseUrl}/tasks/${created.id}/outcomes/correct`, { method: 'POST', headers: headers(true), body: JSON.stringify({
      expectedUpdatedAt: changedTask.task.updatedAt, expectedOutcomeId: outcomeBody.outcomes[0].id, status: 'MISSED', notes: 'Synthetic correction', confirm: true,
    }) });
    expect(correction.status).toBe(200);
    const correctedBody = await correction.json() as any;
    expect(correctedBody.task.status).toBe('MISSED');
    expect(correctedBody.task.outcomes).toHaveLength(2);
    expect(correctedBody.task.outcomes[0]).toMatchObject({ status: 'COMPLETED', correctsOutcomeId: null });
    expect(correctedBody.task.outcomes[1]).toMatchObject({ status: 'MISSED', correctsOutcomeId: outcomeBody.outcomes[0].id });
    const stale = await fetch(`${baseUrl}/tasks/${created.id}/outcomes/correct`, { method: 'POST', headers: headers(true), body: JSON.stringify({
      expectedUpdatedAt: changedTask.task.updatedAt, expectedOutcomeId: outcomeBody.outcomes[0].id, status: 'COMPLETED', confirm: true,
    }) });
    expect(stale.status).toBe(409);
    const archive = await fetch(`${baseUrl}/tasks/${created.id}/archive`, { method: 'POST', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: correctedBody.task.updatedAt }) });
    expect(archive.status).toBe(200);
    expect((await archive.json() as any).task.status).toBe('MISSED');
    expect((await fetch(`${baseUrl}/tasks/${created.id}`, { headers: headers() }).then((response) => response.json() as Promise<any>)).task.outcomes).toHaveLength(2);
  });

  it('preserves legacy cancelled status without inventing an outcome timestamp or permitting implicit reopening', async () => {
    const cancelled = await prisma.task.create({ data: { accountId, title: 'Legacy cancelled', status: 'CANCELLED' } });
    const listed = await fetch(`${baseUrl}/tasks?status=CANCELLED`, { headers: headers() });
    expect((await listed.json() as any).items.map((task: any) => task.id)).toContain(cancelled.id);
    expect((await patchTask(cancelled.id, cancelled.updatedAt.toISOString(), { status: 'PENDING' })).status).toBe(422);
    const history = await fetch(`${baseUrl}/tasks/${cancelled.id}/outcomes`, { headers: headers() }).then((response) => response.json() as Promise<any>);
    expect(history.outcomes).toHaveLength(0);
    expect(history.legacyOutcome).toBe(true);
  });

  it('creates linked recovery attempts while retaining the original missed outcome', async () => {
    const original = await makeTask({ title: 'Missed source', scheduledDate: '2026-12-10', deadlineDate: '2026-12-10' });
    const missed = await patchTask(original.id, original.updatedAt, { status: 'MISSED', outcomeNotes: 'Synthetic missed note' }).then((response) => response.json() as Promise<any>);
    const recoveryBody = JSON.stringify({
      expectedUpdatedAt: missed.task.updatedAt, confirm: true, scheduledDate: '2026-12-14', deadlineDate: '2026-12-14',
    });
    const concurrentAttempts = await Promise.all([0, 1].map(() => fetch(`${baseUrl}/tasks/${original.id}/recover`, { method: 'POST', headers: headers(true), body: recoveryBody })));
    expect(concurrentAttempts.map((response) => response.status).sort()).toEqual([201, 409]);
    const firstRecovery = concurrentAttempts.find((response) => response.status === 201)!;
    const first = await firstRecovery.json() as any;
    expect(first.original.status).toBe('MISSED');
    expect(first.task.recoveryOfTask).toMatchObject({ id: original.id, status: 'MISSED' });
    const completeRecovery = await patchTask(first.task.id, first.task.updatedAt, { status: 'COMPLETED' });
    expect(completeRecovery.status).toBe(200);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: original.id } })).status).toBe('MISSED');

    const secondRecovery = await fetch(`${baseUrl}/tasks/${original.id}/recover`, { method: 'POST', headers: headers(true), body: JSON.stringify({
      expectedUpdatedAt: first.original.updatedAt, confirm: true, scheduledDate: '2026-12-15', deadlineDate: '2026-12-15',
    }) });
    expect(secondRecovery.status).toBe(201);
    const second = await secondRecovery.json() as any;
    const onward = await patchTask(second.task.id, second.task.updatedAt, { status: 'MISSED' }).then((response) => response.json() as Promise<any>);
    const third = await fetch(`${baseUrl}/tasks/${second.task.id}/recover`, { method: 'POST', headers: headers(true), body: JSON.stringify({
      expectedUpdatedAt: onward.task.updatedAt, confirm: true, scheduledDate: '2026-12-16', deadlineDate: '2026-12-16',
    }) });
    expect(third.status).toBe(201);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: original.id } })).status).toBe('MISSED');
  });

  it('keeps delete, outcome, archive, recovery and correction conflicts consistent in both orders', async () => {
    const pending = await makeTask({ title: 'Delete versus outcome' });
    const [deleteFirst, completeSecond] = await Promise.all([
      deleteTask(pending.id, pending.updatedAt),
      patchTask(pending.id, pending.updatedAt, { status: 'COMPLETED' }),
    ]);
    expect([204, 409].includes(deleteFirst.status)).toBe(true);
    expect([200, 404, 409].includes(completeSecond.status)).toBe(true);
    const afterDeleteRace = await prisma.task.findFirst({ where: { id: pending.id } });
    const pendingHistory = await prisma.taskOutcomeHistory.count({ where: { taskId: pending.id } });
    if (deleteFirst.status === 204) {
      expect(afterDeleteRace).toBeNull();
      expect(pendingHistory).toBe(0);
    } else {
      expect(afterDeleteRace?.status).toBe('COMPLETED');
      expect(pendingHistory).toBe(1);
      expect(completeSecond.status).toBe(200);
    }
    const outcomeFirstTask = await makeTask({ title: 'Outcome committed before delete' });
    const outcomeFirst = await patchTask(outcomeFirstTask.id, outcomeFirstTask.updatedAt, { status: 'COMPLETED' });
    const deleteStale = await deleteTask(outcomeFirstTask.id, outcomeFirstTask.updatedAt);
    expect(outcomeFirst.status).toBe(200);
    expect(deleteStale.status).toBe(409);
    expect(await prisma.taskOutcomeHistory.count({ where: { taskId: outcomeFirstTask.id } })).toBe(1);

    const deleteVsRecovery = await makeLegacyTask('Legacy missed delete versus recovery');
    expect((await deleteTask(deleteVsRecovery.id, deleteVsRecovery.updatedAt.toISOString())).status).toBe(204);
    expect((await recoverTask(deleteVsRecovery.id, deleteVsRecovery.updatedAt.toISOString())).status).toBe(404);
    expect(await prisma.taskOutcomeHistory.count({ where: { taskId: deleteVsRecovery.id } })).toBe(0);

    const recoveryVsDelete = await makeLegacyTask('Legacy missed recovery before delete');
    expect((await recoverTask(recoveryVsDelete.id, recoveryVsDelete.updatedAt.toISOString())).status).toBe(201);
    expect((await deleteTask(recoveryVsDelete.id, recoveryVsDelete.updatedAt.toISOString())).status).toBe(409);
    expect(await prisma.task.count({ where: { recoveryOfTaskId: recoveryVsDelete.id } })).toBe(1);
    expect(await prisma.taskOutcomeHistory.count({ where: { taskId: recoveryVsDelete.id } })).toBe(1);

    const completeVsMissed = await makeTask({ title: 'Completion versus missed' });
    const [completed, missed] = await Promise.all([
      patchTask(completeVsMissed.id, completeVsMissed.updatedAt, { status: 'COMPLETED' }),
      patchTask(completeVsMissed.id, completeVsMissed.updatedAt, { status: 'MISSED' }),
    ]);
    expect([completed.status, missed.status].sort()).toEqual([200, 409]);
    const effective = await prisma.task.findUniqueOrThrow({ where: { id: completeVsMissed.id } });
    const outcomes = await prisma.taskOutcomeHistory.findMany({ where: { taskId: completeVsMissed.id } });
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.status).toBe(effective.status);

    const source = await makeTask({ title: 'Correction versus recovery' });
    const missedResult = await patchTask(source.id, source.updatedAt, { status: 'MISSED' }).then((response) => response.json() as Promise<any>);
    const missedAt = missedResult.task.updatedAt as string;
    const initialOutcomeId = missedResult.task.outcomes[0].id as string;
    const correctionFirst = await correctOutcome(source.id, missedAt, initialOutcomeId, 'COMPLETED');
    expect(correctionFirst.status).toBe(200);
    expect((await recoverTask(source.id, missedAt)).status).toBe(409);
    const correctedTask = await prisma.task.findUniqueOrThrow({ where: { id: source.id } });
    const correctedHistory = await prisma.taskOutcomeHistory.findMany({ where: { taskId: source.id }, orderBy: { createdAt: 'asc' } });
    expect(correctedTask.status).toBe('COMPLETED');
    expect(correctedHistory).toHaveLength(2);
    expect(correctedHistory[0]?.status).toBe('MISSED');
    expect(correctedHistory[1]?.correctsOutcomeId).toBe(correctedHistory[0]?.id);
    expect(await prisma.task.count({ where: { recoveryOfTaskId: source.id } })).toBe(0);

    const recoverSource = await makeTask({ title: 'Recovery versus correction' });
    const recoverMissed = await patchTask(recoverSource.id, recoverSource.updatedAt, { status: 'MISSED' }).then((response) => response.json() as Promise<any>);
    const recoveryBaseUpdatedAt = recoverMissed.task.updatedAt as string;
    const recoveryOutcomeId = recoverMissed.task.outcomes[0].id as string;
    const recoveryFirst = await recoverTask(recoverSource.id, recoveryBaseUpdatedAt);
    expect(recoveryFirst.status).toBe(201);
    expect((await correctOutcome(recoverSource.id, recoveryBaseUpdatedAt, recoveryOutcomeId, 'COMPLETED')).status).toBe(409);
    const recovered = await prisma.task.findUniqueOrThrow({ where: { id: recoverSource.id } });
    const recoveredHistory = await prisma.taskOutcomeHistory.findMany({ where: { taskId: recoverSource.id } });
    expect(recovered.status).toBe('MISSED');
    expect(recoveredHistory).toHaveLength(1);
    expect(await prisma.task.count({ where: { recoveryOfTaskId: recoverSource.id } })).toBe(1);

    const archiveSource = await makeTask({ title: 'Archive versus recovery' });
    const archiveMissed = await patchTask(archiveSource.id, archiveSource.updatedAt, { status: 'MISSED' }).then((response) => response.json() as Promise<any>);
    const archiveBaseUpdatedAt = archiveMissed.task.updatedAt as string;
    expect((await archiveTask(archiveSource.id, archiveBaseUpdatedAt)).status).toBe(200);
    expect((await recoverTask(archiveSource.id, archiveBaseUpdatedAt)).status).toBe(409);
    const archivedSource = await prisma.task.findUniqueOrThrow({ where: { id: archiveSource.id } });
    expect(archivedSource.status).toBe('MISSED');
    expect(archivedSource.archivedAt).not.toBeNull();
    expect(await prisma.task.count({ where: { recoveryOfTaskId: archiveSource.id } })).toBe(0);
    const recoveryBeforeArchive = await makeTask({ title: 'Recovery before archive' });
    const recoveryBeforeArchiveMissed = await patchTask(recoveryBeforeArchive.id, recoveryBeforeArchive.updatedAt, { status: 'MISSED' }).then((response) => response.json() as Promise<any>);
    const recoveryBeforeArchiveAt = recoveryBeforeArchiveMissed.task.updatedAt as string;
    expect((await recoverTask(recoveryBeforeArchive.id, recoveryBeforeArchiveAt)).status).toBe(201);
    expect((await archiveTask(recoveryBeforeArchive.id, recoveryBeforeArchiveAt)).status).toBe(409);
    const recoveryBeforeArchiveFinal = await prisma.task.findUniqueOrThrow({ where: { id: recoveryBeforeArchive.id } });
    expect(recoveryBeforeArchiveFinal.status).toBe('MISSED');
    expect(recoveryBeforeArchiveFinal.archivedAt).toBeNull();
    expect(await prisma.task.count({ where: { recoveryOfTaskId: recoveryBeforeArchive.id } })).toBe(1);

    const archiveVsCorrection = await makeTask({ title: 'Archive versus correction' });
    const archiveVsCorrectionMissed = await patchTask(archiveVsCorrection.id, archiveVsCorrection.updatedAt, { status: 'MISSED' }).then((response) => response.json() as Promise<any>);
    const archiveVsCorrectionVersion = archiveVsCorrectionMissed.task.updatedAt as string;
    const archiveVsCorrectionOutcome = archiveVsCorrectionMissed.task.outcomes[0].id as string;
    expect((await archiveTask(archiveVsCorrection.id, archiveVsCorrectionVersion)).status).toBe(200);
    expect((await correctOutcome(archiveVsCorrection.id, archiveVsCorrectionVersion, archiveVsCorrectionOutcome, 'COMPLETED')).status).toBe(409);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: archiveVsCorrection.id } })).archivedAt).not.toBeNull();

    const correctionVsArchive = await makeTask({ title: 'Correction before archive' });
    const correctionVsArchiveMissed = await patchTask(correctionVsArchive.id, correctionVsArchive.updatedAt, { status: 'MISSED' }).then((response) => response.json() as Promise<any>);
    const correctionVsArchiveVersion = correctionVsArchiveMissed.task.updatedAt as string;
    const correctionVsArchiveOutcome = correctionVsArchiveMissed.task.outcomes[0].id as string;
    expect((await correctOutcome(correctionVsArchive.id, correctionVsArchiveVersion, correctionVsArchiveOutcome, 'COMPLETED')).status).toBe(200);
    expect((await archiveTask(correctionVsArchive.id, correctionVsArchiveVersion)).status).toBe(409);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: correctionVsArchive.id } })).archivedAt).toBeNull();

    const correctionRace = await makeTask({ title: 'Competing outcome corrections' });
    const missedCorrectionRace = await patchTask(correctionRace.id, correctionRace.updatedAt, { status: 'MISSED' }).then((response) => response.json() as Promise<any>);
    const correctionVersion = missedCorrectionRace.task.updatedAt as string;
    const correctionOriginId = missedCorrectionRace.task.outcomes[0].id as string;
    const [correctionA, correctionB] = await Promise.all([
      correctOutcome(correctionRace.id, correctionVersion, correctionOriginId, 'COMPLETED'),
      correctOutcome(correctionRace.id, correctionVersion, correctionOriginId, 'MISSED'),
    ]);
    expect([correctionA.status, correctionB.status].sort()).toEqual([200, 409]);
    const finalCorrectionTask = await prisma.task.findUniqueOrThrow({ where: { id: correctionRace.id } });
    const finalCorrectionHistory = await prisma.taskOutcomeHistory.findMany({ where: { taskId: correctionRace.id } });
    expect(finalCorrectionHistory).toHaveLength(2);
    expect(finalCorrectionHistory[0]?.status).toBe('MISSED');
    expect(finalCorrectionHistory[1]?.status).toBe(finalCorrectionTask.status);
    expect(finalCorrectionHistory[1]?.correctsOutcomeId).toBe(finalCorrectionHistory[0]?.id);
  });

  it('persists date-only deadlines using fixed Colombo dates regardless of account timezone', async () => {
    const colombo = await makeTask({ title: 'Colombo deadline', deadlineDate: '2026-11-27' });
    expect(colombo.deadlineDate).toBe('2026-11-27');
    const stored = await prisma.$queryRaw<Array<{ epoch: string }>>`SELECT (EXTRACT(EPOCH FROM deadline) * 1000)::text AS epoch FROM tasks WHERE id = ${colombo.id}::uuid`;
    expect(Number(stored[0]?.epoch)).toBe(new Date('2026-11-27T18:29:59.999Z').getTime());

    await prisma.appSettings.update({ where: { accountId }, data: { timezone: 'Pacific/Auckland' } });
    const auckland = await makeTask({ title: 'Auckland deadline', deadlineDate: '2026-11-27' });
    expect(auckland.deadlineDate).toBe('2026-11-27');
    const aucklandStored = await prisma.$queryRaw<Array<{ epoch: string }>>`SELECT (EXTRACT(EPOCH FROM deadline) * 1000)::text AS epoch FROM tasks WHERE id = ${auckland.id}::uuid`;
    expect(Number(aucklandStored[0]?.epoch)).toBe(new Date('2026-11-27T18:29:59.999Z').getTime());
  });

  it('keeps task outcome history insert-only for the runtime role', async () => {
    const task = await makeTask({ title: 'Permission check' });
    const completed = await patchTask(task.id, task.updatedAt, { status: 'COMPLETED' }).then((response) => response.json() as Promise<any>);
    const outcomeId = completed.task.outcomes[0].id;
    const privilege = await prisma.$queryRaw<Array<{ canSelect: boolean; canInsert: boolean; canUpdate: boolean; canDelete: boolean }>>`
      SELECT has_table_privilege(current_user, 'public.task_outcome_history', 'SELECT') AS "canSelect",
             has_table_privilege(current_user, 'public.task_outcome_history', 'INSERT') AS "canInsert",
             has_table_privilege(current_user, 'public.task_outcome_history', 'UPDATE') AS "canUpdate",
             has_table_privilege(current_user, 'public.task_outcome_history', 'DELETE') AS "canDelete"
    `;
    expect(privilege[0]).toEqual({ canSelect: true, canInsert: true, canUpdate: false, canDelete: false });
    const ownerBoundary = await prisma.$queryRaw<Array<{ isSuperuser: boolean; canCreateSchema: boolean; canReadMigrations: boolean; ownsHistoryTable: boolean }>>`
      SELECT r.rolsuper AS "isSuperuser",
             has_schema_privilege(current_user, 'public', 'CREATE') AS "canCreateSchema",
             has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS "canReadMigrations",
             pg_has_role(current_user, c.relowner, 'MEMBER') AS "ownsHistoryTable"
        FROM pg_roles r CROSS JOIN pg_class c
       WHERE r.rolname=current_user AND c.oid='public.task_outcome_history'::regclass
    `;
    expect(ownerBoundary[0]).toEqual({ isSuperuser: false, canCreateSchema: false, canReadMigrations: false, ownsHistoryTable: false });
    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename='task_outcome_history' AND indexdef LIKE 'CREATE UNIQUE INDEX%'`;
    expect(indexes.map((row) => row.indexname)).toContain('task_outcome_history_corrects_outcome_id_key');
    expect(indexes.map((row) => row.indexname)).toContain('task_outcome_history_task_id_corrects_outcome_id_key');
    const historyPrivileges = await prisma.$queryRaw<Array<{ canSelect: boolean; canInsert: boolean; canUpdate: boolean; canDelete: boolean }>>`
      SELECT has_table_privilege(current_user, 'public.task_outcome_history', 'SELECT') AS "canSelect",
             has_table_privilege(current_user, 'public.task_outcome_history', 'INSERT') AS "canInsert",
             has_table_privilege(current_user, 'public.task_outcome_history', 'UPDATE') AS "canUpdate",
             has_table_privilege(current_user, 'public.task_outcome_history', 'DELETE') AS "canDelete"
    `;
    expect(historyPrivileges[0]).toEqual({ canSelect: true, canInsert: true, canUpdate: false, canDelete: false });
    await expect(prisma.$executeRaw`UPDATE task_outcome_history SET notes='tampered' WHERE id=${outcomeId}::uuid`).rejects.toBeTruthy();
    await expect(prisma.$executeRaw`DELETE FROM task_outcome_history WHERE id=${outcomeId}::uuid`).rejects.toBeTruthy();
    await expect(prisma.task.delete({ where: { id: task.id } })).rejects.toBeTruthy();
    const otherTask = await makeTask({ title: 'Different correction owner' });
    const correctionId = randomUUID();
    await expect(prisma.$executeRaw`INSERT INTO task_outcome_history (id,task_id,status,title_snapshot,corrects_outcome_id) VALUES (${correctionId}::uuid,${otherTask.id}::uuid,'MISSED','invalid cross-task correction',${outcomeId}::uuid)`).rejects.toBeTruthy();
    await prisma.$executeRaw`INSERT INTO task_outcome_history (id,task_id,status,title_snapshot,corrects_outcome_id) VALUES (${correctionId}::uuid,${task.id}::uuid,'MISSED','first valid correction',${outcomeId}::uuid)`;
    await expect(prisma.$executeRaw`INSERT INTO task_outcome_history (id,task_id,status,title_snapshot,corrects_outcome_id) VALUES (${randomUUID()}::uuid,${task.id}::uuid,'MISSED','duplicate correction',${outcomeId}::uuid)`).rejects.toBeTruthy();
    const selfId = randomUUID();
    await expect(prisma.$executeRaw`INSERT INTO task_outcome_history (id,task_id,status,title_snapshot,corrects_outcome_id) VALUES (${selfId}::uuid,${task.id}::uuid,'MISSED','invalid self correction',${selfId}::uuid)`).rejects.toBeTruthy();
    await expect(prisma.$executeRaw`UPDATE tasks SET recovery_of_task_id=id WHERE id=${task.id}::uuid`).rejects.toBeTruthy();
    await expect(prisma.$executeRaw`UPDATE tasks SET recovery_of_task_id=${randomUUID()}::uuid WHERE id=${task.id}::uuid`).rejects.toBeTruthy();
  });

  it('keeps overdue, today and upcoming semantics consistent with summaries and status', async () => {
    const { localToday, nextLocalDate } = await import('./dates.js');
    const today = localToday('Asia/Colombo');
    const tomorrow = nextLocalDate(today);
    const old = await makeTask({ title: 'Long overdue', deadlineDate: '2000-01-01' });
    await makeTask({ title: 'No deadline' });
    const completed = await makeTask({ title: 'Completed old', deadlineDate: '2000-01-01' });
    await patchTask(completed.id, completed.updatedAt, { status: 'COMPLETED' });
    const missed = await makeTask({ title: 'Missed old', deadlineDate: '2000-01-01' });
    const missedState = await prisma.task.findUniqueOrThrow({ where: { id: missed.id } });
    await patchTask(missed.id, missedState.updatedAt.toISOString(), { status: 'MISSED' });
    await makeTask({ title: 'Due today', deadlineDate: today });
    await makeTask({ title: 'Due tomorrow', deadlineDate: tomorrow });

    const overdue = await fetch(`${baseUrl}/tasks?view=overdue`, { headers: headers() });
    const todayView = await fetch(`${baseUrl}/tasks?view=today`, { headers: headers() });
    const upcoming = await fetch(`${baseUrl}/tasks?view=upcoming`, { headers: headers() });
    expect((await overdue.json() as any).items.map((task: any) => task.id)).toContain(old.id);
    expect((await todayView.json() as any).items.map((task: any) => task.title)).toEqual(['Due today']);
    expect((await upcoming.json() as any).items.map((task: any) => task.title)).toContain('Due tomorrow');
    const summary = (await (await fetch(`${baseUrl}/tasks/summary`, { headers: headers() })).json() as any).summary;
    expect(summary).toMatchObject({ total: 6, pending: 4, completed: 1, missed: 1, overdue: 1, dueToday: 1, upcoming: 1 });
    expect((await fetch(`${baseUrl}/tasks?view=overdue&status=COMPLETED`, { headers: headers() })).status).toBe(200);
  });

  it('combines search and filters, bounds pages, and returns stable deterministic ordering', async () => {
    const categoryResponse = await fetch(`${baseUrl}/categories`, { method: 'POST', headers: headers(true), body: JSON.stringify({ name: 'Learning' }) });
    const category = (await categoryResponse.json() as any).category;
    await makeTask({ title: 'Search target', description: 'unique phrase', categoryId: category.id, priority: 'HIGH' });
    await makeTask({ title: 'Unrelated task', description: 'different', categoryId: category.id, priority: 'LOW' });
    await makeTask({ title: 'Other category', categoryId: null, priority: 'HIGH' });
    const query = `q=unique%20phrase&status=PENDING&priority=HIGH&categoryId=${category.id}&sortBy=priority&pageSize=1`;
    const first = await fetch(`${baseUrl}/tasks?${query}`, { headers: headers() });
    const body = await first.json() as any;
    expect(body.total).toBe(1);
    expect(body.items[0].title).toBe('Search target');
    expect((await fetch(`${baseUrl}/tasks?pageSize=101`, { headers: headers() })).status).toBe(422);
    expect((await fetch(`${baseUrl}/tasks?sortBy=private`, { headers: headers() })).status).toBe(422);
    expect((await fetch(`${baseUrl}/tasks?page=0`, { headers: headers() })).status).toBe(422);
    const allA = await fetch(`${baseUrl}/tasks?sortBy=priority&sortOrder=asc`, { headers: headers() }).then((response) => response.json() as Promise<any>);
    const allB = await fetch(`${baseUrl}/tasks?sortBy=priority&sortOrder=asc`, { headers: headers() }).then((response) => response.json() as Promise<any>);
    expect(allA.items.map((task: any) => task.id)).toEqual(allB.items.map((task: any) => task.id));
    expect((await fetch(`${baseUrl}/tasks?q=%27%20OR%201%3D1%20--`, { headers: headers() }).then((response) => response.json() as Promise<any>)).total).toBe(0);
  });

  it('deactivates referenced categories without deleting tasks and rejects duplicate concurrent categories', async () => {
    const category = (await (await fetch(`${baseUrl}/categories`, { method: 'POST', headers: headers(true), body: JSON.stringify({ name: 'Work' }) })).json() as any).category;
    const rename = await fetch(`${baseUrl}/categories/${category.id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify({ name: 'Projects' }) });
    expect((await rename.json() as any).category.name).toBe('Projects');
    expect((await fetch(`${baseUrl}/categories`, { method: 'POST', headers: headers(true), body: JSON.stringify({ name: 'Projects' }) })).status).toBe(409);
    const linked = await makeTask({ title: 'Keep category history', categoryId: category.id });
    const secondLinked = await makeTask({ title: 'Keep second task', categoryId: category.id });
    const deleted = await fetch(`${baseUrl}/categories/${category.id}`, { method: 'DELETE', headers: headers(true) });
    expect(deleted.status).toBe(204);
    const stillThere = await prisma.task.findUniqueOrThrow({ where: { id: linked.id }, include: { category: true } });
    expect(stillThere.categoryId).toBe(category.id);
    expect(stillThere.category?.active).toBe(false);
    expect((await fetch(`${baseUrl}/tasks?categoryId=${category.id}`, { headers: headers() }).then((response) => response.json() as Promise<any>)).total).toBe(2);
    expect(await prisma.task.count({ where: { id: { in: [linked.id, secondLinked.id] } } })).toBe(2);
    expect((await postTask({ title: 'Inactive category rejected', categoryId: category.id })).status).toBe(422);

    const duplicate = await Promise.all(['Read', 'Read'].map((name) => fetch(`${baseUrl}/categories`, { method: 'POST', headers: headers(true), body: JSON.stringify({ name }) })));
    expect(duplicate.map((response) => response.status).sort()).toEqual([201, 409]);
  });

  it('serializes concurrent task edits and concurrent completion against one expected version', async () => {
    const task = await makeTask({ title: 'Concurrent update' });
    const [editA, editB] = await Promise.all([
      patchTask(task.id, task.updatedAt, { title: 'Version A' }),
      patchTask(task.id, task.updatedAt, { title: 'Version B' }),
    ]);
    expect([editA.status, editB.status].sort()).toEqual([200, 409]);
    const winner = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    const [completed, staleMissed] = await Promise.all([
      patchTask(task.id, winner.updatedAt.toISOString(), { status: 'COMPLETED' }),
      patchTask(task.id, winner.updatedAt.toISOString(), { status: 'MISSED' }),
    ]);
    expect([completed.status, staleMissed.status].sort()).toEqual([200, 409]);
    const state = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    if (state.status === 'COMPLETED') expect(state.completedAt).toBeInstanceOf(Date);
    else expect(state.completedAt).toBeNull();
  });

  it('serializes concurrent edit/delete and category deactivate/assignment races', async () => {
    const task = await makeTask({ title: 'Edit or delete' });
    const [edit, remove] = await Promise.all([
      patchTask(task.id, task.updatedAt, { title: 'Racing edit' }),
      fetch(`${baseUrl}/tasks/${task.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, confirm: true }) }),
    ]);
    expect([edit.status, remove.status].filter((status) => status === 200 || status === 204)).toHaveLength(1);
    expect([edit.status, remove.status].every((status) => [200, 204, 404, 409].includes(status))).toBe(true);

    const category = (await (await fetch(`${baseUrl}/categories`, { method: 'POST', headers: headers(true), body: JSON.stringify({ name: 'Race category' }) })).json() as any).category;
    const [assignment, deactivation] = await Promise.all([
      postTask({ title: 'Assignment race', categoryId: category.id }),
      fetch(`${baseUrl}/categories/${category.id}`, { method: 'DELETE', headers: headers(true) }),
    ]);
    expect([201, 422]).toContain(assignment.status);
    expect(deactivation.status).toBe(204);
    if (assignment.status === 201) {
      const taskResult = (await assignment.json() as any).task;
      const stored = await prisma.task.findUniqueOrThrow({ where: { id: taskResult.id }, include: { category: true } });
      expect(stored.category?.id).toBe(category.id);
      expect(stored.category?.active).toBe(false);
    }
  });

  it('rolls back failed transactions and preserves consistent summaries after mutations', async () => {
    const before = await prisma.category.count();
    await expect(prisma.$transaction(async (tx) => {
      await tx.category.create({ data: { accountId, name: 'Rollback only' } });
      throw new Error('synthetic rollback');
    })).rejects.toThrow('synthetic rollback');
    expect(await prisma.category.count()).toBe(before);

    const task = await makeTask({ title: 'Summary lifecycle' });
    const summaryBefore = (await (await fetch(`${baseUrl}/tasks/summary`, { headers: headers() })).json() as any).summary;
    expect(summaryBefore).toMatchObject({ total: 1, pending: 1, completed: 0, missed: 0, overdue: 0 });
    const completed = (await patchTask(task.id, task.updatedAt, { status: 'COMPLETED' }).then((response) => response.json()) as any).task;
    const summaryAfter = (await (await fetch(`${baseUrl}/tasks/summary`, { headers: headers() })).json() as any).summary;
    expect(summaryAfter).toMatchObject({ total: 1, pending: 0, completed: 1, missed: 0 });
    expect(completed.completedAt).toBeTruthy();
  });
});
