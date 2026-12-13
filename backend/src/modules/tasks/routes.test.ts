/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';

const state = vi.hoisted(() => ({
  account: { id: 'd84b3c48-6b2d-4fbe-9cae-1be9634f4f6d', username: 'owner', singletonKey: 1 },
  tokenHash: '', csrfHash: '',
  tasks: new Map<string, any>(),
  outcomes: new Map<string, any[]>(),
  categories: new Map<string, any>(),
  prisma: null as any,
  nowTick: 0,
}));

function categoryRecord(categoryId: string | null) {
  if (!categoryId) return null;
  const { id, name, color, active } = state.categories.get(categoryId) ?? {};
  return id ? { id, name, color, active } : null;
}

function enrich(task: any) { return task ? { ...task, category: categoryRecord(task.categoryId) } : null; }

function matches(task: any, where: any): boolean {
  if (where.accountId && task.accountId !== where.accountId) return false;
  if (where.id && task.id !== where.id) return false;
  if (where.status && (typeof where.status === 'string' ? task.status !== where.status : where.status.in && !where.status.in.includes(task.status))) return false;
  if (where.priority && task.priority !== where.priority) return false;
  if (where.categoryId && task.categoryId !== where.categoryId) return false;
  if (where.recoveryOfTaskId && task.recoveryOfTaskId !== where.recoveryOfTaskId) return false;
  if (where.archivedAt === null && task.archivedAt) return false;
  if (where.archivedAt?.not === null && !task.archivedAt) return false;
  if (where.AND && !where.AND.every((filter: any) => matches(task, filter))) return false;
  if (where.deadline) {
    if (!task.deadline) return false;
    const value = task.deadline.getTime();
    if (where.deadline.gt && value <= where.deadline.gt.getTime()) return false;
    if (where.deadline.gte && value < where.deadline.gte.getTime()) return false;
    if (where.deadline.lt && value >= where.deadline.lt.getTime()) return false;
    if (where.deadline.lte && value > where.deadline.lte.getTime()) return false;
  }
  if (where.OR && !where.OR.some((filter: any) => {
    if (filter.title?.contains || filter.description?.contains) {
      const field = filter.title ?? filter.description;
      return String(task[filter.title ? 'title' : 'description'] ?? '').toLocaleLowerCase().includes(field.contains.toLocaleLowerCase());
    }
    if (filter.scheduledDate) return task.scheduledDate?.getTime() === filter.scheduledDate.getTime();
    if (filter.scheduledDate === null && filter.deadline) return !!task.deadline && task.deadline >= filter.deadline.gte && task.deadline <= filter.deadline.lte;
    return false;
  })) return false;
  return true;
}

vi.mock('../../db/prisma.js', () => {
  const prisma: any = {
    appSettings: { findUnique: vi.fn(async () => ({ timezone: 'Asia/Colombo' })) },
    account: {},
    session: {
      findUnique: vi.fn(async ({ where }: any) => where.tokenHash === state.tokenHash ? {
        id: 'session-id', accountId: state.account.id, tokenHash: state.tokenHash, csrfTokenHash: state.csrfHash,
        createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
        absoluteExpiresAt: new Date(Date.now() + 604_800_000), revokedAt: null, account: state.account,
      } : null),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    task: {
      create: vi.fn(async ({ data }: any) => {
        const now = new Date(); const task = { id: crypto.randomUUID(), ...data, createdAt: now, updatedAt: now, completedAt: null };
        state.tasks.set(task.id, task); state.outcomes.set(task.id, []); return enrich(task);
      }),
      findFirst: vi.fn(async ({ where }: any) => enrich([...state.tasks.values()].find((task) => matches(task, where)))),
      findFirstOrThrow: vi.fn(async ({ where }: any) => enrich([...state.tasks.values()].find((task) => matches(task, where)))),
      findMany: vi.fn(async ({ where, skip = 0, take = 20, orderBy }: any) => {
        const rows = [...state.tasks.values()].filter((task) => matches(task, where));
        const order = Array.isArray(orderBy) ? orderBy[0] : orderBy;
        const [field, direction] = Object.entries(order ?? {})[0] ?? ['createdAt', 'desc'];
        const dir = typeof direction === 'string' ? direction : (direction as any).sort;
        rows.sort((a, b) => (a[field] instanceof Date ? a[field].getTime() - b[field].getTime() : String(a[field]).localeCompare(String(b[field]))) * (dir === 'desc' ? -1 : 1));
        return rows.slice(skip, skip + take).map(enrich);
      }),
      count: vi.fn(async ({ where }: any) => [...state.tasks.values()].filter((task) => matches(task, where)).length),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const task = state.tasks.get(where.id);
        if (!task || !matches(task, where) || (where.updatedAt && task.updatedAt.getTime() !== where.updatedAt.getTime())) return { count: 0 };
        Object.assign(task, data, { updatedAt: new Date(Date.now() + (++state.nowTick)) }); return { count: 1 };
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        const task = state.tasks.get(where.id);
        if (!task || !matches(task, where) || task.updatedAt.getTime() !== where.updatedAt.getTime()) return { count: 0 };
        state.tasks.delete(task.id); return { count: 1 };
      }),
    },
    category: {
      findFirst: vi.fn(async ({ where }: any) => {
        const category = state.categories.get(where.id);
        return category && category.accountId === where.accountId && (where.active === undefined || category.active === where.active) ? category : null;
      }),
      findMany: vi.fn(async ({ where }: any) => [...state.categories.values()].filter((item) => item.accountId === where.accountId && (where.active === undefined || item.active))),
      create: vi.fn(async ({ data }: any) => { const row = { id: crypto.randomUUID(), active: true, sortOrder: 0, createdAt: new Date(), ...data }; state.categories.set(row.id, row); return row; }),
      updateMany: vi.fn(async ({ where, data }: any) => { const row = state.categories.get(where.id); if (!row || row.accountId !== where.accountId) return { count: 0 }; Object.assign(row, data); return { count: 1 }; }),
      findFirstOrThrow: vi.fn(async ({ where }: any) => state.categories.get(where.id)),
    },
    taskOutcomeHistory: {
      create: vi.fn(async ({ data }: any) => { const row = { id: crypto.randomUUID(), createdAt: new Date(), ...data }; const rows = state.outcomes.get(data.taskId) ?? []; rows.push(row); state.outcomes.set(data.taskId, rows); return row; }),
      findFirst: vi.fn(async ({ where, orderBy }: any) => { const rows = [...(state.outcomes.get(where.taskId) ?? [])]; const filtered = where.correctedBy === null ? rows.filter((row) => !rows.some((other) => other.correctsOutcomeId === row.id)) : rows; return orderBy?.createdAt === 'desc' ? filtered.at(-1) ?? null : filtered[0] ?? null; }),
      findMany: vi.fn(async ({ where }: any) => state.outcomes.get(where.taskId) ?? []),
      count: vi.fn(async ({ where }: any) => (state.outcomes.get(where.taskId) ?? []).length),
    },
    $transaction: vi.fn(async (operation: any) => typeof operation === 'function' ? operation(prisma) : Promise.all(operation)),
    $queryRaw: vi.fn(async (query: any) => query?.sql?.includes('FOR SHARE') ? [{ id: 'category-lock' }] : []),
  };
  state.prisma = prisma;
  return { prisma };
});

let server: Server;
let baseUrl = '';
const sessionToken = 'S'.repeat(43);
const csrfToken = 'C'.repeat(43);
let cookie = '';

beforeAll(async () => {
  process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:55432/test';
  process.env.DIRECT_URL ??= 'postgresql://test:test@127.0.0.1:55432/test';
  process.env.NODE_ENV = 'test';
  const { sha256 } = await import('../auth/security.js');
  state.tokenHash = sha256(sessionToken);
  state.csrfHash = sha256(csrfToken);
  const { app } = await import('../../app.js');
  server = await new Promise<Server>((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind.');
  baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Keep the API route fixtures on a known Colombo calendar date regardless
  // of when the test suite runs. Nov 27 begins at 18:30 UTC in Asia/Colombo.
  vi.setSystemTime(new Date('2026-11-26T18:30:00.000Z'));
  state.tasks.clear(); state.outcomes.clear(); state.categories.clear(); state.nowTick = 0;
  vi.clearAllMocks();
  cookie = `sathsec_zen_session=${sessionToken}; sathsec_zen_csrf=${csrfToken}`;
});

afterEach(() => { vi.useRealTimers(); });

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function unsafeHeaders() { return { Origin: 'http://localhost:5174', Cookie: cookie, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' }; }

describe('authenticated task API', () => {
  it('requires an authenticated owner and CSRF on unsafe task requests', async () => {
    const unauthorized = await fetch(`${baseUrl}/tasks`);
    expect(unauthorized.status).toBe(401);
    const rejected = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: { Origin: 'http://localhost:5174', Cookie: `sathsec_zen_session=${sessionToken}` }, body: JSON.stringify({ title: 'No write' }) });
    expect(rejected.status).toBe(403);
    expect(state.tasks.size).toBe(0);
  });

  it('creates, records task outcomes and corrects them without erasing history', async () => {
    const create = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Read a chapter', priority: 'HIGH', deadlineDate: '2026-11-27' }) });
    expect(create.status).toBe(201);
    const { task: created } = await create.json() as any;
    expect(created.status).toBe('PENDING');
    expect(created.deadlineDate).toBe('2026-11-27');
    expect(created.overdue).toBe(false);

    const complete = await fetch(`${baseUrl}/tasks/${created.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: created.updatedAt, status: 'COMPLETED' }) });
    const { task: completed } = await complete.json() as any;
    expect(complete.status).toBe(200);
    expect(completed.completedAt).toBeTruthy();

    const forbiddenReopen = await fetch(`${baseUrl}/tasks/${created.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: completed.updatedAt, status: 'PENDING' }) });
    expect(forbiddenReopen.status).toBe(422);
    const outcomes = await fetch(`${baseUrl}/tasks/${created.id}/outcomes`, { headers: { Cookie: cookie } }).then((response) => response.json() as Promise<any>);
    expect(outcomes.outcomes).toHaveLength(1);
    const correction = await fetch(`${baseUrl}/tasks/${created.id}/outcomes/correct`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: completed.updatedAt, expectedOutcomeId: outcomes.outcomes[0].id, status: 'PENDING', confirm: true }) });
    expect(correction.status).toBe(200);
    const reopened = (await correction.json() as any).task;
    expect(reopened.status).toBe('PENDING');
    expect(state.outcomes.get(created.id)).toHaveLength(2);

    const missed = await fetch(`${baseUrl}/tasks/${created.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: reopened.updatedAt, status: 'MISSED' }) });
    expect((await missed.json() as any).task.status).toBe('MISSED');
  });

  it('rejects unknown fields, invalid identifiers, forbidden transitions and stale updates', async () => {
    const badBody = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Private', accountId: 'attacker' }) });
    expect(badBody.status).toBe(422);
    const invalidId = await fetch(`${baseUrl}/tasks/not-a-uuid`, { headers: { Cookie: cookie } });
    expect(invalidId.status).toBe(422);

    const createdResponse = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'State rules' }) });
    const { task } = await createdResponse.json() as any;
    const completedResponse = await fetch(`${baseUrl}/tasks/${task.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, status: 'COMPLETED' }) });
    const { task: completed } = await completedResponse.json() as any;
    const forbidden = await fetch(`${baseUrl}/tasks/${task.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: completed.updatedAt, status: 'MISSED' }) });
    expect(forbidden.status).toBe(422);
    const stale = await fetch(`${baseUrl}/tasks/${task.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, title: 'stale' }) });
    expect(stale.status).toBe(409);
  });

  it('creates explicit linked recovery attempts while preserving the original missed task', async () => {
    const createdResponse = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Submit form' }) });
    const { task: created } = await createdResponse.json() as any;
    const missedResponse = await fetch(`${baseUrl}/tasks/${created.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: created.updatedAt, status: 'MISSED', outcomeNotes: 'Could not finish today' }) });
    const { task: missed } = await missedResponse.json() as any;
    const recoveryResponse = await fetch(`${baseUrl}/tasks/${missed.id}/recover`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: missed.updatedAt, confirm: true, scheduledDate: '2026-11-30', deadlineDate: '2026-11-30' }) });
    expect(recoveryResponse.status).toBe(201);
    const { task: recovery } = await recoveryResponse.json() as any;
    expect(recovery.status).toBe('PENDING');
    expect(state.tasks.get(recovery.id).recoveryOfTaskId).toBe(missed.id);
    expect(state.tasks.get(missed.id).status).toBe('MISSED');
    const second = await fetch(`${baseUrl}/tasks/${missed.id}/recover`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: missed.updatedAt, confirm: true }) });
    expect(second.status).toBe(409);
    const refreshedOriginal = (await fetch(`${baseUrl}/tasks/${missed.id}`, { headers: { Cookie: cookie } }).then((response) => response.json() as Promise<any>)).task;
    const deliberateSecond = await fetch(`${baseUrl}/tasks/${missed.id}/recover`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: refreshedOriginal.updatedAt, confirm: true }) });
    expect(deliberateSecond.status).toBe(201);
    expect(state.tasks.get(missed.id).status).toBe('MISSED');
  });

  it('archives and restores terminal tasks without changing their outcome and blocks history deletion', async () => {
    const create = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Archived record' }) });
    const { task } = await create.json() as any;
    const mark = await fetch(`${baseUrl}/tasks/${task.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, status: 'COMPLETED' }) });
    const completed = (await mark.json() as any).task;
    const archivedResponse = await fetch(`${baseUrl}/tasks/${task.id}/archive`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: completed.updatedAt }) });
    expect(archivedResponse.status).toBe(200);
    const archived = (await archivedResponse.json() as any).task;
    expect(archived.status).toBe('COMPLETED');
    expect(archived.archivedAt).toBeTruthy();
    const restoreResponse = await fetch(`${baseUrl}/tasks/${task.id}/restore`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: archived.updatedAt }) });
    expect(restoreResponse.status).toBe(200);
    const restored = (await restoreResponse.json() as any).task;
    expect(restored.status).toBe('COMPLETED');
    expect(restored.archivedAt).toBeNull();
    const deletion = await fetch(`${baseUrl}/tasks/${task.id}`, { method: 'DELETE', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: restored.updatedAt, confirm: true }) });
    expect(deletion.status).toBe(409);
    expect(state.tasks.has(task.id)).toBe(true);
  });

  it('lists with bounded pagination and summary counts without treating no-deadline tasks as overdue', async () => {
    const withoutDeadline = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'No deadline' }) });
    expect(withoutDeadline.status).toBe(201);
    const page = await fetch(`${baseUrl}/tasks?page=1&pageSize=1&sortBy=createdAt&sortOrder=desc`, { headers: { Cookie: cookie } });
    expect(page.status).toBe(200);
    const listing = await page.json() as any;
    expect(listing.items).toHaveLength(1);
    expect(listing.pageSize).toBe(1);
    const summaryResponse = await fetch(`${baseUrl}/tasks/summary`, { headers: { Cookie: cookie } });
    const { summary } = await summaryResponse.json() as any;
    expect(summary).toMatchObject({ total: 1, pending: 1, overdue: 0, dueToday: 0, upcoming: 0 });
  });

  it('uses the Asia/Colombo local date for today and upcoming filters at midnight', async () => {
    expect(new Date().toISOString()).toBe('2026-11-26T18:30:00.000Z');
    const todayResponse = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Today', deadlineDate: '2026-11-27' }) });
    const upcomingResponse = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Tomorrow', deadlineDate: '2026-11-28' }) });
    expect(todayResponse.status).toBe(201);
    expect(upcomingResponse.status).toBe(201);

    const today = await fetch(`${baseUrl}/tasks?view=today`, { headers: { Cookie: cookie } }).then((response) => response.json() as Promise<any>);
    const upcoming = await fetch(`${baseUrl}/tasks?view=upcoming`, { headers: { Cookie: cookie } }).then((response) => response.json() as Promise<any>);
    const summary = await fetch(`${baseUrl}/tasks/summary`, { headers: { Cookie: cookie } }).then((response) => response.json() as Promise<any>);
    expect(today.items.map((task: any) => task.title)).toEqual(['Today']);
    expect(upcoming.items.map((task: any) => task.title)).toEqual(['Tomorrow']);
    expect(summary.summary).toMatchObject({ dueToday: 1, upcoming: 1, overdue: 0 });
  });

  it('browses tasks by an explicit Sri Lankan calendar date', async () => {
    await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'First day', scheduledDate: '2026-11-27' }) });
    await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Second day', scheduledDate: '2026-11-28' }) });
    const result = await fetch(`${baseUrl}/tasks?date=2026-11-27`, { headers: { Cookie: cookie } }).then((response) => response.json() as Promise<any>);
    expect(result.items.map((row: any) => row.title)).toEqual(['First day']);
  });

  it('changes overdue status exactly after the inclusive local-day deadline boundary', async () => {
    vi.setSystemTime(new Date('2026-11-27T18:29:59.999Z'));
    const response = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Local day end', deadlineDate: '2026-11-27' }) });
    const { task } = await response.json() as any;
    expect(task.overdue).toBe(false);

    vi.setSystemTime(new Date('2026-11-27T18:30:00.000Z'));
    const overdue = await fetch(`${baseUrl}/tasks?view=overdue`, { headers: { Cookie: cookie } }).then((value) => value.json() as Promise<any>);
    expect(overdue.items.map((item: any) => item.title)).toEqual(['Local day end']);
  });

  it('searches by description and derives overdue only for pending dated tasks', async () => {
    await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Old deadline', description: 'Find this phrase', deadlineDate: '2000-01-01', priority: 'HIGH' }) });
    await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'No deadline', description: 'Nothing due here' }) });
    const overdue = await fetch(`${baseUrl}/tasks?view=overdue&q=find%20this&sortBy=priority`, { headers: { Cookie: cookie } });
    const listing = await overdue.json() as any;
    expect(overdue.status).toBe(200);
    expect(listing.total).toBe(1);
    expect(listing.items[0].title).toBe('Old deadline');
    expect(listing.items[0].overdue).toBe(true);
    const summaryResponse = await fetch(`${baseUrl}/tasks/summary`, { headers: { Cookie: cookie } });
    expect((await summaryResponse.json() as any).summary).toMatchObject({ total: 2, pending: 2, overdue: 1 });
  });

  it('supports category creation and deactivation without deleting linked tasks', async () => {
    const createdCategory = await fetch(`${baseUrl}/categories`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ name: 'Learning', color: '#34D399' }) });
    expect(createdCategory.status).toBe(201);
    const { category } = await createdCategory.json() as any;
    const createTaskResponse = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Study', categoryId: category.id }) });
    expect(createTaskResponse.status).toBe(201);
    const { task } = await createTaskResponse.json() as any;
    expect(task.category.name).toBe('Learning');

    const deactivate = await fetch(`${baseUrl}/categories/${category.id}`, { method: 'DELETE', headers: { Origin: 'http://localhost:5174', Cookie: cookie, 'X-CSRF-Token': csrfToken } });
    expect(deactivate.status).toBe(204);
    const fetched = await fetch(`${baseUrl}/tasks/${task.id}`, { headers: { Cookie: cookie } });
    expect((await fetched.json() as any).task.category.active).toBe(false);
    const assignment = await fetch(`${baseUrl}/tasks`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify({ title: 'Invalid category', categoryId: category.id }) });
    expect(assignment.status).toBe(422);
  });
});
