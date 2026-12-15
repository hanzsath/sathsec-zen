/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';

const state = vi.hoisted(() => ({
  account: { id: 'd84b3c48-6b2d-4fbe-9cae-1be9634f4f6d', username: 'owner', singletonKey: 1 },
  tokenHash: '', csrfHash: '', entries: new Map<string, any>(), goals: [] as any[], prisma: null as any, tick: 0,
}));

vi.mock('../../db/prisma.js', () => {
  const prisma: any = {
    $queryRaw: vi.fn(async () => [{ id: state.account.id }]),
    $transaction: vi.fn(async (callback: (transaction: any) => unknown) => callback(prisma)),
    appSettings: { findUnique: vi.fn(async () => ({ timezone: 'Europe/London' })) },
    session: {
      findUnique: vi.fn(async ({ where }: any) => where.tokenHash === state.tokenHash ? {
        id: 'session-id', accountId: state.account.id, tokenHash: state.tokenHash, csrfTokenHash: state.csrfHash,
        createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
        absoluteExpiresAt: new Date(Date.now() + 604_800_000), revokedAt: null, account: state.account,
      } : null),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    waterEntry: {
      findMany: vi.fn(async ({ where, take }: any) => {
        const rows = [...state.entries.values()].filter((entry) => entry.accountId === where.accountId &&
          (where.localDate === null ? entry.localDate === null : entry.localDate?.getTime() === where.localDate.getTime()))
          .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id));
        return take ? rows.slice(0, take) : rows;
      }),
      create: vi.fn(async ({ data }: any) => {
        const now = new Date(Date.now() + (++state.tick));
        const entry = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...data };
        state.entries.set(entry.id, entry);
        return entry;
      }),
      findFirst: vi.fn(async ({ where }: any) => {
        const entry = state.entries.get(where.id);
        return entry?.accountId === where.accountId ? entry : null;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const entry = state.entries.get(where.id);
        if (!entry || entry.accountId !== where.accountId || entry.updatedAt.getTime() !== where.updatedAt.getTime() ||
          (Object.hasOwn(where, 'localDate') && (entry.localDate?.getTime() ?? null) !== (where.localDate?.getTime() ?? null))) return { count: 0 };
        Object.assign(entry, data);
        return { count: 1 };
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        const entry = state.entries.get(where.id);
        if (!entry || entry.accountId !== where.accountId || entry.updatedAt.getTime() !== where.updatedAt.getTime()) return { count: 0 };
        state.entries.delete(entry.id);
        return { count: 1 };
      }),
    },
    waterGoalHistory: {
      findFirst: vi.fn(async ({ where }: any) => state.goals.filter((goal) => goal.accountId === where.accountId && goal.effectiveDate <= where.effectiveDate.lte)
        .sort((a, b) => b.effectiveDate.getTime() - a.effectiveDate.getTime())[0] ?? null),
      create: vi.fn(async ({ data }: any) => {
        if (state.goals.some((goal) => goal.accountId === data.accountId && goal.effectiveDate.getTime() === data.effectiveDate.getTime())) throw { code: 'P2002' };
        const goal = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
        state.goals.push(goal);
        return goal;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const goal = state.goals.find((item) => item.id === where.id && item.accountId === where.accountId && item.effectiveDate.getTime() === where.effectiveDate.getTime() && item.revision === where.revision);
        if (!goal) return { count: 0 };
        goal.goalMl = data.goalMl;
        goal.revision += data.revision.increment;
        return { count: 1 };
      }),
    },
  };
  state.prisma = prisma;
  return { prisma };
});

let server: Server;
let baseUrl = '';
const sessionToken = 'T'.repeat(43);
const csrfToken = 'C'.repeat(43);
let cookie = '';

function todayDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function dateValue(value: string) { return new Date(`${value}T00:00:00.000Z`); }

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://unit-test:unit-test@127.0.0.1:1/unit_test';
  process.env.DIRECT_URL = 'postgresql://unit-test:unit-test@127.0.0.1:1/unit_test';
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
  state.entries.clear(); state.goals = []; state.tick = 0; vi.clearAllMocks();
  cookie = `sathsec_zen_session=${sessionToken}; sathsec_zen_csrf=${csrfToken}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function unsafeHeaders() { return { Origin: 'http://localhost:5174', Cookie: cookie, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' }; }
function getHeaders() { return { Cookie: cookie }; }
async function post(path: string, body: unknown) { return fetch(`${baseUrl}/water${path}`, { method: 'POST', headers: unsafeHeaders(), body: JSON.stringify(body) }); }
async function add(amountMl: number, occurredAt?: string) { return post('', { amountMl, ...(occurredAt ? { occurredAt } : {}) }); }
async function day(date: string) { return fetch(`${baseUrl}/water?date=${date}`, { headers: getHeaders() }); }
async function seedGoal(effectiveDate: string, goalMl: number, revision = 1) {
  const goal = { id: crypto.randomUUID(), accountId: state.account.id, effectiveDate: dateValue(effectiveDate), goalMl, revision, createdAt: new Date() };
  state.goals.push(goal);
  return goal;
}
function goalRequest(goalMl: number, applicable: any = null, date = todayDate(), confirmReplacement = false) {
  return { effectiveDate: date, goalMl, expectedApplicableGoal: applicable ? { id: applicable.id, effectiveDate: applicable.effectiveDate.toISOString().slice(0, 10), revision: applicable.revision } : null, confirmReplacement };
}

describe('authenticated Water Tracker API', () => {
  it('requires owner authentication, Origin and CSRF and marks private responses no-store', async () => {
    expect((await fetch(`${baseUrl}/water?date=2026-12-01`)).status).toBe(401);
    const read = await fetch(`${baseUrl}/water?date=2026-12-01`, { headers: getHeaders() });
    expect(read.status).toBe(200);
    expect(read.headers.get('cache-control')).toBe('no-store');
    expect((await fetch(`${baseUrl}/water`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ amountMl: 250 }) })).status).toBe(403);
    expect((await fetch(`${baseUrl}/water`, { method: 'POST', headers: { ...unsafeHeaders(), Origin: 'https://untrusted.invalid' }, body: JSON.stringify({ amountMl: 250 }) })).status).toBe(403);
    expect(state.entries.size).toBe(0);
  });

  it('uses fixed Asia/Colombo despite a different configured account timezone', async () => {
    const before = await add(100, '2026-11-30T18:29:59.999Z');
    const midnight = await add(150, '2026-11-30T18:30:00.000Z');
    expect(before.status).toBe(201);
    expect(midnight.status).toBe(201);
    const first = (await before.json() as any).entry;
    const second = (await midnight.json() as any).entry;
    expect(first.localDate).toBe('2026-11-30');
    expect(second.localDate).toBe('2026-12-01');
    const previous = await (await day('2026-11-30')).json() as any;
    const next = await (await day('2026-12-01')).json() as any;
    expect(previous.totalMl).toBe(100);
    expect(next.totalMl).toBe(150);
    expect(next.timezone).toBe('Asia/Colombo');
    expect(state.prisma.appSettings.findUnique).not.toHaveBeenCalled();
  });

  it('supports multiple entries, amount-only correction, cross-date correction and confirmed deletion', async () => {
    const firstResponse = await add(250, '2026-12-01T02:00:00Z');
    const secondResponse = await add(500, '2026-12-01T04:45:00Z');
    const first = (await firstResponse.json() as any).entry;
    const second = (await secondResponse.json() as any).entry;
    expect(first.localDate).toBe('2026-12-01');
    expect((await (await day('2026-12-01')).json() as any).totalMl).toBe(750);

    const edit = await fetch(`${baseUrl}/water/${first.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ amountMl: 300, expectedUpdatedAt: first.updatedAt }) });
    expect(edit.status).toBe(200);
    expect(state.entries.get(first.id).occurredAt.toISOString()).toBe(first.occurredAt);
    expect(state.entries.get(first.id).localDate.toISOString().slice(0, 10)).toBe('2026-12-01');
    expect((await (await day('2026-12-01')).json() as any).totalMl).toBe(800);

    const moved = await fetch(`${baseUrl}/water/${first.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ occurredAt: '2026-12-02T00:00:00Z', expectedUpdatedAt: (await edit.json() as any).entry.updatedAt }) });
    expect(moved.status).toBe(200);
    expect((await (await day('2026-12-01')).json() as any).totalMl).toBe(500);
    expect((await (await day('2026-12-02')).json() as any).totalMl).toBe(300);

    const remove = await fetch(`${baseUrl}/water/${second.id}`, { method: 'DELETE', headers: unsafeHeaders(), body: JSON.stringify({ expectedUpdatedAt: second.updatedAt }) });
    expect(remove.status).toBe(204);
    expect((await (await day('2026-12-01')).json() as any).totalMl).toBe(0);
  });

  it('uses server time for quick-add, validates amounts and rejects future instants', async () => {
    const quick = await add(150);
    expect(quick.status).toBe(201);
    const entry = (await quick.json() as any).entry;
    expect(entry.localDate).toBe(todayDate());
    for (const body of [{ amountMl: 0 }, { amountMl: 1.5 }, { amountMl: 10_001 }, { amountMl: 250, occurredAt: 'not-a-time' }, { amountMl: 250, ownerId: state.account.id }]) {
      expect((await post('', body)).status).toBe(422);
    }
    expect((await add(250, '2040-01-01T12:00:00Z')).status).toBe(422);
    expect((await fetch(`${baseUrl}/water?date=2026-02-30`, { headers: getHeaders() })).status).toBe(422);
  });

  it('returns an unresolved legacy entry and attributes it only after explicit confirmation', async () => {
    const legacy = { id: crypto.randomUUID(), accountId: state.account.id, amountMl: 275, occurredAt: new Date('2026-12-01T02:00:00Z'), localDate: null, createdAt: new Date(), updatedAt: new Date() };
    state.entries.set(legacy.id, legacy);
    const unresolved = await fetch(`${baseUrl}/water/unresolved`, { headers: getHeaders() });
    expect((await unresolved.json() as any).entries[0].localDate).toBeNull();
    expect((await (await day('2026-12-01')).json() as any).totalMl).toBe(0);
    const resolved = await post(`/unresolved/${legacy.id}/attribute`, { expectedUpdatedAt: legacy.updatedAt.toISOString(), confirmedLocalDate: '2026-12-01', confirm: true });
    expect(resolved.status).toBe(200);
    expect((await resolved.json() as any).entry.localDate).toBe('2026-12-01');
    expect(legacy.occurredAt.toISOString()).toBe('2026-12-01T02:00:00.000Z');
    expect((await (await day('2026-12-01')).json() as any).totalMl).toBe(275);
  });

  it('creates a daily goal and computes percentage and remaining amount without capping', async () => {
    const today = todayDate();
    const goalResponse = await post('/goals/today', goalRequest(2000));
    expect(goalResponse.status).toBe(200);
    const summary = await goalResponse.json() as any;
    expect(summary.goal).toMatchObject({ amountMl: 2000, effectiveDate: today, revision: 1 });
    const now = new Date();
    const localDate = dateValue(today);
    const entry = { id: crypto.randomUUID(), accountId: state.account.id, amountMl: 2500, occurredAt: now, localDate, createdAt: now, updatedAt: now };
    state.entries.set(entry.id, entry);
    const progress = await (await day(today)).json() as any;
    expect(progress.progressPercent).toBe(125);
    expect(progress.remainingMl).toBe(0);
    expect(progress.entryCount).toBe(1);
    expect(progress.noGoal).toBe(false);
  });

  it('carries a prior goal forward without editing it and replaces today only with confirmation and matching revision', async () => {
    const today = todayDate();
    const priorDate = new Date(dateValue(today).getTime() - 86_400_000).toISOString().slice(0, 10);
    const prior = await seedGoal(priorDate, 1800);
    const carried = await post('/goals/today', goalRequest(2000, prior));
    expect(carried.status).toBe(200);
    expect(state.goals.find((goal) => goal.id === prior.id)?.goalMl).toBe(1800);
    const todayGoal = state.goals.find((goal) => goal.effectiveDate.toISOString().slice(0, 10) === today);
    expect(todayGoal.revision).toBe(1);
    const noConfirm = await post('/goals/today', goalRequest(2500, todayGoal));
    expect(noConfirm.status).toBe(409);
    const replacement = await post('/goals/today', goalRequest(2500, todayGoal, today, true));
    expect(replacement.status).toBe(200);
    expect(state.goals.find((goal) => goal.id === todayGoal.id)).toMatchObject({ goalMl: 2500, revision: 2 });
    expect(state.goals.find((goal) => goal.id === prior.id)).toMatchObject({ goalMl: 1800, revision: 1 });
    expect((await replacement.json() as any).goal.revision).toBe(2);
  });

  it('rejects stale revisions and historical goal dates', async () => {
    const today = todayDate();
    const goal = await seedGoal(today, 2000, 3);
    expect((await post('/goals/today', goalRequest(2200, { ...goal, revision: 2 }, today, true))).status).toBe(409);
    const prior = new Date(dateValue(today).getTime() - 86_400_000).toISOString().slice(0, 10);
    expect((await post('/goals/today', goalRequest(2200, goal, prior, true))).status).toBe(409);
    expect((await post('/goals/today', goalRequest(10_001, goal, today, true))).status).toBe(422);
  });

  it('allows only one conflicting initial goal creation for the same date', async () => {
    const { setWaterGoalToday } = await import('./service.js');
    const input = goalRequest(2000);
    const outcomes = await Promise.allSettled([
      setWaterGoalToday(state.account.id, input as any),
      setWaterGoalToday(state.account.id, { ...input, goalMl: 2500 } as any),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409, code: 'WATER_GOAL_CONFLICT' });
    expect(state.goals.filter((goal) => goal.effectiveDate.toISOString().slice(0, 10) === todayDate())).toHaveLength(1);
  });

  it('reports explicit no-goal state and rejects stale entry updates', async () => {
    const today = todayDate();
    const empty = await (await day(today)).json() as any;
    expect(empty).toMatchObject({ totalMl: 0, entryCount: 0, goal: null, progressPercent: null, remainingMl: null, noGoal: true });
    const created = await (await add(250, '2026-12-01T02:00:00Z')).json() as any;
    const stale = await fetch(`${baseUrl}/water/${created.entry.id}`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ amountMl: 400, expectedUpdatedAt: '2026-12-01T00:00:00.000Z' }) });
    expect(stale.status).toBe(409);
    expect((await fetch(`${baseUrl}/water/not-a-uuid`, { method: 'PATCH', headers: unsafeHeaders(), body: JSON.stringify({ amountMl: 400, expectedUpdatedAt: created.entry.updatedAt }) })).status).toBe(422);
  });
});
