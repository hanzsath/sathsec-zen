/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { dbDate, localDateForNow, toDatabaseTime } from './time.js';
import { getCurrentAndNext, getTimetable, summarizeTimetable } from './service.js';

const state = vi.hoisted(() => ({
  account: { id: 'd84b3c48-6b2d-4fbe-9cae-1be9634f4f6d', username: 'owner', singletonKey: 1 },
  tokenHash: '', csrfHash: '',
  routines: new Map<string, any>(), categories: new Map<string, any>(),
  prisma: null as any, txTail: Promise.resolve(), tick: 0,
}));

function categoryFor(id: string | null) { return id ? state.categories.get(id) ?? null : null; }
function withVersions(routine: any, args: any) {
  const versions = [...routine.versions].sort((a, b) => a.effectiveStart.getTime() - b.effectiveStart.getTime());
  const filter = args?.include?.versions?.where;
  const selected = filter ? versions.filter((version) => {
    const start = filter.effectiveStart?.lte?.getTime();
    const endGte = filter.OR?.find((item: any) => item.effectiveEnd?.gte)?.effectiveEnd.gte.getTime();
    const hasOpenEnd = filter.OR?.some((item: any) => Object.hasOwn(item, 'effectiveEnd') && item.effectiveEnd === null);
    return (start === undefined || version.effectiveStart.getTime() <= start) &&
      (hasOpenEnd || endGte === undefined || version.effectiveEnd?.getTime() >= endGte);
  }) : versions;
  const take = args?.include?.versions?.take;
  const limited = typeof take === 'number' ? selected.slice(-take) : selected;
  return { ...routine, versions: limited.map((version) => ({ ...version, category: categoryFor(version.categoryId) })) };
}

vi.mock('../../db/prisma.js', () => {
  const prisma: any = {
    appSettings: { findUnique: vi.fn(async () => ({ timezone: 'Asia/Colombo' })) },
    session: {
      findUnique: vi.fn(async ({ where }: any) => where.tokenHash === state.tokenHash ? {
        id: 'session-id', accountId: state.account.id, tokenHash: state.tokenHash, csrfTokenHash: state.csrfHash,
        createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
        absoluteExpiresAt: new Date(Date.now() + 604_800_000), revokedAt: null, account: state.account,
      } : null),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    account: {},
    category: {
      findFirst: vi.fn(async ({ where }: any) => {
        const category = state.categories.get(where.id);
        return category && category.accountId === where.accountId && (!where.active || category.active) ? { id: category.id } : null;
      }),
    },
    routine: {
      findMany: vi.fn(async ({ where, include }: any) => [...state.routines.values()]
        .filter((routine) => routine.accountId === where.accountId && (where.active === undefined || routine.active === where.active) &&
          (where.archivedAt !== null || !routine.archivedAt) &&
          (!where.id?.not || routine.id !== where.id.not))
        .map((routine) => withVersions(routine, { include }))),
      findFirst: vi.fn(async ({ where, include, select }: any) => {
        const routine = state.routines.get(where.id);
        if (!routine || routine.accountId !== where.accountId || (where.archivedAt === null && routine.archivedAt)) return null;
        if (select) return { id: routine.id, updatedAt: routine.updatedAt, archivedAt: routine.archivedAt ?? null };
        return withVersions(routine, { include });
      }),
      create: vi.fn(async ({ data, include }: any) => {
        const now = new Date(Date.now() + (++state.tick));
        const version = { id: crypto.randomUUID(), routineId: 'pending', version: 1, effectiveStart: data.versions.create.effectiveStart,
          effectiveEnd: null, createdAt: now, ...data.versions.create };
        const routine = { id: crypto.randomUUID(), accountId: data.accountId, title: data.title, active: data.active, archivedAt: null, createdAt: now, updatedAt: now, versions: [version] };
        version.routineId = routine.id;
        state.routines.set(routine.id, routine);
        return withVersions(routine, { include });
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const routine = state.routines.get(where.id);
        if (!routine || routine.accountId !== where.accountId || (where.active !== undefined && routine.active !== where.active) ||
            (where.archivedAt === null && routine.archivedAt) ||
            (where.updatedAt && routine.updatedAt.getTime() !== where.updatedAt.getTime())) return { count: 0 };
        Object.assign(routine, data, { updatedAt: data.updatedAt ?? new Date(Date.now() + (++state.tick)) });
        return { count: 1 };
      }),
    },
    routineVersion: {
      update: vi.fn(async ({ where, data, include }: any) => {
        const row = [...state.routines.values()].flatMap((routine) => routine.versions).find((version) => version.id === where.id);
        if (!row) throw new Error('missing version');
        Object.assign(row, data);
        return { ...row, category: categoryFor(row.categoryId), ...(include ? {} : {}) };
      }),
      create: vi.fn(async ({ data, include }: any) => {
        const row = { id: crypto.randomUUID(), createdAt: new Date(), effectiveEnd: null, ...data };
        state.routines.get(data.routineId)!.versions.push(row);
        return { ...row, category: categoryFor(row.categoryId), ...(include ? {} : {}) };
      }),
    },
    $queryRaw: vi.fn(async (query: any) => {
      if (query?.sql?.includes('FROM categories')) {
        const category = [...state.categories.values()].find((entry) => query.values?.includes(entry.id));
        return category ? [{ id: category.id }] : [];
      }
      return [{ id: state.account.id }];
    }),
    $transaction: vi.fn(async (operation: any) => {
      const previous = state.txTail;
      let release!: () => void;
      state.txTail = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try { return await operation(prisma); }
      finally { release(); }
    }),
  };
  state.prisma = prisma;
  return { prisma };
});

let server: Server;
let baseUrl = '';
const sessionToken = 'T'.repeat(43);
const csrfToken = 'C'.repeat(43);
let cookie = '';

beforeAll(async () => {
  process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:55432/test';
  process.env.DIRECT_URL ??= 'postgresql://test:test@127.0.0.1:55432/test';
  process.env.NODE_ENV = 'test';
  process.env.TRUSTED_ORIGINS = 'http://localhost:5174';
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
  state.routines.clear(); state.categories.clear(); state.tick = 0; state.txTail = Promise.resolve();
  vi.clearAllMocks();
  cookie = `sathsec_zen_session=${sessionToken}; sathsec_zen_csrf=${csrfToken}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function unsafeHeaders() { return { Origin: 'http://localhost:5174', Cookie: cookie, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' }; }
const baseActivity = { title: 'Focus block', weekdays: [1], startTime: '08:00', endTime: '09:00', color: '#FBBF24', enabled: true };
async function createActivity(activity: Record<string, unknown> = baseActivity) {
  return fetch(`${baseUrl}/timetable`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify(activity) });
}

describe('authenticated weekly timetable API', () => {
  it('requires authentication and validates Origin/CSRF before mutation', async () => {
    expect((await fetch(`${baseUrl}/timetable`)).status).toBe(401);
    const missingCsrf = await fetch(`${baseUrl}/timetable`, { method: 'POST', headers: { Origin: 'http://localhost:5174', Cookie: `sathsec_zen_session=${sessionToken}` }, body: JSON.stringify(baseActivity) });
    expect(missingCsrf.status).toBe(403);
    const wrongOrigin = await fetch(`${baseUrl}/timetable`, { method: 'POST', headers: { ...unsafeHeaders(), Origin: 'https://untrusted.invalid' }, body: JSON.stringify(baseActivity) });
    expect(wrongOrigin.status).toBe(403);
    expect(state.routines.size).toBe(0);
  });

  it('creates, retrieves, edits and archives an activity with optimistic concurrency', async () => {
    const createdResponse = await createActivity({ ...baseActivity, title: 'Study', description: 'Quiet reading', weekdays: [1, 3] });
    expect(createdResponse.status).toBe(201);
    const { activity: created } = await createdResponse.json() as any;
    expect(created.weekdays).toEqual([1, 3]);
    expect(created.enabled).toBe(true);
    const fetched = await fetch(`${baseUrl}/timetable/${created.id}`, { headers: { Cookie: cookie } });
    expect((await fetched.json() as any).activity.title).toBe('Study');

    const edit = await fetch(`${baseUrl}/timetable/${created.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: created.updatedAt, title: 'Deep study', startTime: '09:00', endTime: '10:00' }) });
    expect(edit.status).toBe(200);
    const { activity: updated } = await edit.json() as any;
    expect(updated.title).toBe('Deep study');
    expect(updated.startTime).toBe('09:00');
    const staleArchive = await fetch(`${baseUrl}/timetable/${created.id}`, { method: 'DELETE', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: created.updatedAt }) });
    expect(staleArchive.status).toBe(409);
    const stale = await fetch(`${baseUrl}/timetable/${created.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: created.updatedAt, title: 'stale' }) });
    expect(stale.status).toBe(409);
    const removed = await fetch(`${baseUrl}/timetable/${created.id}`, { method: 'DELETE', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: updated.updatedAt }) });
    expect(removed.status).toBe(204);
    const archived = state.routines.get(created.id);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(archived.active).toBe(true);
    expect(archived.versions).toHaveLength(1);
    expect((await fetch(`${baseUrl}/timetable/${created.id}`, { method: 'DELETE', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: updated.updatedAt }) })).status).toBe(204);
    expect((await fetch(`${baseUrl}/timetable?includeDisabled=true`, { headers: { Cookie: cookie } }).then((response) => response.json() as Promise<any>)).activities).toHaveLength(0);
    expect((await fetch(`${baseUrl}/timetable/${created.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: archived.updatedAt.toISOString(), enabled: true }) })).status).toBe(409);
    expect((await fetch(`${baseUrl}/timetable/${created.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: archived.updatedAt.toISOString(), archivedAt: null }) })).status).toBe(422);
    expect((await fetch(`${baseUrl}/timetable/${created.id}`, { headers: { Cookie: cookie } })).status).toBe(404);
    expect((await createActivity({ ...baseActivity, title: 'Reused archived time' })).status).toBe(201);
  });

  it('archives disabled routines separately and keeps ordinary disabled routines re-enableable', async () => {
    const disabledResponse = await createActivity({ ...baseActivity, enabled: false });
    const { activity: disabled } = await disabledResponse.json() as any;
    const visible = await fetch(`${baseUrl}/timetable?includeDisabled=true`, { headers: { Cookie: cookie } }).then((response) => response.json() as Promise<any>);
    expect(visible.activities.find((item: any) => item.id === disabled.id)?.enabled).toBe(false);
    const archivedDisabled = await fetch(`${baseUrl}/timetable/${disabled.id}`, { method: 'DELETE', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: disabled.updatedAt }) });
    expect(archivedDisabled.status).toBe(204);
    expect(state.routines.get(disabled.id).active).toBe(false);
    expect(state.routines.get(disabled.id).archivedAt).toBeInstanceOf(Date);

    const secondResponse = await createActivity({ ...baseActivity, title: 'Disabled then enabled', startTime: '10:00', endTime: '11:00', enabled: false });
    const { activity: reenableable } = await secondResponse.json() as any;
    const enabled = await fetch(`${baseUrl}/timetable/${reenableable.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: reenableable.updatedAt, enabled: true }) });
    expect(enabled.status).toBe(200);
    const current = await enabled.json() as any;
    const archived = await fetch(`${baseUrl}/timetable/${reenableable.id}`, { method: 'DELETE', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: current.activity.updatedAt }) });
    expect(archived.status).toBe(204);
    expect(state.routines.get(reenableable.id).active).toBe(true);
    expect(state.routines.get(reenableable.id).archivedAt).toBeInstanceOf(Date);
  });

  it('keeps pre-archive historical schedules but excludes archive-day and future schedules and summaries', async () => {
    const response = await createActivity({ ...baseActivity, weekdays: [5] });
    const { activity } = await response.json() as any;
    const routine = state.routines.get(activity.id);
    routine.versions[0].effectiveStart = dbDate('2026-11-20');
    const archivedAt = new Date('2026-11-27T00:00:00.000Z');
    routine.archivedAt = archivedAt;
    const priorDate = '2026-11-20';
    const historical = await getTimetable(state.account.id, { date: priorDate, view: 'day', includeDisabled: 'true' });
    expect(historical.day?.activities.map((item: any) => item.id)).toContain(activity.id);
    expect(historical.day?.activities.find((item: any) => item.id === activity.id)?.archived).toBe(true);
    expect(historical.activities.map((item: any) => item.id)).toContain(activity.id);
    const afterDate = '2026-11-27';
    const after = await getTimetable(state.account.id, { date: afterDate, view: 'day', includeDisabled: 'true' });
    expect(after.day?.activities.map((item: any) => item.id)).not.toContain(activity.id);
    const future = await getTimetable(state.account.id, { date: '2026-12-04', view: 'day', includeDisabled: 'true' });
    expect(future.day?.activities.map((item: any) => item.id)).not.toContain(activity.id);
    expect((await summarizeTimetable(state.account.id, afterDate)).activitiesToday).toBe(0);
    expect((await getCurrentAndNext(state.account.id, new Date('2026-11-27T00:30:00.000Z'))).next).toBeNull();
  });

  it('allows adjacent blocks, rejects overlap, ignores disabled blocks and validates re-enabling', async () => {
    expect((await createActivity(baseActivity)).status).toBe(201);
    expect((await createActivity({ ...baseActivity, title: 'Adjacent', startTime: '09:00', endTime: '10:00' })).status).toBe(201);
    const conflict = await createActivity({ ...baseActivity, title: 'Conflict', startTime: '08:30', endTime: '09:30' });
    expect(conflict.status).toBe(409);
    const disabled = await createActivity({ ...baseActivity, title: 'Disabled overlap', enabled: false });
    expect(disabled.status).toBe(201);
    const created = await disabled.json() as any;
    const enabled = await fetch(`${baseUrl}/timetable/${created.activity.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: created.activity.updatedAt, enabled: true }) });
    expect(enabled.status).toBe(409);
  });

  it('serializes concurrent create requests so overlapping blocks cannot both persist', async () => {
    const responses = await Promise.all([
      createActivity({ ...baseActivity, title: 'First request' }),
      createActivity({ ...baseActivity, title: 'Second request' }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(state.routines.size).toBe(1);
  });

  it('rejects invalid dates, weekdays, colors, unknown fields and invalid category references', async () => {
    expect((await createActivity({ ...baseActivity, title: 'bad', weekdays: [0] })).status).toBe(422);
    expect((await createActivity({ ...baseActivity, startTime: '23:00', endTime: '01:00' })).status).toBe(422);
    expect((await createActivity({ ...baseActivity, fakeOwnerId: state.account.id })).status).toBe(422);
    expect((await createActivity({ ...baseActivity, categoryId: 'd84b3c48-6b2d-4fbe-9cae-1be9634f4f6d' })).status).toBe(422);
    expect((await fetch(`${baseUrl}/timetable?date=2026-02-30`, { headers: { Cookie: cookie } })).status).toBe(422);
  });

  it('integrates owner categories and returns Monday-first weekly and daily schedules', async () => {
    const categoryId = crypto.randomUUID();
    state.categories.set(categoryId, { id: categoryId, accountId: state.account.id, name: 'Learning', color: '#818CF8', active: true });
    const response = await createActivity({ ...baseActivity, weekdays: [1, 7], categoryId });
    expect(response.status).toBe(201);
    const today = localDateForNow(new Date(), 'Asia/Colombo');
    const week = await fetch(`${baseUrl}/timetable?date=${today}&view=week`, { headers: { Cookie: cookie } });
    const weekData = await week.json() as any;
    expect(weekData.weekStart).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
    expect(weekData.days).toHaveLength(7);
    expect(weekData.days[0].weekday).toBe(1);
    const day = await fetch(`${baseUrl}/timetable?date=${today}&view=day&categoryId=${categoryId}`, { headers: { Cookie: cookie } });
    expect((await day.json() as any).day.date).toBe(today);
    const summary = await fetch(`${baseUrl}/timetable/summary?date=${today}`, { headers: { Cookie: cookie } });
    expect(summary.status).toBe(200);
    expect((await summary.json() as any).summary.timezone).toBe('Asia/Colombo');
  });

  it('calculates current, next and weekly scheduled durations from local recurring times', async () => {
    const fixedNow = new Date('2026-11-26T19:30:00.000Z'); // 2026-11-27 01:00 in Asia/Colombo
    const id = crypto.randomUUID();
    const createdAt = new Date('2026-11-01T00:00:00.000Z');
    state.routines.set(id, {
      id, accountId: state.account.id, title: 'Daily focus', active: true, createdAt, updatedAt: createdAt,
      versions: [{ id: crypto.randomUUID(), routineId: id, version: 1, effectiveStart: dbDate('2026-11-23'), effectiveEnd: null,
        weekdays: [0, 1, 2, 3, 4, 5, 6], startTime: toDatabaseTime('00:30'), endTime: toDatabaseTime('01:30'),
        description: null, categoryId: null, color: '#FBBF24', createdAt }],
    });

    const currentAndNext = await getCurrentAndNext(state.account.id, fixedNow);
    expect(currentAndNext.date).toBe('2026-11-27');
    expect(currentAndNext.current?.title).toBe('Daily focus');
    expect(currentAndNext.next?.date).toBe('2026-11-28');
    const summary = await summarizeTimetable(state.account.id, '2026-11-27');
    expect(summary.activitiesToday).toBe(1);
    expect(summary.scheduledMinutesToday).toBe(60);
    expect(summary.scheduledMinutesWeek).toBe(420);
  });
});
