/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { PrismaClient } from '@prisma/client';

const expectedHost = 'sathsec-zen-knowledge-it-db';
const expectedDatabase = 'sathsec_zen_knowledge_it';
const expectedRole = 'sathsec_zen_knowledge_it_runtime';
const expectedMarker = 'sathsec-zen-knowledge-integration-only';
const databaseUrl = process.env.DATABASE_URL ?? '';
const approved = process.env.ZEN_KNOWLEDGE_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
const parsedUrl = new URL(databaseUrl);
if (!approved || parsedUrl.hostname !== expectedHost || parsedUrl.port !== '5432' || parsedUrl.pathname !== `/${expectedDatabase}` || decodeURIComponent(parsedUrl.username) !== expectedRole) throw new Error('Refusing Sleep integration tests outside the exact approved isolated target.');

const origin = 'http://localhost:5174';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const localDate = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
let prisma: PrismaClient; let server: Server; let api = ''; let accountId = ''; let token = ''; let csrf = ''; let sessionId = '';
let databaseVerified = false;

async function assertIdentity() {
  const rows = await prisma.$queryRaw<Array<{ database: string; role: string; marker: string | null; superuser: boolean; createDb: boolean; createSchema: boolean; readMigrations: boolean }>>`
    SELECT current_database() database, current_user role, shobj_description(oid, 'pg_database') marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) superuser,
      has_database_privilege(current_user,current_database(),'CREATE') "createDb",
      has_schema_privilege(current_user,'public','CREATE') "createSchema",
      has_table_privilege(current_user,'public._prisma_migrations','SELECT') "readMigrations"
    FROM pg_database WHERE datname=current_database()`;
  const row = rows[0];
  if (!row || row.database !== expectedDatabase || row.role !== expectedRole || row.marker !== expectedMarker || row.superuser || row.createDb || row.createSchema || row.readMigrations) throw new Error('Sleep integration database identity or runtime privilege check failed.');
  databaseVerified = true;
}

async function resetFixtures() {
  if (!databaseVerified || !accountId) return;
  await prisma.sleepEntry.deleteMany({ where: { accountId } });
  await prisma.sleepGoalHistory.deleteMany({ where: { accountId } });
  if (sessionId) await prisma.session.deleteMany({ where: { id: sessionId } });
}

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent'; process.env.TRUSTED_ORIGINS = origin;
  prisma = (await import('../../db/prisma.js')).prisma; await prisma.$connect(); await assertIdentity();
  let owner = await prisma.account.findUnique({ where: { username: 'knowledge-it-owner' }, select: { id: true } });
  if (!owner) owner = await prisma.account.create({ data: { singletonKey: 1, username: 'sleep-it-owner', displayName: 'Synthetic Sleep Test Owner', passwordHash: 'not-a-login-credential' }, select: { id: true } });
  accountId = owner.id;
  const { app } = await import('../../app.js'); server = await new Promise<Server>((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Sleep API failed to bind loopback.'); api = `http://127.0.0.1:${address.port}/api/v1/sleep`;
}, 60_000);

beforeEach(async () => {
  await resetFixtures(); token = randomBytes(32).toString('base64url'); csrf = randomBytes(32).toString('base64url');
  const session = await prisma.session.create({ data: { accountId, tokenHash: sha256(token), csrfTokenHash: sha256(csrf), expiresAt: new Date(Date.now() + 86_400_000), absoluteExpiresAt: new Date(Date.now() + 604_800_000) } }); sessionId = session.id;
});

afterAll(async () => { if (prisma && databaseVerified) await resetFixtures(); if (prisma) await prisma.$disconnect(); if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });

function headers(unsafe = false): Record<string, string> { return { Cookie: `sathsec_zen_session=${token}; sathsec_zen_csrf=${csrf}`, ...(unsafe ? { Origin: origin, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : {}) }; }
function create(body: Record<string, unknown>, unsafe = true) { return fetch(api, { method: 'POST', headers: headers(unsafe), body: JSON.stringify(body) }); }
function interval(start: Date, end: Date, fields: Record<string, unknown> = {}) { return { type: 'MAIN', bedtime: start.toISOString(), wakeTime: end.toISOString(), awakeMinutes: null, ...fields }; }
function recentWindow(offset = 0) { const end = new Date(Date.now() - 3_600_000 - offset * 86_400_000); return { start: new Date(end.getTime() - 7_200_000), end }; }

describe('isolated PostgreSQL Sleep API', () => {
  it('uses the restricted runtime role and enforces authentication, CSRF, Origin and private no-store', async () => {
    expect((await fetch(api)).status).toBe(401);
    const read = await fetch(`${api}/overview`, { headers: headers() }); expect(read.status).toBe(200); expect(read.headers.get('cache-control')).toContain('no-store');
    const sample = recentWindow(); const sampleBody = interval(sample.start, sample.end);
    expect((await create(sampleBody, false)).status).toBe(403);
    expect((await fetch(api, { method: 'POST', headers: { ...headers(true), Origin: 'https://untrusted.invalid' }, body: JSON.stringify(sampleBody) })).status).toBe(403);
    expect(await prisma.sleepEntry.count({ where: { accountId } })).toBe(0);
  });

  it('stores UTC instants, attributes wake date in Colombo, subtracts awake minutes, and distinguishes null from zero', async () => {
    const { start, end } = recentWindow();
    const known = await create(interval(start, end, { awakeMinutes: 0, notes: 'synthetic', quality: 'GREAT' })); expect(known.status).toBe(201);
    const value = (await known.json() as any).entry; const stored = await prisma.sleepEntry.findUniqueOrThrow({ where: { id: value.id } });
    expect(stored.bedtime.toISOString()).toBe(start.toISOString()); expect(stored.wakeTime.toISOString()).toBe(end.toISOString()); expect(stored.awakeMinutes).toBe(0); expect(value.localWakeDate).toBe(localDate(end)); expect(value.durationMinutes).toBe(120); expect(value.estimated).toBe(false);
    const napWindow = recentWindow(2); const nap = await create(interval(napWindow.start, napWindow.end, { type: 'NAP', awakeMinutes: null })); expect(nap.status).toBe(201); expect(await nap.json()).toMatchObject({ entry: { type: 'NAP', estimated: true, durationMinutes: 120 } });
  });

  it('rejects invalid intervals, future completion, awake bounds and overlaps while allowing adjacent sessions', async () => {
    const base = recentWindow();
    for (const body of [interval(base.start, base.start), interval(base.end, base.start), interval(new Date(Date.now() + 60_000), new Date(Date.now() + 120_000)), interval(base.start, base.end, { awakeMinutes: 120 }), interval(base.start, base.end, { awakeMinutes: -1 })]) expect((await create(body)).status).toBe(422);
    const first = await create(interval(base.start, base.end)); expect(first.status).toBe(201);
    expect((await create(interval(new Date(base.start.getTime() + 60_000), new Date(base.end.getTime() + 60_000), { type: 'NAP' }))).status).toBe(409);
    expect((await create(interval(base.end, new Date(base.end.getTime() + 3_600_000), { type: 'NAP' }))).status).toBe(201);
  });

  it('serializes competing overlapping creates across PostgreSQL connections', async () => {
    const { start, end } = recentWindow(5); const bodies = [interval(start, end), interval(new Date(start.getTime() + 60_000), new Date(end.getTime() + 60_000), { type: 'NAP' })];
    const results = await Promise.all(bodies.map((body) => create(body)));
    expect(results.map((item) => item.status).sort()).toEqual([201, 409]);
    expect(await prisma.sleepEntry.count({ where: { accountId } })).toBe(1);
  });

  it('serializes a create against an edit that would overlap it', async () => {
    const { start, end } = recentWindow(7); const targetStart = new Date(end.getTime() + 3_600_000); const targetEnd = new Date(targetStart.getTime() + 3_600_000);
    const first = await create(interval(start, end)); const original = (await first.json() as any).entry;
    const second = await create(interval(new Date(end.getTime()), new Date(end.getTime() + 3_600_000), { type: 'NAP' })); expect(second.status).toBe(201);
    const edit = fetch(`${api}/${original.id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: original.updatedAt, bedtime: targetStart.toISOString(), wakeTime: targetEnd.toISOString() }) });
    const competingCreate = create(interval(targetStart, targetEnd, { type: 'NAP' }));
    const results = await Promise.all([edit, competingCreate]); const statuses = results.map((result) => result.status);
    expect(statuses.every((status) => [200, 201, 409].includes(status))).toBe(true);
    expect(statuses.filter((status) => status === 409)).toHaveLength(1);
    expect(statuses.filter((status) => status === 200 || status === 201)).toHaveLength(1);
    const rows = await prisma.sleepEntry.findMany({ where: { accountId }, orderBy: { bedtime: 'asc' } });
    for (let index = 1; index < rows.length; index += 1) expect(rows[index]!.bedtime.getTime()).toBeGreaterThanOrEqual(rows[index - 1]!.wakeTime.getTime());
  });

  it('handles overlapping pre-existing legacy rows explicitly without rewriting them or double counting', async () => {
    const { start, end } = recentWindow(8); const shiftedStart = new Date(start.getTime() + 30 * 60_000); const shiftedEnd = new Date(end.getTime() + 30 * 60_000);
    await prisma.sleepEntry.create({ data: { accountId, type: 'MAIN', bedtime: start, wakeTime: end, awakeMinutes: null, updatedAt: end } });
    await prisma.sleepEntry.create({ data: { accountId, type: 'NAP', bedtime: shiftedStart, wakeTime: shiftedEnd, awakeMinutes: null, updatedAt: shiftedEnd } });
    const date = localDate(end); const response = await fetch(`${api}?date=${date}`, { headers: headers() }); const summary = await response.json() as any;
    expect(response.status).toBe(200); expect(summary).toMatchObject({ hasRecords: true, overlapCount: 1, totalMinutes: 120, mainMinutes: 120, napMinutes: 0 });
    expect(summary.entries).toHaveLength(2); expect(await prisma.sleepEntry.count({ where: { accountId } })).toBe(2);
  });

  it('serializes concurrent effective-dated goal changes into one same-day row', async () => {
    const results = await Promise.all([450, 510].map((goalMinutes) => fetch(`${api}/goals/today`, { method: 'POST', headers: headers(true), body: JSON.stringify({ goalMinutes }) })));
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    expect(await prisma.sleepGoalHistory.count({ where: { accountId } })).toBe(1);
    expect([450, 510]).toContain((await prisma.sleepGoalHistory.findFirstOrThrow({ where: { accountId } })).goalMinutes);
  });

  it('protects edits and deletes with updatedAt and requires delete confirmation', async () => {
    const { start, end } = recentWindow(6); const response = await create(interval(start, end)); const original = (await response.json() as any).entry;
    const patch = (expectedUpdatedAt: string, value: unknown) => fetch(`${api}/${original.id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt, notes: value }) });
    const writes = await Promise.all([patch(original.updatedAt, 'first'), patch(original.updatedAt, 'second')]); expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
    const current = (await prisma.sleepEntry.findUniqueOrThrow({ where: { id: original.id } })).updatedAt.toISOString();
    expect((await fetch(`${api}/${original.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: current, confirm: false }) })).status).toBe(422);
    expect((await fetch(`${api}/${original.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: current, confirm: true }) })).status).toBe(204);
    expect(await prisma.sleepEntry.findUnique({ where: { id: original.id } })).toBeNull();
  });

  it('applies effective-dated goals without creating rows on reads and keeps unrecorded days distinct', async () => {
    const today = localDate(new Date()); const initial = await fetch(`${api}?date=${today}`, { headers: headers() }); expect(initial.status).toBe(200);
    const before = await prisma.sleepGoalHistory.count({ where: { accountId } });
    const empty = await initial.json() as any; expect(empty.hasRecords).toBe(false); expect(empty.progressPercent).toBeNull(); expect(await prisma.sleepGoalHistory.count({ where: { accountId } })).toBe(before);
    const priorDate = new Date(`${today}T00:00:00.000Z`); priorDate.setUTCDate(priorDate.getUTCDate() - 2);
    await prisma.sleepGoalHistory.create({ data: { accountId, effectiveDate: priorDate, goalMinutes: 450 } });
    const history = await fetch(`${api}?date=${today}`, { headers: headers() }); expect(await history.json()).toMatchObject({ goal: { minutes: 450, source: 'history' }, hasRecords: false });
  });
});
