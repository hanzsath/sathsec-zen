/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { PrismaClient } from '@prisma/client';

const expectedHost = 'sathsec-zen-water-it-db';
const expectedDatabase = 'sathsec_zen_water_it';
const expectedRole = 'sathsec_zen_water_it_app';
const expectedMarker = 'sathsec-zen-water-integration-only';
const databaseUrl = process.env.DATABASE_URL ?? '';
const approved = process.env.ZEN_WATER_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
let parsedUrl: URL;
try { parsedUrl = new URL(databaseUrl); }
catch { throw new Error('Water integration tests require the approved isolated database URL.'); }
if (!approved || parsedUrl.hostname !== expectedHost || parsedUrl.port !== '5432' || parsedUrl.pathname !== `/${expectedDatabase}` || decodeURIComponent(parsedUrl.username) !== expectedRole) {
  throw new Error('Refusing Water integration tests: approval marker or exact isolated target did not match.');
}

const origin = 'http://localhost:5174';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const localToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
let prisma: PrismaClient;
let server: Server;
let baseUrl: string;
let accountId = '';
let cookie = '';
let csrf = '';
let databaseVerified = false;

async function assertDatabaseIdentity(): Promise<void> {
  const rows = await prisma.$queryRaw<Array<{ database: string; role: string; marker: string | null; superuser: boolean; createDb: boolean; createSchema: boolean; readMigrations: boolean }>>`
    SELECT current_database() AS database, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
      has_database_privilege(current_user, current_database(), 'CREATE') AS "createDb",
      has_schema_privilege(current_user, 'public', 'CREATE') AS "createSchema",
      has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS "readMigrations"
    FROM pg_database WHERE datname = current_database()
  `;
  const identity = rows[0];
  if (!identity || identity.database !== expectedDatabase || identity.role !== expectedRole || identity.marker !== expectedMarker || identity.superuser || identity.createDb || identity.createSchema || identity.readMigrations) {
    throw new Error('Refusing Water integration tests: database marker or restricted runtime-role checks failed.');
  }
  databaseVerified = true;
}

async function clearSyntheticData(): Promise<void> {
  await prisma.waterEntry.deleteMany();
  await prisma.waterGoalHistory.deleteMany();
  await prisma.session.deleteMany();
  await prisma.appSettings.deleteMany();
  await prisma.securityEvent.deleteMany();
  await prisma.loginAttempt.deleteMany();
  await prisma.account.deleteMany();
}

beforeAll(async () => {
  process.env.LOG_LEVEL ??= 'silent';
  process.env.TRUSTED_ORIGINS = origin;
  const database = await import('../../db/prisma.js');
  prisma = database.prisma;
  await prisma.$connect();
  await assertDatabaseIdentity();
  const { app } = await import('../../app.js');
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Water integration API did not bind to loopback.');
  baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
}, 60_000);

beforeEach(async () => {
  if (!databaseVerified) throw new Error('The isolated database identity was not verified.');
  await clearSyntheticData();
  const account = await prisma.account.create({ data: {
    singletonKey: 1,
    username: 'water-integration-owner',
    displayName: 'Synthetic Water Test Owner',
    passwordHash: 'not-a-login-credential',
    settings: { create: { timezone: 'Pacific/Auckland' } },
  } });
  accountId = account.id;
  const rawSession = randomBytes(32).toString('base64url');
  csrf = randomBytes(32).toString('base64url');
  await prisma.session.create({ data: {
    accountId,
    tokenHash: hash(rawSession),
    csrfTokenHash: hash(csrf),
    expiresAt: new Date(Date.now() + 86_400_000),
    absoluteExpiresAt: new Date(Date.now() + 604_800_000),
  } });
  cookie = `sathsec_zen_session=${rawSession}; sathsec_zen_csrf=${csrf}`;
});

afterAll(async () => {
  if (prisma && databaseVerified) await clearSyntheticData();
  if (prisma) await prisma.$disconnect();
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function headers(unsafe = false): Record<string, string> {
  return { Cookie: cookie, ...(unsafe ? { Origin: origin, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : {}) };
}
const getDay = (date: string) => fetch(`${baseUrl}/water?date=${date}`, { headers: headers() });
const postEntry = (body: Record<string, unknown>, extraHeaders: Record<string, string> = {}) => fetch(`${baseUrl}/water`, { method: 'POST', headers: { ...headers(true), ...extraHeaders }, body: JSON.stringify(body) });
const patchEntry = (id: string, expectedUpdatedAt: string, changes: Record<string, unknown>) => fetch(`${baseUrl}/water/${id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt, ...changes }) });
const goalRequest = (body: Record<string, unknown>, extraHeaders: Record<string, string> = {}) => fetch(`${baseUrl}/water/goals/today`, { method: 'POST', headers: { ...headers(true), ...extraHeaders }, body: JSON.stringify(body) });
const goalReference = (goal: any) => goal ? { id: goal.id, effectiveDate: goal.effectiveDate, revision: goal.revision } : null;

describe('isolated PostgreSQL Water integration', () => {
  it('enforces authenticated, Origin and CSRF controls and private no-store responses', async () => {
    const unauthenticated = await fetch(`${baseUrl}/water`);
    expect(unauthenticated.status, await unauthenticated.text()).toBe(401);
    expect(unauthenticated.headers.get('cache-control')).toContain('no-store');
    expect((await postEntry({ amountMl: 250 }, { 'X-CSRF-Token': '' })).status).toBe(403);
    expect((await postEntry({ amountMl: 250 }, { Origin: 'https://untrusted.invalid' })).status).toBe(403);
    const absentId = await fetch(`${baseUrl}/water/00000000-0000-4000-8000-000000000099`, { headers: headers() });
    expect(absentId.status).toBe(404);
    const response = await getDay(localToday());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await prisma.waterEntry.count()).toBe(0);
  });

  it('creates quick-add/custom entries with fixed Colombo attribution and date-only daily aggregation', async () => {
    const now = await postEntry({ amountMl: 150 });
    const repeated = await postEntry({ amountMl: 150 });
    const customInstant = '2026-04-04T18:31:00.000Z';
    const custom = await postEntry({ amountMl: 500, occurredAt: customInstant });
    expect([now.status, repeated.status, custom.status]).toEqual([201, 201, 201]);
    const customJson = await custom.json() as any;
    expect(customJson.entry.localDate).toBe('2026-04-05');
    expect(customJson.entry.occurredAt).toBe(new Date(customInstant).toISOString());
    const stored = await prisma.waterEntry.findUniqueOrThrow({ where: { id: customJson.entry.id } });
    expect(stored.localDate?.toISOString().slice(0, 10)).toBe('2026-04-05');
    const currentZone = await prisma.appSettings.findUniqueOrThrow({ where: { accountId } });
    expect(currentZone.timezone).toBe('Pacific/Auckland');
    const historicalDay = await (await getDay('2026-04-05')).json() as any;
    expect(historicalDay).toMatchObject({ date: '2026-04-05', timezone: 'Asia/Colombo', totalMl: 500, entryCount: 1, noGoal: true });
    await prisma.appSettings.update({ where: { accountId }, data: { timezone: 'Europe/London' } });
    expect((await getDay('2026-04-05').then((r) => r.json()) as any).totalMl).toBe(500);
    const utcBoundary = await postEntry({ amountMl: 250, occurredAt: '2026-04-04T18:30:00.000Z' });
    expect((await utcBoundary.json() as any).entry.localDate).toBe('2026-04-05');
    expect((await getDay('2026-04-05').then((r) => r.json()) as any).totalMl).toBe(750);
    const nextMidnight = await postEntry({ amountMl: 250, occurredAt: '2026-04-05T18:30:00.000Z' });
    expect((await nextMidnight.json() as any).entry.localDate).toBe('2026-04-06');
    expect((await getDay('2026-04-06').then((r) => r.json()) as any).totalMl).toBe(250);
    expect((await postEntry({ amountMl: 10_001 })).status).toBe(422);
    expect((await postEntry({ amountMl: 0 })).status).toBe(422);
    expect((await postEntry({ amountMl: 250, occurredAt: new Date(Date.now() + 60_000).toISOString() })).status).toBe(422);
  });

  it('preserves amount-only attribution, moves corrected timestamps across dates, detects stale writes, and deletes with confirmation', async () => {
    const created = await postEntry({ amountMl: 250, occurredAt: '2026-04-04T18:31:00.000Z' });
    const { entry } = await created.json() as any;
    const amountEdit = await patchEntry(entry.id, entry.updatedAt, { amountMl: 300 });
    expect(amountEdit.status).toBe(200);
    const edited = (await amountEdit.json() as any).entry;
    expect(edited.localDate).toBe('2026-04-05');
    expect(edited.occurredAt).toBe(entry.occurredAt);
    expect((await patchEntry(entry.id, entry.updatedAt, { amountMl: 400 })).status).toBe(409);
    expect((await fetch(`${baseUrl}/water/${entry.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: entry.updatedAt }) })).status).toBe(409);
    const movedResponse = await patchEntry(entry.id, edited.updatedAt, { occurredAt: '2026-04-05T18:31:00.000Z' });
    expect(movedResponse.status).toBe(200);
    const moved = (await movedResponse.json() as any).entry;
    expect(moved.localDate).toBe('2026-04-06');
    expect((await getDay('2026-04-05').then((r) => r.json()) as any).totalMl).toBe(0);
    expect((await getDay('2026-04-06').then((r) => r.json()) as any).totalMl).toBe(300);
    expect((await fetch(`${baseUrl}/water/${entry.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: moved.updatedAt }) })).status).toBe(204);
    expect(await prisma.waterEntry.count({ where: { accountId } })).toBe(0);
  });

  it('keeps unresolved legacy entries visible and out of daily totals until explicit attribution', async () => {
    const instant = new Date('2026-04-04T18:31:00.000Z');
    const legacy = await prisma.waterEntry.create({ data: { accountId, amountMl: 400, occurredAt: instant, localDate: null } });
    expect((await getDay('2026-04-05').then((r) => r.json()) as any).totalMl).toBe(0);
    const unresolvedResponse = await fetch(`${baseUrl}/water/unresolved`, { headers: headers() });
    const unresolved = (await unresolvedResponse.json() as any).entries[0];
    expect(unresolved).toMatchObject({ id: legacy.id, amountMl: 400, occurredAt: instant.toISOString(), localDate: null });
    const rejected = await fetch(`${baseUrl}/water/unresolved/${legacy.id}/attribute`, { method: 'POST', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: legacy.updatedAt.toISOString(), confirmedLocalDate: '2026-04-06', confirm: true }) });
    expect(rejected.status).toBe(409);
    const attributed = await fetch(`${baseUrl}/water/unresolved/${legacy.id}/attribute`, { method: 'POST', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: legacy.updatedAt.toISOString(), confirmedLocalDate: '2026-04-05', confirm: true }) });
    expect(attributed.status).toBe(200);
    const result = (await attributed.json() as any).entry;
    expect(result.localDate).toBe('2026-04-05');
    expect(result.occurredAt).toBe(instant.toISOString());
    expect((await getDay('2026-04-05').then((r) => r.json()) as any).totalMl).toBe(400);
  });

  it('creates goals only on demand, carries them forward, replaces today atomically, and preserves earlier rows', async () => {
    const date = localToday();
    expect((await getDay(date).then((r) => r.json()) as any).noGoal).toBe(true);
    expect(await prisma.waterGoalHistory.count({ where: { accountId } })).toBe(0);
    const priorDate = new Date(`${date}T00:00:00.000Z`);
    priorDate.setUTCDate(priorDate.getUTCDate() - 3);
    const prior = await prisma.waterGoalHistory.create({ data: { accountId, effectiveDate: priorDate, goalMl: 1800 } });
    const carry = await goalRequest({ effectiveDate: date, goalMl: 2000, expectedApplicableGoal: { id: prior.id, effectiveDate: priorDate.toISOString().slice(0, 10), revision: 1 }, confirmReplacement: false });
    expect(carry.status).toBe(200);
    const todayGoal = (await carry.json() as any).goal;
    expect(todayGoal).toMatchObject({ amountMl: 2000, effectiveDate: date, revision: 1 });
    const intake = await postEntry({ amountMl: 1000 });
    expect(intake.status).toBe(201);
    const replacement = await goalRequest({ effectiveDate: date, goalMl: 2500, expectedApplicableGoal: goalReference(todayGoal), confirmReplacement: true });
    expect(replacement.status).toBe(200);
    const summary = await replacement.json() as any;
    expect(summary).toMatchObject({ totalMl: 1000, progressPercent: 40, remainingMl: 1500 });
    expect(summary.goal.revision).toBe(2);
    expect((await prisma.waterGoalHistory.findUniqueOrThrow({ where: { id: prior.id } })).goalMl).toBe(1800);
    expect(await prisma.waterGoalHistory.count({ where: { accountId, effectiveDate: new Date(`${date}T00:00:00.000Z`) } })).toBe(1);
    expect((await goalRequest({ effectiveDate: date, goalMl: 3000, expectedApplicableGoal: goalReference(todayGoal), confirmReplacement: true })).status).toBe(409);
    const historical = new Date(`${date}T00:00:00.000Z`);
    historical.setUTCDate(historical.getUTCDate() - 1);
    expect((await goalRequest({ effectiveDate: historical.toISOString().slice(0, 10), goalMl: 1500, expectedApplicableGoal: goalReference(summary.goal), confirmReplacement: true })).status).toBe(409);
    expect((await goalRequest({ effectiveDate: date, goalMl: 10_001, expectedApplicableGoal: goalReference(summary.goal), confirmReplacement: true })).status).toBe(422);
  });

  it('serializes competing initial goals and same-day revisions through unique and revision constraints', async () => {
    const date = localToday();
    const initial = await Promise.all([
      goalRequest({ effectiveDate: date, goalMl: 1800, expectedApplicableGoal: null, confirmReplacement: false }),
      goalRequest({ effectiveDate: date, goalMl: 2000, expectedApplicableGoal: null, confirmReplacement: false }),
    ]);
    expect(initial.map((response) => response.status).sort()).toEqual([200, 409]);
    const winner = (await initial.find((response) => response.status === 200)!.json() as any).goal;
    const replacements = await Promise.all([
      goalRequest({ effectiveDate: date, goalMl: 2200, expectedApplicableGoal: goalReference(winner), confirmReplacement: true }),
      goalRequest({ effectiveDate: date, goalMl: 2300, expectedApplicableGoal: goalReference(winner), confirmReplacement: true }),
    ]);
    expect(replacements.map((response) => response.status).sort()).toEqual([200, 409]);
    const row = await prisma.waterGoalHistory.findUniqueOrThrow({ where: { id: winner.id } });
    expect(row.revision).toBe(2);
    expect([2200, 2300]).toContain(row.goalMl);
  });

  it('creates only one effective-today row when carried-forward goals are changed concurrently', async () => {
    const date = localToday();
    const priorDate = new Date(`${date}T00:00:00.000Z`);
    priorDate.setUTCDate(priorDate.getUTCDate() - 2);
    const prior = await prisma.waterGoalHistory.create({ data: { accountId, effectiveDate: priorDate, goalMl: 1600 } });
    const expected = { id: prior.id, effectiveDate: priorDate.toISOString().slice(0, 10), revision: 1 };
    const responses = await Promise.all([
      goalRequest({ effectiveDate: date, goalMl: 1800, expectedApplicableGoal: expected, confirmReplacement: false }),
      goalRequest({ effectiveDate: date, goalMl: 1900, expectedApplicableGoal: expected, confirmReplacement: false }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await prisma.waterGoalHistory.count({ where: { accountId, effectiveDate: new Date(`${date}T00:00:00.000Z`) } })).toBe(1);
    expect((await prisma.waterGoalHistory.findUniqueOrThrow({ where: { id: prior.id } })).goalMl).toBe(1600);
  });

  it('serializes competing entry edits and legacy attribution and preserves transaction rollback', async () => {
    const created = await postEntry({ amountMl: 250, occurredAt: '2026-04-04T18:31:00.000Z' });
    const { entry } = await created.json() as any;
    const edits = await Promise.all([
      patchEntry(entry.id, entry.updatedAt, { amountMl: 300 }),
      patchEntry(entry.id, entry.updatedAt, { amountMl: 350 }),
    ]);
    expect(edits.map((response) => response.status).sort()).toEqual([200, 409]);

    const raceCreated = await postEntry({ amountMl: 275, occurredAt: '2026-04-04T18:31:00.000Z' });
    const raceEntry = (await raceCreated.json() as any).entry;
    const editDelete = await Promise.all([
      patchEntry(raceEntry.id, raceEntry.updatedAt, { amountMl: 300 }),
      fetch(`${baseUrl}/water/${raceEntry.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: raceEntry.updatedAt }) }),
    ]);
    const statuses = editDelete.map((response) => response.status).sort();
    expect(statuses[1]).toBe(409);
    expect(statuses[0] === 200 || statuses[0] === 204).toBe(true);

    const unresolved = await prisma.waterEntry.create({ data: { accountId, amountMl: 400, occurredAt: new Date('2026-04-04T18:31:00.000Z'), localDate: null } });
    const attributions = await Promise.all([
      fetch(`${baseUrl}/water/unresolved/${unresolved.id}/attribute`, { method: 'POST', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: unresolved.updatedAt.toISOString(), confirmedLocalDate: '2026-04-05', confirm: true }) }),
      fetch(`${baseUrl}/water/unresolved/${unresolved.id}/attribute`, { method: 'POST', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: unresolved.updatedAt.toISOString(), confirmedLocalDate: '2026-04-05', confirm: true }) }),
    ]);
    expect(attributions.map((response) => response.status).sort()).toEqual([200, 409]);

    const before = await prisma.waterEntry.count({ where: { accountId } });
    await expect(prisma.$transaction(async (tx) => {
      await tx.waterEntry.create({ data: { accountId, amountMl: 999, occurredAt: new Date('2026-04-04T18:31:00.000Z'), localDate: new Date('2026-04-05T00:00:00.000Z') } });
      throw new Error('synthetic rollback');
    })).rejects.toThrow('synthetic rollback');
    expect(await prisma.waterEntry.count({ where: { accountId } })).toBe(before);
  });

  it('returns no-goal progress explicitly and leaves numeric progress uncapped', async () => {
    const date = localToday();
    const created = await postEntry({ amountMl: 2500 });
    expect(created.status).toBe(201);
    const first = await getDay(date).then((response) => response.json()) as any;
    expect(first).toMatchObject({ totalMl: 2500, noGoal: true, goal: null, progressPercent: null, remainingMl: null });
    const goal = await prisma.waterGoalHistory.create({ data: { accountId, effectiveDate: new Date(`${date}T00:00:00.000Z`), goalMl: 2000 } });
    const progress = await getDay(date).then((response) => response.json()) as any;
    expect(progress).toMatchObject({ totalMl: 2500, progressPercent: 125, remainingMl: 0, goal: { id: goal.id, revision: 1 } });
  });
});
