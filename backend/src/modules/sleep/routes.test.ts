/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';

const state = vi.hoisted(() => ({ account: { id: 'd84b3c48-6b2d-4fbe-9cae-1be9634f4f6d', username: 'owner', singletonKey: 1 }, entries: new Map<string, any>(), goals: [] as any[], tokenHash: '', csrfHash: '', tick: 0, prisma: null as any }));
vi.mock('../../db/prisma.js', () => {
  const tx: any = { $queryRaw: vi.fn(async () => []), sleepEntry: {}, sleepGoalHistory: {} };
  tx.sleepEntry.findMany = vi.fn(async ({ where, take }: any) => [...state.entries.values()].filter((entry) => entry.accountId === where.accountId && entry.wakeTime >= where.wakeTime.gte && entry.wakeTime < where.wakeTime.lt).sort((a, b) => b.wakeTime - a.wakeTime).slice(0, take));
  tx.sleepEntry.findFirst = vi.fn(async ({ where }: any) => [...state.entries.values()].find((entry) => entry.accountId === where.accountId && (where.id ? (where.id.not ? entry.id !== where.id.not : entry.id === where.id) : true) && (!where.type || entry.type === where.type) && (!where.quality || entry.quality !== null) && (!where.bedtime || entry.bedtime < where.bedtime.lt && entry.wakeTime > where.wakeTime.gt)) ?? null);
  tx.sleepEntry.create = vi.fn(async ({ data }: any) => { const now = new Date(Date.now() + ++state.tick); const entry = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...data }; state.entries.set(entry.id, entry); return entry; });
  tx.sleepEntry.updateMany = vi.fn(async ({ where, data }: any) => { const entry = state.entries.get(where.id); if (!entry || entry.accountId !== where.accountId || entry.updatedAt.getTime() !== where.updatedAt.getTime()) return { count: 0 }; Object.assign(entry, data); return { count: 1 }; });
  tx.sleepEntry.findFirstOrThrow = vi.fn(async ({ where }: any) => state.entries.get(where.id));
  tx.sleepGoalHistory.findFirst = vi.fn(async ({ where }: any) => state.goals.filter((goal) => goal.accountId === where.accountId && goal.effectiveDate <= where.effectiveDate.lte).sort((a, b) => b.effectiveDate - a.effectiveDate)[0] ?? null);
  tx.sleepGoalHistory.create = vi.fn(async ({ data }: any) => { const goal = { id: crypto.randomUUID(), ...data }; state.goals.push(goal); return goal; });
  tx.sleepGoalHistory.update = vi.fn(async ({ where, data }: any) => { const goal = state.goals.find((item) => item.id === where.id); Object.assign(goal, data); return goal; });
  const prisma: any = { $transaction: vi.fn(async (callback: (transaction: any) => unknown) => callback(tx)), session: { findUnique: vi.fn(async ({ where }: any) => where.tokenHash === state.tokenHash ? { id: 'session-id', accountId: state.account.id, tokenHash: state.tokenHash, csrfTokenHash: state.csrfHash, createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), absoluteExpiresAt: new Date(Date.now() + 604_800_000), revokedAt: null, account: state.account } : null), updateMany: vi.fn(async () => ({ count: 1 })) }, sleepEntry: { ...tx.sleepEntry, deleteMany: vi.fn(async ({ where }: any) => { const entry = state.entries.get(where.id); if (!entry || entry.accountId !== where.accountId || entry.updatedAt.getTime() !== where.updatedAt.getTime()) return { count: 0 }; state.entries.delete(where.id); return { count: 1 }; }) }, sleepGoalHistory: tx.sleepGoalHistory, appSettings: { findUnique: vi.fn(async () => ({ defaultSleepGoalMinutes: 480 })) } };
  state.prisma = prisma; return { prisma };
});

let server: Server; let baseUrl = ''; const token = 'T'.repeat(43); const csrf = 'C'.repeat(43);
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://unit-test:unit-test@127.0.0.1:1/unit_test'; process.env.DIRECT_URL = process.env.DATABASE_URL; process.env.NODE_ENV = 'test'; process.env.TRUSTED_ORIGINS = 'http://localhost:5174';
  const { sha256 } = await import('../auth/security.js'); state.tokenHash = sha256(token); state.csrfHash = sha256(csrf);
  const { app } = await import('../../app.js'); server = await new Promise<Server>((resolve) => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Sleep API test server failed to bind.'); baseUrl = `http://127.0.0.1:${address.port}/api/v1/sleep`;
});
beforeEach(() => { state.entries.clear(); state.goals = []; state.tick = 0; vi.clearAllMocks(); });
afterAll(async () => { if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });
const cookies = `sathsec_zen_session=${token}; sathsec_zen_csrf=${csrf}`;
const unsafe = { Origin: 'http://localhost:5174', Cookie: cookies, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' };
const createBody = (bedtime: string, wakeTime: string, awakeMinutes: number | null = null) => ({ type: 'MAIN', bedtime, wakeTime, awakeMinutes });

describe('authenticated Sleep API', () => {
  it('requires authentication, CSRF and exact Origin and returns private no-store data', async () => {
    expect((await fetch(`${baseUrl}/overview`)).status).toBe(401);
    const read = await fetch(`${baseUrl}/overview`, { headers: { Cookie: `sathsec_zen_session=${token}` } });
    expect(read.status).toBe(200); expect(read.headers.get('cache-control')).toContain('no-store');
    expect((await fetch(baseUrl, { method: 'POST', headers: { ...unsafe, Origin: 'https://untrusted.invalid' }, body: JSON.stringify(createBody('2026-12-13T16:00:00Z', '2026-12-14T00:00:00Z')) })).status).toBe(403);
    expect((await fetch(baseUrl, { method: 'POST', headers: { Cookie: cookies, 'Content-Type': 'application/json' }, body: JSON.stringify(createBody('2026-12-13T16:00:00Z', '2026-12-14T00:00:00Z')) })).status).toBe(403);
    expect(state.entries.size).toBe(0);
  });
  it('attributes overnight sleep to Colombo wake date and distinguishes known zero from unknown', async () => {
    const response = await fetch(baseUrl, { method: 'POST', headers: unsafe, body: JSON.stringify(createBody('2026-12-13T16:00:00Z', '2026-12-14T00:00:00Z', 0)) });
    expect(response.status).toBe(201); expect(await response.json()).toMatchObject({ entry: { localWakeDate: '2026-12-14', durationMinutes: 480, estimated: false, awakeMinutes: 0 } });
    const unknown = await fetch(baseUrl, { method: 'POST', headers: unsafe, body: JSON.stringify({ ...createBody('2026-12-14T01:00:00Z', '2026-12-14T02:00:00Z'), type: 'NAP', awakeMinutes: null }) });
    expect(unknown.status).toBe(201); expect(await unknown.json()).toMatchObject({ entry: { localWakeDate: '2026-12-14', durationMinutes: 60, estimated: true } });
  });
  it('rejects overlaps while allowing adjacent intervals and rejects stale updates', async () => {
    const one = await fetch(baseUrl, { method: 'POST', headers: unsafe, body: JSON.stringify(createBody('2026-12-13T16:00:00Z', '2026-12-14T00:00:00Z')) }); const entry = (await one.json() as any).entry;
    const overlap = await fetch(baseUrl, { method: 'POST', headers: unsafe, body: JSON.stringify({ ...createBody('2026-12-13T23:00:00Z', '2026-12-14T01:00:00Z'), type: 'NAP' }) }); expect(overlap.status).toBe(409);
    const adjacent = await fetch(baseUrl, { method: 'POST', headers: unsafe, body: JSON.stringify({ ...createBody('2026-12-14T00:00:00Z', '2026-12-14T01:00:00Z'), type: 'NAP' }) }); expect(adjacent.status).toBe(201);
    const stale = await fetch(`${baseUrl}/${entry.id}`, { method: 'PATCH', headers: unsafe, body: JSON.stringify({ expectedUpdatedAt: '2026-12-01T00:00:00.000Z', notes: 'stale' }) }); expect(stale.status).toBe(409);
    const noConfirm = await fetch(`${baseUrl}/${entry.id}`, { method: 'DELETE', headers: unsafe, body: JSON.stringify({ expectedUpdatedAt: entry.updatedAt, confirm: false }) }); expect(noConfirm.status).toBe(422);
    const updated = await fetch(`${baseUrl}/${entry.id}`, { method: 'PATCH', headers: unsafe, body: JSON.stringify({ expectedUpdatedAt: entry.updatedAt, awakeMinutes: 20 }) }); expect(updated.status).toBe(200);
    const current = (await updated.json() as any).entry;
    expect(current).toMatchObject({ durationMinutes: 460, awakeMinutes: 20 });
    const removed = await fetch(`${baseUrl}/${entry.id}`, { method: 'DELETE', headers: unsafe, body: JSON.stringify({ expectedUpdatedAt: current.updatedAt, confirm: true }) });
    expect(removed.status).toBe(204); expect(state.entries.has(entry.id)).toBe(false);
  });
});
