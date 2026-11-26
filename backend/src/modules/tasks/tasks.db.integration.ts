/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
async function makeTask(input: Record<string, unknown> = { title: 'Synthetic task' }) {
  const response = await postTask(input);
  if (response.status !== 201) throw new Error(`Synthetic task creation failed with ${response.status}.`);
  return (await response.json() as { task: any }).task;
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

  it('creates, reads, edits, completes, misses, reopens, and deletes tasks with consistent timestamps', async () => {
    const created = await makeTask({ title: 'First task', description: 'Synthetic private text', priority: 'LOW' });
    const detail = await fetch(`${baseUrl}/tasks/${created.id}`, { headers: headers() });
    expect((await detail.json() as any).task.title).toBe('First task');
    const edited = await patchTask(created.id, created.updatedAt, { title: 'Edited task', description: 'Updated synthetic text', priority: 'HIGH' });
    const { task: updated } = await edited.json() as any;
    expect(edited.status).toBe(200);
    expect(updated.title).toBe('Edited task');

    const complete = await patchTask(created.id, updated.updatedAt, { status: 'COMPLETED' });
    const { task: completed } = await complete.json() as any;
    expect(completed.completedAt).toBeTruthy();
    const reopen = await patchTask(created.id, completed.updatedAt, { status: 'PENDING' });
    const { task: reopened } = await reopen.json() as any;
    expect(reopened.completedAt).toBeNull();
    const miss = await patchTask(created.id, reopened.updatedAt, { status: 'MISSED' });
    const { task: missed } = await miss.json() as any;
    expect(missed.status).toBe('MISSED');
    const reopenMissed = await patchTask(created.id, missed.updatedAt, { status: 'PENDING' });
    const { task: reopenedMissed } = await reopenMissed.json() as any;
    expect(reopenedMissed.completedAt).toBeNull();
    const remove = await fetch(`${baseUrl}/tasks/${created.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: reopenedMissed.updatedAt }) });
    expect(remove.status).toBe(204);
    expect((await fetch(`${baseUrl}/tasks/${created.id}`, { headers: headers() })).status).toBe(404);
    expect((await patchTask(created.id, reopenedMissed.updatedAt, { title: 'Deleted' })).status).toBe(404);
  });

  it('reopens an existing cancelled record but does not add a cancellation action', async () => {
    const cancelled = await prisma.task.create({ data: { accountId, title: 'Legacy cancelled', status: 'CANCELLED' } });
    const listed = await fetch(`${baseUrl}/tasks?status=CANCELLED`, { headers: headers() });
    expect((await listed.json() as any).items.map((task: any) => task.id)).toContain(cancelled.id);
    const reopened = await patchTask(cancelled.id, cancelled.updatedAt.toISOString(), { status: 'PENDING' });
    expect((await reopened.json() as any).task.status).toBe('PENDING');
  });

  it('persists date-only deadlines as UTC instants and preserves Asia/Colombo and changed account timezone dates', async () => {
    const colombo = await makeTask({ title: 'Colombo deadline', deadlineDate: '2026-11-27' });
    expect(colombo.deadlineDate).toBe('2026-11-27');
    const stored = await prisma.$queryRaw<Array<{ epoch: string }>>`SELECT (EXTRACT(EPOCH FROM deadline) * 1000)::text AS epoch FROM tasks WHERE id = ${colombo.id}::uuid`;
    expect(Number(stored[0]?.epoch)).toBe(new Date('2026-11-27T18:29:59.999Z').getTime());

    await prisma.appSettings.update({ where: { accountId }, data: { timezone: 'Pacific/Auckland' } });
    const auckland = await makeTask({ title: 'Auckland deadline', deadlineDate: '2026-11-27' });
    expect(auckland.deadlineDate).toBe('2026-11-27');
    const aucklandStored = await prisma.$queryRaw<Array<{ epoch: string }>>`SELECT (EXTRACT(EPOCH FROM deadline) * 1000)::text AS epoch FROM tasks WHERE id = ${auckland.id}::uuid`;
    expect(Number(aucklandStored[0]?.epoch)).toBe(new Date('2026-11-27T10:59:59.999Z').getTime());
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
      fetch(`${baseUrl}/tasks/${task.id}`, { method: 'DELETE', headers: headers(true), body: JSON.stringify({ expectedUpdatedAt: task.updatedAt }) }),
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
