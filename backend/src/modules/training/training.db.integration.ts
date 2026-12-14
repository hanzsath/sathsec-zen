/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Server } from 'node:http';
import type { PrismaClient } from '@prisma/client';

const expectedHost = 'sathsec-zen-m9r2-it-db';
const expectedDatabase = 'sathsec_zen_m9_final2_it';
const expectedRuntimeRole = 'sathsec_zen_m9_runtime';
const expectedMarker = 'sathsec-zen-m9-integration-only';
const approved = process.env.ZEN_M9_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
const runtimeUrl = process.env.DATABASE_URL ?? '';
const fixtureUrl = process.env.ZEN_M9_IT_FIXTURE_URL ?? '';
function verifiedUrl(value: string, username: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('M9 Training integration URL is unavailable.'); }
  if (!approved || url.hostname !== expectedHost || url.port !== '5432' || url.pathname !== `/${expectedDatabase}` || decodeURIComponent(url.username) !== username) {
    throw new Error('Refusing M9 Training integration: approval, host, database, port or role does not match the isolated target.');
  }
  return url;
}
verifiedUrl(runtimeUrl, expectedRuntimeRole);
const migratorUrl = verifiedUrl(fixtureUrl, 'sathsec_zen_m9_migrator');
const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const origin = 'http://localhost:5174';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

let prisma: PrismaClient;
let fixturePool: InstanceType<typeof Pool>;
let runtimePool: InstanceType<typeof Pool>;
let server: Server;
let app: typeof import('../../app.js').app;
let accountId = '';
let baseUrl = '';
let cookie = '';
let csrf = '';
let dbVerified = false;

async function request(path: string, method = 'GET', body?: unknown, unsafe = method !== 'GET', headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}/api/v1/training${path}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(unsafe ? { Origin: origin, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function json<T>(response: Response): Promise<T> { return response.json() as Promise<T>; }

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.APP_ORIGIN = origin;
  process.env.FRONTEND_ORIGIN = origin;
  process.env.TRUSTED_ORIGINS = origin;
  process.env.COOKIE_SECURE = 'false';
  process.env.LOG_LEVEL = 'silent';
  const database = await import('../../db/prisma.js');
  prisma = database.prisma;
  fixturePool = new Pool({ connectionString: migratorUrl.toString(), max: 2, connectionTimeoutMillis: 5000 });
  runtimePool = new Pool({ connectionString: runtimeUrl, max: 4, connectionTimeoutMillis: 5000 });
  await prisma.$connect();
  const identity = await prisma.$queryRaw<Array<{ database: string; role: string; marker: string | null; superuser: boolean; canCreateDb: boolean; canCreateSchema: boolean; canReadMigrations: boolean }>>`
    SELECT current_database() AS database, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser,
      has_database_privilege(current_user,current_database(),'CREATE') AS "canCreateDb",
      has_schema_privilege(current_user,'public','CREATE') AS "canCreateSchema",
      has_table_privilege(current_user,'public._prisma_migrations','SELECT') AS "canReadMigrations"
    FROM pg_database WHERE datname=current_database()
  `;
  const current = identity[0];
  if (!current || current.database !== expectedDatabase || current.role !== expectedRuntimeRole || current.marker !== expectedMarker || current.superuser || current.canCreateDb || current.canCreateSchema || current.canReadMigrations) {
    throw new Error('Refusing M9 Training integration: runtime identity or restricted privileges did not match.');
  }
  const fixture = await fixturePool.query(`SELECT current_database() AS database,current_user AS role,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`);
  if (fixture.rows[0]?.database !== expectedDatabase || fixture.rows[0]?.role !== 'sathsec_zen_m9_migrator' || fixture.rows[0]?.marker !== expectedMarker) throw new Error('Refusing M9 Training fixtures: migrator identity or marker mismatch.');
  dbVerified = true;

  const existingOwner = await fixturePool.query(`SELECT id FROM accounts WHERE username LIKE 'm9-it-%' ORDER BY id LIMIT 1`);
  if (existingOwner.rows[0]) {
    accountId = existingOwner.rows[0].id;
  } else {
    const account = await fixturePool.query(`INSERT INTO accounts(id,singleton_key,username,display_name,password_hash,updated_at) VALUES($1::uuid,1,$2,'Synthetic M9 owner','not-a-login-credential',now()) RETURNING id`, [randomUUID(), `m9-it-${randomUUID()}`]);
    accountId = account.rows[0].id;
    await fixturePool.query(`INSERT INTO app_settings(id,account_id,timezone,updated_at) VALUES($1::uuid,$2::uuid,'Asia/Colombo',now())`, [randomUUID(), accountId]);
  }

  const sessionToken = randomBytes(32).toString('base64url');
  csrf = randomBytes(32).toString('base64url');
  await prisma.session.create({ data: {
    accountId, tokenHash: sha256(sessionToken), csrfTokenHash: sha256(csrf),
    expiresAt: new Date(Date.now() + 86_400_000), absoluteExpiresAt: new Date(Date.now() + 604_800_000),
  } });
  cookie = `sathsec_zen_session=${sessionToken}; sathsec_zen_csrf=${csrf}`;

  ({ app } = await import('../../app.js'));
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('M9 Training integration API did not bind loopback.');
  baseUrl = `http://127.0.0.1:${address.port}`;
}, 60_000);

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (prisma) await prisma.$disconnect();
  if (runtimePool) await runtimePool.end();
  if (fixturePool) await fixturePool.end();
  // The entire marked database is disposable and removed by its external harness.
  if (!dbVerified) throw new Error('M9 Training integration ended without proving the isolated database identity.');
});

describe('M9 Training isolated PostgreSQL API', () => {
  it('protects routes, validates Origin and CSRF, and returns private no-store headers', async () => {
    const unauthenticated = await fetch(`${baseUrl}/api/v1/training/exercises`);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('cache-control')).toContain('no-store');
    const missingCsrf = await fetch(`${baseUrl}/api/v1/training/exercises`, { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
    expect(missingCsrf.status).toBe(403);
    expect((await request('/exercises', 'POST', { name: 'Rejected', type: 'YOGA', trackingMode: 'DURATION' }, true, { Origin: 'https://untrusted.invalid' })).status).toBe(403);
    expect((await request('/exercises', 'POST', { name: 'Rejected', type: 'YOGA', trackingMode: 'DURATION' }, true, { 'X-CSRF-Token': 'A'.repeat(43) })).status).toBe(403);
    expect((await request('/exercises', 'POST', { name: 'Rejected', type: 'YOGA', trackingMode: 'DURATION', referenceUrl: 'http://example.invalid/video' })).status).toBe(422);
    const list = await request('/exercises', 'GET', undefined, false);
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toContain('no-store');
  });

  it('creates exercises and ordered plans, preserves snapshots, and records the push-up reference case', async () => {
    const push = await request('/exercises', 'POST', { name: 'Synthetic Push-up', type: 'CALISTHENICS', trackingMode: 'REPETITIONS', primaryMuscles: ['Chest'], referenceUrl: 'https://example.invalid/push-up' });
    expect(push.status).toBe(201);
    const exercise = (await json<{ exercise: any }>(push)).exercise;
    const planResponse = await request('/plans', 'POST', { name: 'Synthetic Push', type: 'CALISTHENICS', weekdays: [1, 3], exercises: [{ exerciseId: exercise.id, position: 1, sets: [8, 6, 4].map((targetRepetitions, i) => ({ position: i + 1, targetRepetitions, plannedRestSeconds: i < 2 ? 30 : null })) }] });
    expect(planResponse.status).toBe(201);
    const plan = (await json<{ plan: any }>(planResponse)).plan;
    const created = await request('/sessions', 'POST', { title: plan.name, type: 'CALISTHENICS', localDate: '2026-12-14', status: 'IN_PROGRESS', planId: plan.id, requestKey: randomUUID(), startedAt: '2026-12-14T18:00:00.000Z' });
    expect(created.status).toBe(201);
    const original = (await json<{ session: any }>(created)).session;
    expect(original.localDate).toBe('2026-12-14');
    expect(original.exercises[0].exerciseName).toBe('Synthetic Push-up');
    expect(original.exercises[0].sets.map((set: any) => set.plannedRepetitions)).toEqual([8, 6, 4]);

    const planUpdated = await request(`/plans/${plan.id}`, 'PATCH', { expectedUpdatedAt: plan.updatedAt, name: 'Renamed plan' });
    expect(planUpdated.status).toBe(200);
    const updatedPlan = (await json<{ plan: any }>(planUpdated)).plan;
    const historyAfterPlanEdit = await request(`/sessions/${original.id}`, 'GET', undefined, false);
    expect((await json<{ session: any }>(historyAfterPlanEdit)).session).toMatchObject({ title: plan.name, planNameSnapshot: plan.name });

    const exerciseGroup = original.exercises[0];
    const actualSets = exerciseGroup.sets.map((set: any, i: number) => ({
      position: set.position, plannedRepetitions: set.plannedRepetitions,
      actualRepetitions: [8, 6, 1][i], failedAttempts: i === 2 ? 1 : 0,
      plannedRestSeconds: set.plannedRestSeconds, actualRestSeconds: i < 2 ? [5, 20][i] : null,
    }));
    const edit = await request(`/sessions/${original.id}`, 'PATCH', {
      expectedUpdatedAt: original.updatedAt, title: original.title, type: original.type, localDate: original.localDate, status: 'IN_PROGRESS', planId: plan.id,
      startedAt: original.startedAt, finishedAt: null, exercises: [{ exerciseId: exercise.id, position: 1, exerciseName: exerciseGroup.exerciseName, type: 'CALISTHENICS', trackingMode: 'REPETITIONS', sets: actualSets }],
    });
    expect(edit.status).toBe(200);
    const edited = (await json<{ session: any }>(edit)).session;
    expect(edited.exercises[0].sets.reduce((n: number, set: any) => n + (set.plannedRepetitions ?? 0), 0)).toBe(18);
    expect(edited.exercises[0].sets.reduce((n: number, set: any) => n + (set.actualRepetitions ?? 0), 0)).toBe(15);
    expect(edited.exercises[0].sets.reduce((n: number, set: any) => n + (set.failedAttempts ?? 0), 0)).toBe(1);
    expect(edited.exercises[0].sets.map((set: any) => set.actualRestSeconds)).toEqual([5, 20, null]);
    const finalized = await request(`/sessions/${original.id}/finalize`, 'POST', { expectedUpdatedAt: edited.updatedAt, status: 'COMPLETED', finishedAt: '2026-12-14T18:40:00.000Z' });
    expect(finalized.status).toBe(200);
    const completed = (await json<{ session: any }>(finalized)).session;
    const progressResponse = await request(`/progress/exercises/${exercise.id}`, 'GET', undefined, false);
    expect(progressResponse.status).toBe(200);
    const progress = (await json<{ progress: any }>(progressResponse)).progress;
    expect(progress.totalSuccessfulRepetitions).toBe(15);
    expect(progress.plannedRepetitions).toBe(18);
    expect(progress.repetitionAchievementPercent).toBeCloseTo(83.333, 2);

    const sourceSet = completed.exercises[0].sets[2];
    let revision = completed;
    for (const [actualRepetitions, reason] of [[2, 'Synthetic correction one'], [3, 'Synthetic correction two']] as const) {
      const currentSet = revision.exercises[0].sets[2];
      const correction = await request(`/sessions/${revision.id}/corrections`, 'POST', { expectedUpdatedAt: revision.updatedAt, correctionReason: reason, confirm: true, replacement: { status: 'COMPLETED', setCorrections: [{ id: currentSet.id, actualRepetitions, failedAttempts: 0 }] } });
      expect(correction.status, await correction.clone().text()).toBe(201);
      revision = (await json<{ session: any }>(correction)).session;
    }
    const originalAgain = (await json<{ session: any }>(await request(`/sessions/${completed.id}`, 'GET', undefined, false))).session;
    expect(originalAgain.exercises[0].sets[2].actualRepetitions).toBe(1);
    const finalSet = revision.exercises[0].sets[2];
    expect(finalSet.actualRepetitions).toBe(3);
    const afterCorrections = (await json<{ progress: any }>(await request(`/progress/exercises/${exercise.id}`, 'GET', undefined, false))).progress;
    expect(afterCorrections.totalSuccessfulRepetitions).toBe(17);
    expect(afterCorrections.outcomeCounts.COMPLETED).toBe(1);

    const stale = await request(`/sessions/${completed.id}/corrections`, 'POST', { expectedUpdatedAt: completed.updatedAt, correctionReason: 'Stale branch', confirm: true, replacement: { status: 'COMPLETED', setCorrections: [{ id: sourceSet.id, actualRepetitions: 4 }] } });
    expect(stale.status).toBe(409);
    const archive = await request(`/exercises/${exercise.id}/archive`, 'POST', { expectedUpdatedAt: exercise.updatedAt });
    expect(archive.status).toBe(200);
    const historical = (await json<{ session: any }>(await request(`/sessions/${original.id}`, 'GET', undefined, false))).session;
    expect(historical.exercises[0].exerciseName).toBe('Synthetic Push-up');
    const archivedExercise = (await json<{ exercise: any }>(archive)).exercise;
    expect(archivedExercise.archivedAt).not.toBeNull();
    const restoredExercise = await request(`/exercises/${exercise.id}/restore`, 'POST', { expectedUpdatedAt: archivedExercise.updatedAt });
    expect(restoredExercise.status).toBe(200);

    const archivePlan = await request(`/plans/${plan.id}/archive`, 'POST', { expectedUpdatedAt: updatedPlan.updatedAt });
    expect(archivePlan.status).toBe(200);
    const archivedPlan = (await json<{ plan: any }>(archivePlan)).plan;
    expect(archivedPlan.archivedAt).not.toBeNull();
    const restorePlan = await request(`/plans/${plan.id}/restore`, 'POST', { expectedUpdatedAt: archivedPlan.updatedAt });
    expect(restorePlan.status).toBe(200);
  });

  it('supports Yoga rounds, missed-session recovery, and terminal child move protection under the runtime role', async () => {
    const poseResponse = await request('/exercises', 'POST', { name: 'Synthetic Side Hold', type: 'YOGA', trackingMode: 'DURATION', difficulty: 'beginner', personalNotes: 'Synthetic only' });
    expect(poseResponse.status).toBe(201);
    const pose = (await json<{ exercise: any }>(poseResponse)).exercise;
    const missedResponse = await request('/sessions', 'POST', { title: 'Missed Yoga', type: 'YOGA', localDate: '2026-12-14', status: 'IN_PROGRESS', requestKey: randomUUID(), exercises: [{ exerciseId: pose.id, position: 1, exerciseName: pose.name, type: 'YOGA', trackingMode: 'DURATION', sets: [{ position: 1, side: 'LEFT', plannedHoldSeconds: 60, plannedRestSeconds: 20 }, { position: 2, side: 'RIGHT', plannedHoldSeconds: 60, plannedRestSeconds: 20 }, { position: 3, side: 'BOTH', plannedHoldSeconds: 90 }] }] });
    expect(missedResponse.status).toBe(201);
    const planned = (await json<{ session: any }>(missedResponse)).session;
    const missedResponseFinal = await request(`/sessions/${planned.id}/finalize`, 'POST', { expectedUpdatedAt: planned.updatedAt, status: 'MISSED' });
    expect(missedResponseFinal.status).toBe(200);
    const missed = (await json<{ session: any }>(missedResponseFinal)).session;
    const recoveryBody = { expectedUpdatedAt: missed.updatedAt, requestKey: randomUUID(), confirm: true, localDate: '2026-12-15', title: 'Recovery Yoga' };
    const recoveryResponse = await request(`/sessions/${missed.id}/recover`, 'POST', recoveryBody);
    expect(recoveryResponse.status).toBe(201);
    const recovery = (await json<{ session: any }>(recoveryResponse)).session;
    expect(recovery.recoveryOfSessionId).toBe(missed.id);
    expect(recovery.exercises[0].sets.map((set: any) => set.side)).toEqual(['LEFT', 'RIGHT', 'BOTH']);
    expect(recovery.exercises[0].sets.map((set: any) => set.actualHoldSeconds)).toEqual([null, null, null]);
    const duplicate = await request(`/sessions/${missed.id}/recover`, 'POST', recoveryBody);
    expect(duplicate.status).toBe(201);
    expect((await json<{ session: any }>(duplicate)).session.id).toBe(recovery.id);
    const deliberateSecondRecovery = await request(`/sessions/${missed.id}/recover`, 'POST', { ...recoveryBody, requestKey: randomUUID(), title: 'Second Recovery Yoga' });
    expect(deliberateSecondRecovery.status).toBe(201);
    const secondRecovery = (await json<{ session: any }>(deliberateSecondRecovery)).session;
    expect(secondRecovery.id).not.toBe(recovery.id);
    expect(secondRecovery.recoveryOfSessionId).toBe(missed.id);

    const correctedMiss = await request(`/sessions/${missed.id}/corrections`, 'POST', {
      expectedUpdatedAt: missed.updatedAt, correctionReason: 'Synthetic record correction after recovery was created', confirm: true,
      replacement: { status: 'COMPLETED', setCorrections: [] },
    });
    expect(correctedMiss.status, await correctedMiss.clone().text()).toBe(201);
    const correctionRevision = (await json<{ session: any }>(correctedMiss)).session;
    const originalWithRecovery = (await json<{ session: any }>(await request(`/sessions/${missed.id}`, 'GET', undefined, false))).session;
    expect(originalWithRecovery.status).toBe('MISSED');
    expect(originalWithRecovery.correctedBy.id).toBe(correctionRevision.id);
    expect(originalWithRecovery.recoveries.map((row: any) => row.id)).toEqual(expect.arrayContaining([recovery.id, secondRecovery.id]));
    expect((await json<{ session: any }>(await request(`/sessions/${recovery.id}`, 'GET', undefined, false))).session.recoveryOfSessionId).toBe(missed.id);

    const yogaPerformanceResponse = await request('/sessions', 'POST', {
      title: 'Recorded Yoga rounds', type: 'YOGA', localDate: '2026-12-15', status: 'IN_PROGRESS', requestKey: randomUUID(),
      exercises: [{ exerciseId: pose.id, position: 1, exerciseName: pose.name, type: 'YOGA', trackingMode: 'DURATION', notes: 'Synthetic pose snapshot', sets: [
        { position: 1, side: 'LEFT', plannedHoldSeconds: 60, actualHoldSeconds: 75, plannedRestSeconds: 10, actualRestSeconds: 12, perceivedDifficulty: 4, notes: 'Left side' },
        { position: 2, side: 'RIGHT', plannedHoldSeconds: 60, actualHoldSeconds: 80, plannedRestSeconds: 10, actualRestSeconds: 15, perceivedDifficulty: 5, notes: 'Right side' },
        { position: 3, side: 'BOTH', plannedHoldSeconds: 90, actualHoldSeconds: 105, plannedRestSeconds: 20, actualRestSeconds: 25, perceivedDifficulty: 6, notes: 'Bilateral round' },
      ] }],
    });
    expect(yogaPerformanceResponse.status, await yogaPerformanceResponse.clone().text()).toBe(201);
    const yogaPerformance = (await json<{ session: any }>(yogaPerformanceResponse)).session;
    expect(yogaPerformance.localDate).toContain('2026-12-15');
    expect(yogaPerformance.exercises[0].notes).toBe('Synthetic pose snapshot');
    expect(yogaPerformance.exercises[0].sets.map((set: any) => [set.side, set.plannedHoldSeconds, set.actualHoldSeconds, set.actualRestSeconds, set.perceivedDifficulty, set.notes])).toEqual([
      ['LEFT', 60, 75, 12, 4, 'Left side'], ['RIGHT', 60, 80, 15, 5, 'Right side'], ['BOTH', 90, 105, 25, 6, 'Bilateral round'],
    ]);

    const draftResponse = await request('/sessions', 'POST', { title: 'Editable draft', type: 'YOGA', localDate: '2026-12-15', status: 'PLANNED', requestKey: randomUUID(), exercises: [{ exerciseId: pose.id, position: 1, exerciseName: pose.name, type: 'YOGA', trackingMode: 'DURATION', sets: [{ position: 1, side: 'BOTH', plannedHoldSeconds: 30, actualHoldSeconds: 0 }] }] });
    expect(draftResponse.status).toBe(201);
    const draft = (await json<{ session: any }>(draftResponse)).session;
    const terminalResponse = await request(`/sessions/${draft.id}/finalize`, 'POST', { expectedUpdatedAt: draft.updatedAt, status: 'COMPLETED' });
    expect(terminalResponse.status).toBe(200);
    const terminal = (await json<{ session: any }>(terminalResponse)).session;
    await expect(runtimePool.query("UPDATE training_sessions SET status='IN_PROGRESS' WHERE id=$1", [terminal.id])).rejects.toMatchObject({ code: '55000' });
    await expect(runtimePool.query('DELETE FROM training_sessions WHERE id=$1', [terminal.id])).rejects.toMatchObject({ code: '42501' });
    await expect(fixturePool.query('DELETE FROM training_sessions WHERE id=$1', [terminal.id])).rejects.toMatchObject({ code: '55000' });
    const targetResponse = await request('/sessions', 'POST', { title: 'Draft target', type: 'YOGA', localDate: '2026-12-15', status: 'PLANNED', requestKey: randomUUID(), exercises: [{ exerciseId: pose.id, position: 1, exerciseName: pose.name, type: 'YOGA', trackingMode: 'DURATION', sets: [{ position: 1, side: 'BOTH', plannedHoldSeconds: 30 }] }] });
    const target = (await json<{ session: any }>(targetResponse)).session;
    const terminalExerciseId = terminal.exercises[0].id;
    const targetId = target.id;
    await expect(runtimePool.query('UPDATE training_session_exercises SET session_id=$1,position=10 WHERE id=$2', [targetId, terminalExerciseId])).rejects.toMatchObject({ code: '55000' });
    await expect(runtimePool.query('UPDATE training_session_sets SET session_exercise_id=$1,position=10 WHERE id=$2', [target.exercises[0].id, terminal.exercises[0].sets[0].id])).rejects.toMatchObject({ code: '55000' });
    const stored = await prisma.trainingSession.findFirstOrThrow({ where: { id: terminal.id }, include: { exercises: { include: { sets: true } } } });
    expect(stored.exercises[0].sessionId).toBe(terminal.id);
    expect(stored.exercises[0].sets[0].actualHoldSeconds).toBe(0);
  });

  it('guards both old and new parents for exercise and set writes', async () => {
    const libraryResponse = await request('/exercises', 'POST', { name: 'Trigger matrix pose', type: 'YOGA', trackingMode: 'DURATION' });
    expect(libraryResponse.status, await libraryResponse.clone().text()).toBe(201);
    const libraryExercise = (await json<{ exercise: any }>(libraryResponse)).exercise;
    async function createSession(title: string, status: 'PLANNED' | 'COMPLETED') {
      const response = await request('/sessions', 'POST', {
        title, type: 'YOGA', localDate: '2026-12-14', status: 'PLANNED', requestKey: randomUUID(),
        exercises: [{ exerciseId: libraryExercise.id, exerciseName: `${title} snapshot`, type: 'YOGA', trackingMode: 'DURATION', position: 1,
          sets: [{ position: 1, plannedHoldSeconds: 30, side: 'BOTH' }] }],
      });
      expect(response.status, await response.clone().text()).toBe(201);
      let session = (await json<{ session: any }>(response)).session;
      if (status === 'COMPLETED') {
        const finalized = await request(`/sessions/${session.id}/finalize`, 'POST', { expectedUpdatedAt: session.updatedAt, status });
        expect(finalized.status, await finalized.clone().text()).toBe(200);
        session = (await json<{ session: any }>(finalized)).session;
      }
      return prisma.trainingSession.findUniqueOrThrow({ where: { id: session.id }, include: { exercises: { include: { sets: true } } } });
    }
    const editableA = await createSession('Trigger matrix draft A', 'PLANNED');
    const editableB = await createSession('Trigger matrix draft B', 'PLANNED');
    const finalizedA = await createSession('Trigger matrix final A', 'COMPLETED');
    const finalizedB = await createSession('Trigger matrix final B', 'COMPLETED');
    const exerciseA = editableA.exercises[0];
    const exerciseB = editableB.exercises[0];
    const exerciseFinalA = finalizedA.exercises[0];
    const exerciseFinalB = finalizedB.exercises[0];
    const runtime = await runtimePool.connect();
    async function mutation(sql: string, params: unknown[], allowed: boolean) {
      await runtime.query('BEGIN');
      let errorCode: string | null = null;
      try { await runtime.query(sql, params); } catch (error) { errorCode = (error as { code?: string }).code ?? 'unknown'; }
      if (errorCode) await runtime.query('ROLLBACK');
      else if (allowed) await runtime.query('COMMIT');
      else await runtime.query('ROLLBACK');
      if (allowed) expect(errorCode).toBeNull();
      else expect(errorCode).toBe('55000');
    }
    try {
      await mutation('UPDATE training_session_exercises SET session_id=$1,position=2 WHERE id=$2', [editableB.id, exerciseA.id], true);
      await mutation('UPDATE training_session_exercises SET session_id=$1,position=2 WHERE id=$2', [finalizedA.id, exerciseB.id], false);
      await mutation('UPDATE training_session_exercises SET session_id=$1,position=3 WHERE id=$2', [editableA.id, exerciseFinalA.id], false);
      await mutation('UPDATE training_session_exercises SET session_id=$1,position=2 WHERE id=$2', [finalizedB.id, exerciseFinalA.id], false);
      await mutation("UPDATE training_session_exercises SET exercise_name='blocked' WHERE id=$1", [exerciseFinalB.id], false);
      await mutation("UPDATE training_session_exercises SET exercise_name='editable' WHERE id=$1", [exerciseB.id], true);

      const refreshedA = await prisma.trainingSession.findUniqueOrThrow({ where: { id: editableA.id }, include: { exercises: { include: { sets: true } } } });
      const refreshedB = await prisma.trainingSession.findUniqueOrThrow({ where: { id: editableB.id }, include: { exercises: { include: { sets: true } } } });
      const refreshedFA = await prisma.trainingSession.findUniqueOrThrow({ where: { id: finalizedA.id }, include: { exercises: { include: { sets: true } } } });
      const refreshedFB = await prisma.trainingSession.findUniqueOrThrow({ where: { id: finalizedB.id }, include: { exercises: { include: { sets: true } } } });
      const movedExercise = refreshedB.exercises.find((row) => row.id === exerciseA.id)!;
      const draftExercise = refreshedA.exercises.find((row) => row.id === exerciseFinalA.id);
      expect(movedExercise.sessionId).toBe(editableB.id);
      expect(draftExercise).toBeUndefined();
      expect(refreshedFA.exercises[0].sessionId).toBe(finalizedA.id);
      expect(refreshedFA.exercises[0].id).toBe(exerciseFinalA.id);
      expect(refreshedFB.exercises[0].exerciseName).toBe('Trigger matrix pose');

      const sourceSet = movedExercise.sets[0];
      const draftTarget = refreshedB.exercises.find((row) => row.id === exerciseB.id)!;
      const finalSource = refreshedFA.exercises[0].sets[0];
      const finalTarget = refreshedFB.exercises[0].sets[0];
      await mutation('UPDATE training_session_sets SET session_exercise_id=$1,position=2 WHERE id=$2', [draftTarget.id, sourceSet.id], true);
      await mutation('UPDATE training_session_sets SET session_exercise_id=$1,position=2 WHERE id=$2', [refreshedFB.exercises[0].id, finalSource.id], false);
      await mutation('UPDATE training_session_sets SET session_exercise_id=$1,position=3 WHERE id=$2', [draftTarget.id, finalTarget.id], false);
      await mutation('UPDATE training_session_sets SET actual_hold_seconds=31 WHERE id=$1', [finalTarget.id], false);
      await mutation('UPDATE training_session_sets SET actual_hold_seconds=0 WHERE id=$1', [sourceSet.id], true);
      await mutation('INSERT INTO training_session_sets(id,session_exercise_id,position,planned_hold_seconds) VALUES($1,$2,4,10)', [randomUUID(), refreshedFB.exercises[0].id], false);
      await mutation('DELETE FROM training_session_sets WHERE id=$1', [finalTarget.id], false);

      const finalStored = await prisma.trainingSession.findUniqueOrThrow({ where: { id: finalizedB.id }, include: { exercises: { include: { sets: true } } } });
      expect(finalStored.exercises[0].sets).toHaveLength(1);
      expect(finalStored.exercises[0].sets[0].actualHoldSeconds).toBeNull();
      const editableStored = await prisma.trainingSession.findUniqueOrThrow({ where: { id: editableB.id }, include: { exercises: { include: { sets: true } } } });
      expect(editableStored.exercises.some((row) => row.id === exerciseB.id && row.sets.some((set) => set.id === sourceSet.id && set.actualHoldSeconds === 0))).toBe(true);
    } finally { runtime.release(); }
  });

  it('serializes competing plan edits and opposing session finalizations under an owner lock', async () => {
    async function waitForWaiters(blockerPid: number, expected: number) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const result = await fixturePool.query(`SELECT count(*)::int AS count FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [blockerPid]);
        if (result.rows[0].count >= expected) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`Expected ${expected} requests to wait on the controlled owner lock.`);
    }
    async function withOwnerGate<T>(run: (blockerPid: number) => Promise<T>): Promise<T> {
      const lock = await runtimePool.connect();
      await lock.query('BEGIN');
      await lock.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE', [accountId]);
      const blockerPid = Number((await lock.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      try {
        const pending = run(blockerPid);
        // The Prisma pool may queue the second HTTP request client-side; one observed
        // PostgreSQL waiter plus both dispatched requests provides a bounded gate.
        await waitForWaiters(blockerPid, 1);
        await lock.query('COMMIT');
        return await pending;
      } catch (error) {
        await lock.query('ROLLBACK');
        throw error;
      } finally { lock.release(); }
    }

    const planResponse = await request('/plans', 'POST', { name: 'Concurrent synthetic plan', type: 'CALISTHENICS', exercises: [] });
    expect(planResponse.status).toBe(201);
    const plan = (await json<{ plan: any }>(planResponse)).plan;
    const planResults = await withOwnerGate(async () => Promise.all([
      request(`/plans/${plan.id}`, 'PATCH', { expectedUpdatedAt: plan.updatedAt, name: 'Concurrent plan A' }),
      request(`/plans/${plan.id}`, 'PATCH', { expectedUpdatedAt: plan.updatedAt, name: 'Concurrent plan B' }),
    ]));
    expect(planResults.map((response) => response.status).sort()).toEqual([200, 409]);
    const currentPlan = (await json<{ plan: any }>(await request(`/plans/${plan.id}`, 'GET', undefined, false))).plan;
    expect(['Concurrent plan A', 'Concurrent plan B']).toContain(currentPlan.name);

    const sessionResponse = await request('/sessions', 'POST', { title: 'Concurrent terminal outcome', type: 'CALISTHENICS', localDate: '2026-12-14', status: 'IN_PROGRESS', requestKey: randomUUID(), exercises: [] });
    expect(sessionResponse.status).toBe(201);
    const session = (await json<{ session: any }>(sessionResponse)).session;
    const outcomeResults = await withOwnerGate(async () => Promise.all([
      request(`/sessions/${session.id}/finalize`, 'POST', { expectedUpdatedAt: session.updatedAt, status: 'COMPLETED' }),
      request(`/sessions/${session.id}/finalize`, 'POST', { expectedUpdatedAt: session.updatedAt, status: 'MISSED' }),
    ]));
    expect(outcomeResults.map((response) => response.status).sort()).toEqual([200, 409]);
    const resultingSession = (await json<{ session: any }>(await request(`/sessions/${session.id}`, 'GET', undefined, false))).session;
    expect(['COMPLETED', 'MISSED']).toContain(resultingSession.status);
  });

  it('serializes session edits, corrections, recovery requests, and library changes against snapshots', async () => {
    async function waitForOwnerWaiters(blockerPid: number, expected: number) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const result = await fixturePool.query('SELECT count(*)::int AS count FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [blockerPid]);
        if (result.rows[0].count >= expected) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`Expected ${expected} API operations to wait on the controlled owner lock.`);
    }
    async function queueInOrder(first: () => Promise<Response>, second: () => Promise<Response>) {
      const lock = await runtimePool.connect();
      await lock.query('BEGIN');
      await lock.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE', [accountId]);
      const blockerPid = Number((await lock.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      try {
        const firstResponse = first();
        await waitForOwnerWaiters(blockerPid, 1);
        const secondResponse = second();
        // Keep the first operation queued on the database owner row before
        // dispatching its opponent. The Prisma pool may queue that request
        // client-side, so do not require a second PostgreSQL waiter here.
        await new Promise((resolve) => setTimeout(resolve, 50));
        await lock.query('COMMIT');
        return await Promise.all([firstResponse, secondResponse]);
      } catch (error) {
        await lock.query('ROLLBACK');
        throw error;
      } finally { lock.release(); }
    }
    async function createSession(title: string, status: 'IN_PROGRESS' | 'MISSED' = 'IN_PROGRESS') {
      const response = await request('/sessions', 'POST', { title, type: 'YOGA', localDate: '2026-12-14', status: 'IN_PROGRESS', requestKey: randomUUID(), exercises: [] });
      expect(response.status, await response.clone().text()).toBe(201);
      const created = (await json<{ session: any }>(response)).session;
      if (status === 'MISSED') {
        const finalized = await request(`/sessions/${created.id}/finalize`, 'POST', { expectedUpdatedAt: created.updatedAt, status });
        expect(finalized.status, await finalized.clone().text()).toBe(200);
        return (await json<{ session: any }>(finalized)).session;
      }
      return created;
    }
    function correctionBody(source: any, title: string) {
      return { expectedUpdatedAt: source.updatedAt, correctionReason: `Synthetic ${title}`, confirm: true, replacement: { title, status: source.status === 'MISSED' ? 'COMPLETED' : 'COMPLETED', setCorrections: [] } };
    }
    function recoveryBody(source: any, requestKey: string) {
      return { expectedUpdatedAt: source.updatedAt, requestKey, confirm: true, localDate: '2026-12-15', title: 'Concurrent recovery' };
    }

    for (const [firstTitle, secondTitle] of [['Edit wins', 'Stale edit'], ['Reverse edit wins', 'Reverse stale edit']]) {
      const source = await createSession(firstTitle);
      const edit = (title: string) => request(`/sessions/${source.id}`, 'PATCH', { expectedUpdatedAt: source.updatedAt, title, type: 'YOGA', localDate: '2026-12-14', status: 'IN_PROGRESS', exercises: [] });
      const results = await queueInOrder(() => edit(firstTitle), () => edit(secondTitle));
      expect(results.map((response) => response.status)).toEqual([200, 409]);
      const stored = (await json<{ session: any }>(await request(`/sessions/${source.id}`, 'GET', undefined, false))).session;
      expect(stored.title).toBe(firstTitle);
    }

    for (const [winnerTitle, loserTitle] of [['Correction wins', 'Stale correction'], ['Reverse correction wins', 'Reverse stale correction']]) {
      const draft = await createSession(winnerTitle);
      const terminalResponse = await request(`/sessions/${draft.id}/finalize`, 'POST', { expectedUpdatedAt: draft.updatedAt, status: 'COMPLETED' });
      const source = (await json<{ session: any }>(terminalResponse)).session;
      const results = await queueInOrder(
        () => request(`/sessions/${source.id}/corrections`, 'POST', correctionBody(source, winnerTitle)),
        () => request(`/sessions/${source.id}/corrections`, 'POST', correctionBody(source, loserTitle)),
      );
      expect(results.map((response) => response.status)).toEqual([201, 409]);
      const stored = (await json<{ session: any }>(await request(`/sessions/${source.id}`, 'GET', undefined, false))).session;
      expect(stored.correctedBy.title).toBe(winnerTitle);
    }

    const duplicateSource = await createSession('Concurrent duplicate recovery', 'MISSED');
    const duplicateKey = randomUUID();
    const duplicateResults = await queueInOrder(
      () => request(`/sessions/${duplicateSource.id}/recover`, 'POST', recoveryBody(duplicateSource, duplicateKey)),
      () => request(`/sessions/${duplicateSource.id}/recover`, 'POST', recoveryBody(duplicateSource, duplicateKey)),
    );
    expect(duplicateResults.map((response) => response.status)).toEqual([201, 201]);
    expect((await json<{ session: any }>(duplicateResults[0])).session.id).toBe((await json<{ session: any }>(duplicateResults[1])).session.id);
    const duplicateState = (await json<{ session: any }>(await request(`/sessions/${duplicateSource.id}`, 'GET', undefined, false))).session;
    expect(duplicateState.recoveries).toHaveLength(1);

    const correctedFirst = await createSession('Correction before recovery', 'MISSED');
    const correctionThenRecovery = await queueInOrder(
      () => request(`/sessions/${correctedFirst.id}/corrections`, 'POST', correctionBody(correctedFirst, 'Corrected before recovery')),
      () => request(`/sessions/${correctedFirst.id}/recover`, 'POST', recoveryBody(correctedFirst, randomUUID())),
    );
    expect(correctionThenRecovery.map((response) => response.status)).toEqual([201, 409]);
    expect((await json<{ session: any }>(await request(`/sessions/${correctedFirst.id}`, 'GET', undefined, false))).session.recoveries).toHaveLength(0);

    const recoveryFirst = await createSession('Recovery before correction', 'MISSED');
    const recoveryThenCorrection = await queueInOrder(
      () => request(`/sessions/${recoveryFirst.id}/recover`, 'POST', recoveryBody(recoveryFirst, randomUUID())),
      () => request(`/sessions/${recoveryFirst.id}/corrections`, 'POST', correctionBody(recoveryFirst, 'Corrected after recovery')),
    );
    expect(recoveryThenCorrection.map((response) => response.status)).toEqual([201, 201]);
    const recoveryState = (await json<{ session: any }>(await request(`/sessions/${recoveryFirst.id}`, 'GET', undefined, false))).session;
    expect(recoveryState.recoveries).toHaveLength(1);
    const recoveryCreated = (await json<{ session: any }>(recoveryThenCorrection[0])).session;
    expect(recoveryState.recoveries[0].id).toBe(recoveryCreated.id);
    expect((await json<{ session: any }>(await request(`/sessions/${recoveryCreated.id}`, 'GET', undefined, false))).session.recoveryOfSessionId).toBe(recoveryFirst.id);
    expect(recoveryState.correctedBy.title).toBe('Corrected after recovery');

    const exerciseResponse = await request('/exercises', 'POST', { name: 'Concurrent snapshot exercise', type: 'CALISTHENICS', trackingMode: 'REPETITIONS' });
    const exercise = (await json<{ exercise: any }>(exerciseResponse)).exercise;
    const planResponse = await request('/plans', 'POST', { name: 'Concurrent snapshot plan', type: 'CALISTHENICS', exercises: [{ exerciseId: exercise.id, position: 1, sets: [{ position: 1, targetRepetitions: 8 }] }] });
    const plan = (await json<{ plan: any }>(planResponse)).plan;
    const changedPlan = () => request(`/plans/${plan.id}`, 'PATCH', { expectedUpdatedAt: plan.updatedAt, name: 'Edited snapshot plan', exercises: [{ exerciseId: exercise.id, position: 1, sets: [{ position: 1, targetRepetitions: 10 }] }] });
    const startFromPlan = (title: string) => request('/sessions', 'POST', { title, type: 'CALISTHENICS', localDate: '2026-12-14', status: 'PLANNED', requestKey: randomUUID(), planId: plan.id });
    const planFirst = await queueInOrder(changedPlan, () => startFromPlan('Snapshot after plan edit'));
    expect(planFirst.map((response) => response.status)).toEqual([200, 201]);
    const snapshotAfterEdit = (await json<{ session: any }>(planFirst[1])).session;
    expect(snapshotAfterEdit.planNameSnapshot).toBe('Edited snapshot plan');
    expect(snapshotAfterEdit.exercises[0].sets[0].plannedRepetitions).toBe(10);

    const currentPlan = (await json<{ plan: any }>(await request(`/plans/${plan.id}`, 'GET', undefined, false))).plan;
    const renameAgain = () => request(`/plans/${plan.id}`, 'PATCH', { expectedUpdatedAt: currentPlan.updatedAt, name: 'Plan after second session', exercises: [{ exerciseId: exercise.id, position: 1, sets: [{ position: 1, targetRepetitions: 12 }] }] });
    const sessionFirst = await queueInOrder(() => startFromPlan('Snapshot before plan edit'), renameAgain);
    expect(sessionFirst.map((response) => response.status)).toEqual([201, 200]);
    const snapshotBeforeEdit = (await json<{ session: any }>(sessionFirst[0])).session;
    expect(snapshotBeforeEdit.planNameSnapshot).toBe('Edited snapshot plan');
    expect(snapshotBeforeEdit.exercises[0].sets[0].plannedRepetitions).toBe(10);

    const archiveExercise = () => request(`/exercises/${exercise.id}/archive`, 'POST', { expectedUpdatedAt: exercise.updatedAt });
    const manualSession = (title: string) => request('/sessions', 'POST', { title, type: 'CALISTHENICS', localDate: '2026-12-14', status: 'PLANNED', requestKey: randomUUID(), exercises: [{ exerciseId: exercise.id, position: 1, exerciseName: exercise.name, type: 'CALISTHENICS', trackingMode: 'REPETITIONS', sets: [{ position: 1, plannedRepetitions: 5 }] }] });
    const snapshotBeforeArchive = await queueInOrder(() => manualSession('Snapshot before archive'), archiveExercise);
    expect(snapshotBeforeArchive.map((response) => response.status)).toEqual([201, 200]);
    expect((await json<{ session: any }>(snapshotBeforeArchive[0])).session.exercises[0].exerciseName).toBe('Concurrent snapshot exercise');
    const archivedExercise = (await json<{ exercise: any }>(snapshotBeforeArchive[1])).exercise;
    const restoreExercise = await request(`/exercises/${exercise.id}/restore`, 'POST', { expectedUpdatedAt: archivedExercise.updatedAt });
    expect(restoreExercise.status).toBe(200);
    const exerciseBeforeArchiveRace = (await json<{ exercise: any }>(await request(`/exercises/${exercise.id}`, 'GET', undefined, false))).exercise;
    const archiveFirst = await queueInOrder(
      () => request(`/exercises/${exercise.id}/archive`, 'POST', { expectedUpdatedAt: exerciseBeforeArchiveRace.updatedAt }),
      () => manualSession('No session after archive'),
    );
    expect(archiveFirst.map((response) => response.status)).toEqual([200, 409]);
  });

  it('enforces owner-scoped, terminal-source, exclusive and immutable recovery/correction links', async () => {
    async function createBareSession(title: string, type: 'CALISTHENICS' | 'YOGA' = 'YOGA') {
      const response = await request('/sessions', 'POST', { title, type, localDate: '2026-12-14', status: 'IN_PROGRESS', requestKey: randomUUID(), exercises: [] });
      expect(response.status, await response.clone().text()).toBe(201);
      return (await json<{ session: any }>(response)).session;
    }
    const draftA = await createBareSession('Link guard draft A');
    const draftB = await createBareSession('Link guard draft B');
    const invalidCorrectionDraft = await createBareSession('Link guard invalid correction target');
    const missedDraft = await createBareSession('Link guard missed source');
    const missedFinal = (await json<{ session: any }>(await request(`/sessions/${missedDraft.id}/finalize`, 'POST', { expectedUpdatedAt: missedDraft.updatedAt, status: 'MISSED' }))).session;
    const anotherMissedDraft = await createBareSession('Link guard another missed source');
    const anotherMissedFinal = (await json<{ session: any }>(await request(`/sessions/${anotherMissedDraft.id}/finalize`, 'POST', { expectedUpdatedAt: anotherMissedDraft.updatedAt, status: 'MISSED' }))).session;
    const completeDraft = await createBareSession('Link guard correction source');
    const completeFinal = (await json<{ session: any }>(await request(`/sessions/${completeDraft.id}/finalize`, 'POST', { expectedUpdatedAt: completeDraft.updatedAt, status: 'COMPLETED' }))).session;

    // The existing accounts_single_owner_check makes a second account an invalid fixture;
    // a foreign or nonexistent session identifier must still fail the owner-scoped lookup.
    const foreignSourceId = randomUUID();

    await expect(runtimePool.query('UPDATE training_sessions SET recovery_of_session_id=$1 WHERE id=$2', [draftB.id, draftA.id])).rejects.toMatchObject({ code: '23514' });
    await expect(runtimePool.query('UPDATE training_sessions SET recovery_of_session_id=$1,corrects_session_id=$2,correction_reason=$3 WHERE id=$4', [missedFinal.id, completeFinal.id, 'invalid combined relationship', draftA.id])).rejects.toMatchObject({ code: '23514' });
    await expect(runtimePool.query('UPDATE training_sessions SET recovery_of_session_id=$1 WHERE id=$2', [foreignSourceId, draftA.id])).rejects.toMatchObject({ code: '23503' });

    await runtimePool.query('UPDATE training_sessions SET recovery_of_session_id=$1 WHERE id=$2', [missedFinal.id, draftA.id]);
    await expect(runtimePool.query('UPDATE training_sessions SET recovery_of_session_id=$1 WHERE id=$2', [anotherMissedFinal.id, draftA.id])).rejects.toMatchObject({ code: '55000' });
    await expect(runtimePool.query('UPDATE training_sessions SET recovery_of_session_id=NULL WHERE id=$1', [draftA.id])).rejects.toMatchObject({ code: '55000' });
    await expect(runtimePool.query('UPDATE training_sessions SET recovery_of_session_id=$1 WHERE id=$2', [draftA.id, draftB.id])).rejects.toMatchObject({ code: '23514' });

    await runtimePool.query("UPDATE training_sessions SET corrects_session_id=$1,correction_reason='synthetic correction link' WHERE id=$2", [completeFinal.id, draftB.id]);
    await expect(runtimePool.query("UPDATE training_sessions SET corrects_session_id=$1,correction_reason='rewritten correction link' WHERE id=$2", [missedFinal.id, draftB.id])).rejects.toMatchObject({ code: '55000' });
    await expect(runtimePool.query('UPDATE training_sessions SET corrects_session_id=NULL WHERE id=$1', [draftB.id])).rejects.toMatchObject({ code: '55000' });
    await expect(runtimePool.query("UPDATE training_sessions SET corrects_session_id=$1,correction_reason='invalid draft source' WHERE id=$2", [draftA.id, invalidCorrectionDraft.id])).rejects.toMatchObject({ code: '23514' });
    const stored = await fixturePool.query(`SELECT id,recovery_of_session_id,corrects_session_id,correction_reason FROM training_sessions WHERE id = ANY($1::uuid[]) ORDER BY id`, [[draftA.id, draftB.id]]);
    expect(stored.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: draftA.id, recovery_of_session_id: missedFinal.id, corrects_session_id: null }),
      expect.objectContaining({ id: draftB.id, recovery_of_session_id: null, corrects_session_id: completeFinal.id, correction_reason: 'synthetic correction link' }),
    ]));
  });

  it('confirms runtime privilege boundaries and PostgreSQL bounds', async () => {
    const privilege = await runtimePool.query(`
      SELECT has_table_privilege(current_user,'public.training_sessions','SELECT') AS read_sessions,
        has_table_privilege(current_user,'public.training_sessions','UPDATE') AS update_sessions,
        has_table_privilege(current_user,'public.training_sessions','DELETE') AS delete_sessions,
        has_schema_privilege(current_user,'public','CREATE') AS create_schema,
        has_table_privilege(current_user,'public._prisma_migrations','SELECT') AS read_migrations,
        pg_has_role(current_user,'sathsec_zen_m9_migrator','MEMBER') AS migrator_member,
        pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.training_sessions'::regclass)) AS table_owner,
        pg_get_userbyid((SELECT proowner FROM pg_proc WHERE oid='training_guard_session_links()'::regprocedure)) AS link_function_owner,
        (SELECT count(*)::int FROM pg_trigger WHERE tgrelid IN ('public.training_sessions'::regclass,'public.training_session_exercises'::regclass,'public.training_session_sets'::regclass) AND NOT tgisinternal AND tgenabled='O') AS enabled_guards`);
    expect(privilege.rows[0]).toEqual({ read_sessions: true, update_sessions: true, delete_sessions: false, create_schema: false, read_migrations: false, migrator_member: false, table_owner: 'sathsec_zen_m9_migrator', link_function_owner: 'sathsec_zen_m9_migrator', enabled_guards: 4 });

    const libraryResponse = await request('/exercises', 'POST', { name: 'Bounds test exercise', type: 'CALISTHENICS', trackingMode: 'REPETITIONS' });
    const library = (await json<{ exercise: any }>(libraryResponse)).exercise;
    const sessionResponse = await request('/sessions', 'POST', { title: 'Bounds test session', type: 'CALISTHENICS', localDate: '2026-12-14', status: 'IN_PROGRESS', requestKey: randomUUID(), startedAt: '2026-12-14T18:00:00.000Z', exercises: [{ exerciseId: library.id, position: 1, exerciseName: library.name, type: 'CALISTHENICS', trackingMode: 'REPETITIONS', sets: [{ position: 1, plannedRepetitions: 5 }] }] });
    const session = (await json<{ session: any }>(sessionResponse)).session;
    const set = session.exercises[0].sets[0];
    await expect(runtimePool.query('INSERT INTO training_session_sets(id,session_exercise_id,position,planned_repetitions) VALUES($1,$2,1,6)', [randomUUID(), session.exercises[0].id])).rejects.toMatchObject({ code: '23505' });
    await expect(runtimePool.query('UPDATE training_session_sets SET failed_attempts=-1 WHERE id=$1', [set.id])).rejects.toMatchObject({ code: '23514' });
    await expect(runtimePool.query('UPDATE training_sessions SET finished_at=started_at WHERE id=$1', [session.id])).rejects.toMatchObject({ code: '23514' });
    await expect(runtimePool.query('DELETE FROM training_sessions WHERE id=$1', [session.id])).rejects.toMatchObject({ code: '42501' });
    const after = await prisma.trainingSession.findUniqueOrThrow({ where: { id: session.id }, include: { exercises: { include: { sets: true } } } });
    expect(after.exercises[0].sets).toHaveLength(1);
    expect(after.exercises[0].sets[0].failedAttempts).toBeNull();
  });

  it('serializes finalization against child insertion and rejects a child write after finalization wins', async () => {
    async function createRaceRows(title: string) {
      const sessionId = randomUUID(); const exerciseId = randomUUID(); const setId = randomUUID();
      await fixturePool.query(`INSERT INTO training_sessions(id,account_id,title,type,local_date,status) VALUES($1,$2,$3,'YOGA','2026-12-14','IN_PROGRESS')`, [sessionId, accountId, title]);
      await fixturePool.query(`INSERT INTO training_session_exercises(id,account_id,session_id,position,exercise_name,type,tracking_mode) VALUES($1,$2,$3,1,$4,'YOGA','DURATION')`, [exerciseId, accountId, sessionId, `${title} snapshot`]);
      await fixturePool.query(`INSERT INTO training_session_sets(id,session_exercise_id,position,planned_hold_seconds) VALUES($1,$2,1,30)`, [setId, exerciseId]);
      return { sessionId, exerciseId, setId };
    }
    async function waitForBlocker(blockedPid: number, blockerPid: number) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const result = await fixturePool.query('SELECT $2::int = ANY(pg_blocking_pids($1::int)) AS blocked', [blockedPid, blockerPid]);
        if (result.rows[0].blocked) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error('The competing Training write did not block on the expected session row.');
    }

    const childFirst = await createRaceRows('Child first race');
    const childWriter = await runtimePool.connect(); const finalizer = await runtimePool.connect();
    try {
      await childWriter.query('BEGIN');
      await childWriter.query('INSERT INTO training_session_sets(id,session_exercise_id,position,planned_hold_seconds) VALUES($1,$2,2,20)', [randomUUID(), childFirst.exerciseId]);
      const childPid = Number((await childWriter.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      await finalizer.query('BEGIN');
      const finalizerPid = Number((await finalizer.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      const finish = finalizer.query("UPDATE training_sessions SET status='COMPLETED' WHERE id=$1", [childFirst.sessionId]);
      await waitForBlocker(finalizerPid, childPid);
      await childWriter.query('COMMIT');
      await finish;
      await finalizer.query('COMMIT');
    } finally {
      try { await childWriter.query('ROLLBACK'); } catch { /* transaction may already have completed */ }
      try { await finalizer.query('ROLLBACK'); } catch { /* transaction may already have completed */ }
      childWriter.release(); finalizer.release();
    }
    const afterChildFirst = await prisma.trainingSession.findUniqueOrThrow({ where: { id: childFirst.sessionId }, include: { exercises: { include: { sets: true } } } });
    expect(afterChildFirst.status).toBe('COMPLETED');
    expect(afterChildFirst.exercises[0].sets).toHaveLength(2);

    const finalizeFirst = await createRaceRows('Finalization first race');
    const firstFinalizer = await runtimePool.connect(); const childEditor = await runtimePool.connect();
    let childWrite: Promise<string | null>;
    try {
      await firstFinalizer.query('BEGIN');
      await firstFinalizer.query("UPDATE training_sessions SET status='COMPLETED' WHERE id=$1", [finalizeFirst.sessionId]);
      const finalizerPid = Number((await firstFinalizer.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      await childEditor.query('BEGIN');
      const editorPid = Number((await childEditor.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      childWrite = childEditor.query("UPDATE training_session_sets SET notes='late edit' WHERE id=$1", [finalizeFirst.setId]).then(() => null, (error: { code?: string }) => error.code ?? 'unknown');
      await waitForBlocker(editorPid, finalizerPid);
      await firstFinalizer.query('COMMIT');
      const sqlstate = await childWrite;
      expect(sqlstate).toBe('55000');
    } finally {
      try { await firstFinalizer.query('ROLLBACK'); } catch { /* transaction may already have completed */ }
      try { await childEditor.query('ROLLBACK'); } catch { /* transaction may already have completed */ }
      firstFinalizer.release();
      childEditor.release();
    }
    const afterFinalizerFirst = await prisma.trainingSession.findUniqueOrThrow({ where: { id: finalizeFirst.sessionId }, include: { exercises: { include: { sets: true } } } });
    expect(afterFinalizerFirst.status).toBe('COMPLETED');
    expect(afterFinalizerFirst.exercises[0].sets[0].notes).toBeNull();
  });

  it('serializes finalization against every exercise and set child-write path in both orderings', async () => {
    type Group = { sessionA: string; sessionB: string; exerciseA: string; exerciseB: string; setA: string; setB: string };
    async function createGroup(label: string): Promise<Group> {
      const ids = Array.from({ length: 6 }, () => randomUUID());
      const [sessionA, sessionB, exerciseA, exerciseB, setA, setB] = ids;
      await fixturePool.query(`INSERT INTO training_sessions(id,account_id,title,type,local_date,status) VALUES($1,$2,$3,'YOGA','2026-12-14','IN_PROGRESS'),($4,$2,$5,'YOGA','2026-12-14','IN_PROGRESS')`, [sessionA, accountId, `${label} A`, sessionB, `${label} B`]);
      await fixturePool.query(`INSERT INTO training_session_exercises(id,account_id,session_id,position,exercise_name,type,tracking_mode) VALUES($1,$2,$3,1,$4,'YOGA','DURATION'),($5,$2,$6,1,$7,'YOGA','DURATION')`, [exerciseA, accountId, sessionA, `${label} exercise A`, exerciseB, sessionB, `${label} exercise B`]);
      await fixturePool.query(`INSERT INTO training_session_sets(id,session_exercise_id,position,planned_hold_seconds) VALUES($1,$2,1,30),($3,$4,1,30)`, [setA, exerciseA, setB, exerciseB]);
      return { sessionA, sessionB, exerciseA, exerciseB, setA, setB };
    }
    type Operation = { name: string; sql: string; values: (group: Group) => unknown[]; verify: string; verifyValues: (group: Group) => unknown[]; accepted: Record<string, unknown>; rejected: Record<string, unknown> };
    const operations: Operation[] = [
      { name: 'exercise insert', sql: 'INSERT INTO training_session_exercises(id,account_id,session_id,position,exercise_name,type,tracking_mode) VALUES($1,$2,$3,2,$4,\'YOGA\',\'DURATION\')', values: (g) => [randomUUID(), accountId, g.sessionA, 'Concurrent inserted exercise'], verify: 'SELECT count(*)::int AS n FROM training_session_exercises WHERE session_id=$1', verifyValues: (g) => [g.sessionA], accepted: { n: 2 }, rejected: { n: 1 } },
      { name: 'exercise modification', sql: 'UPDATE training_session_exercises SET notes=\'concurrent edit\' WHERE id=$1', values: (g) => [g.exerciseA], verify: 'SELECT notes FROM training_session_exercises WHERE id=$1', verifyValues: (g) => [g.exerciseA], accepted: { notes: 'concurrent edit' }, rejected: { notes: null } },
      { name: 'exercise movement from OLD parent', sql: 'UPDATE training_session_exercises SET session_id=$1,position=2 WHERE id=$2', values: (g) => [g.sessionB, g.exerciseA], verify: 'SELECT session_id::text AS parent FROM training_session_exercises WHERE id=$1', verifyValues: (g) => [g.exerciseA], accepted: { parent: '' }, rejected: { parent: '' } },
      { name: 'exercise movement into NEW parent', sql: 'UPDATE training_session_exercises SET session_id=$1,position=2 WHERE id=$2', values: (g) => [g.sessionA, g.exerciseB], verify: 'SELECT session_id::text AS parent FROM training_session_exercises WHERE id=$1', verifyValues: (g) => [g.exerciseB], accepted: { parent: '' }, rejected: { parent: '' } },
      { name: 'set insertion', sql: 'INSERT INTO training_session_sets(id,session_exercise_id,position,planned_hold_seconds) VALUES($1,$2,2,20)', values: (g) => [randomUUID(), g.exerciseA], verify: 'SELECT count(*)::int AS n FROM training_session_sets WHERE session_exercise_id=$1', verifyValues: (g) => [g.exerciseA], accepted: { n: 2 }, rejected: { n: 1 } },
      { name: 'set modification', sql: 'UPDATE training_session_sets SET notes=\'concurrent edit\' WHERE id=$1', values: (g) => [g.setA], verify: 'SELECT notes FROM training_session_sets WHERE id=$1', verifyValues: (g) => [g.setA], accepted: { notes: 'concurrent edit' }, rejected: { notes: null } },
      { name: 'set movement from OLD parent', sql: 'UPDATE training_session_sets SET session_exercise_id=$1,position=2 WHERE id=$2', values: (g) => [g.exerciseB, g.setA], verify: 'SELECT session_exercise_id::text AS parent FROM training_session_sets WHERE id=$1', verifyValues: (g) => [g.setA], accepted: { parent: '' }, rejected: { parent: '' } },
      { name: 'set movement into NEW parent', sql: 'UPDATE training_session_sets SET session_exercise_id=$1,position=2 WHERE id=$2', values: (g) => [g.exerciseA, g.setB], verify: 'SELECT session_exercise_id::text AS parent FROM training_session_sets WHERE id=$1', verifyValues: (g) => [g.setB], accepted: { parent: '' }, rejected: { parent: '' } },
    ];
    async function waitForLock(blockedPid: number, blockerPid: number) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const row = await fixturePool.query('SELECT $2::int = ANY(pg_blocking_pids($1::int)) AS blocked', [blockedPid, blockerPid]);
        if (row.rows[0].blocked) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('Finalization/child-write test did not observe the expected PostgreSQL row lock.');
    }
    for (const operation of operations) {
      const group = await createGroup(`Child-first ${operation.name}`);
      const child = await runtimePool.connect(); const finalizer = await runtimePool.connect();
      try {
        await child.query('BEGIN');
        await child.query(operation.sql, operation.values(group));
        const childPid = Number((await child.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
        await finalizer.query('BEGIN');
        const finalizerPid = Number((await finalizer.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
        const finalize = finalizer.query("UPDATE training_sessions SET status='COMPLETED' WHERE id=$1", [group.sessionA]);
        await waitForLock(finalizerPid, childPid);
        await child.query('COMMIT');
        await finalize;
        await finalizer.query('COMMIT');
      } finally {
        try { await child.query('ROLLBACK'); } catch { /* transaction may already have completed */ }
        try { await finalizer.query('ROLLBACK'); } catch { /* transaction may already have completed */ }
        child.release(); finalizer.release();
      }
      const accepted = await fixturePool.query(operation.verify, operation.verifyValues(group));
      if (operation.name === 'exercise movement from OLD parent') operation.accepted.parent = group.sessionB;
      if (operation.name === 'exercise movement into NEW parent') operation.accepted.parent = group.sessionA;
      if (operation.name === 'set movement from OLD parent') operation.accepted.parent = group.exerciseB;
      if (operation.name === 'set movement into NEW parent') operation.accepted.parent = group.exerciseA;
      expect(accepted.rows[0]).toEqual(operation.accepted);
      const state = await fixturePool.query('SELECT status FROM training_sessions WHERE id=$1', [group.sessionA]);
      expect(state.rows[0].status).toBe('COMPLETED');

      const groupFinal = await createGroup(`Finalize-first ${operation.name}`);
      const finalizerFirst = await runtimePool.connect(); const childSecond = await runtimePool.connect();
      let pending: Promise<string | null>;
      try {
        await finalizerFirst.query('BEGIN');
        await finalizerFirst.query("UPDATE training_sessions SET status='COMPLETED' WHERE id=$1", [groupFinal.sessionA]);
        const finalizerPid = Number((await finalizerFirst.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
        await childSecond.query('BEGIN');
        const childPid = Number((await childSecond.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
        pending = childSecond.query(operation.sql, operation.values(groupFinal)).then(() => null, (error: { code?: string }) => error.code ?? 'unknown');
        await waitForLock(childPid, finalizerPid);
        await finalizerFirst.query('COMMIT');
        expect(await pending).toBe('55000');
      } finally {
        try { await finalizerFirst.query('ROLLBACK'); } catch { /* transaction may already have completed */ }
        try { await childSecond.query('ROLLBACK'); } catch { /* rejected statement aborts the transaction */ }
        finalizerFirst.release(); childSecond.release();
      }
      const rejected = await fixturePool.query(operation.verify, operation.verifyValues(groupFinal));
      if (operation.name === 'exercise movement from OLD parent') operation.rejected.parent = groupFinal.sessionA;
      if (operation.name === 'exercise movement into NEW parent') operation.rejected.parent = groupFinal.sessionB;
      if (operation.name === 'set movement from OLD parent') operation.rejected.parent = groupFinal.exerciseA;
      if (operation.name === 'set movement into NEW parent') operation.rejected.parent = groupFinal.exerciseB;
      expect(rejected.rows[0]).toEqual(operation.rejected);
      const unchanged = await fixturePool.query('SELECT status FROM training_sessions WHERE id=$1', [groupFinal.sessionA]);
      expect(unchanged.rows[0].status).toBe('COMPLETED');
      if (operation.name.includes('movement from OLD')) {
        const row = await fixturePool.query('SELECT session_id::text FROM training_session_exercises WHERE id=$1', [groupFinal.exerciseA]);
        if (operation.name.startsWith('exercise')) expect(row.rows[0].session_id).toBe(groupFinal.sessionA);
        else {
          const setRow = await fixturePool.query('SELECT session_exercise_id::text FROM training_session_sets WHERE id=$1', [groupFinal.setA]);
          expect(setRow.rows[0].session_exercise_id).toBe(groupFinal.exerciseA);
        }
      }
    }
  });
});
