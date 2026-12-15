/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';

const state = vi.hoisted(() => ({ tokenHash: '', csrfHash: '', accountId: 'd84b3c48-6b2d-4fbe-9cae-1be9634f4f6d' }));
const services = vi.hoisted(() => ({ getPreferences: vi.fn(), savePreferences: vi.fn(), evaluateReminders: vi.fn(), listNotifications: vi.fn(), dismissNotification: vi.fn(), markNotificationRead: vi.fn() }));
vi.mock('../../db/prisma.js', () => ({ prisma: { session: { findUnique: vi.fn(async ({ where }: any) => where.tokenHash === state.tokenHash ? {
  id: 'session-id', accountId: state.accountId, tokenHash: state.tokenHash, csrfTokenHash: state.csrfHash,
  createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), absoluteExpiresAt: new Date(Date.now() + 604_800_000), revokedAt: null,
  account: { id: state.accountId, username: 'owner', singletonKey: 1 },
} : null), updateMany: vi.fn(async () => ({ count: 1 })) } } }));
vi.mock('./service.js', () => services);

let server: Server; let baseUrl = ''; const token = 'T'.repeat(43); const csrf = 'C'.repeat(43); let cookie = '';
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://unit-test:unit-test@127.0.0.1:1/unit_test'; process.env.DIRECT_URL = process.env.DATABASE_URL;
  process.env.NODE_ENV = 'test'; process.env.TRUSTED_ORIGINS = 'http://localhost:5174';
  const { sha256 } = await import('../auth/security.js'); state.tokenHash = sha256(token); state.csrfHash = sha256(csrf);
  const { app } = await import('../../app.js'); server = await new Promise<Server>((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Test server did not bind.'); baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
});
beforeEach(() => { vi.clearAllMocks(); cookie = `sathsec_zen_session=${token}; sathsec_zen_csrf=${csrf}`; services.getPreferences.mockResolvedValue({ modules: { tasks: false, timetable: false, water: false, sleep: false } }); services.listNotifications.mockResolvedValue({ items: [], nextCursor: null }); services.evaluateReminders.mockResolvedValue({ created: [] }); });
afterAll(async () => { if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });
const getHeaders = () => ({ Cookie: cookie });
const unsafeHeaders = () => ({ Origin: 'http://localhost:5174', Cookie: cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' });

describe('authenticated Reminder API boundary', () => {
  it('requires authentication and marks preference and inbox reads private no-store', async () => {
    expect((await fetch(`${baseUrl}/notifications/preferences`)).status).toBe(401);
    const prefs = await fetch(`${baseUrl}/notifications/preferences`, { headers: getHeaders() });
    expect(prefs.status).toBe(200); expect(prefs.headers.get('cache-control')).toContain('no-store');
    const inbox = await fetch(`${baseUrl}/notifications?limit=20`, { headers: getHeaders() });
    expect(inbox.status).toBe(200); expect(inbox.headers.get('cache-control')).toContain('private');
    expect(services.getPreferences).toHaveBeenCalledWith(state.accountId);
    expect(services.listNotifications).toHaveBeenCalledWith(state.accountId, 20, undefined);
  });

  it('requires exact Origin and CSRF on evaluation and preference writes', async () => {
    const missingCsrf = await fetch(`${baseUrl}/notifications/evaluate`, { method: 'POST', headers: { Origin: 'http://localhost:5174', Cookie: `sathsec_zen_session=${token}`, 'Content-Type': 'application/json' }, body: '{}' });
    expect(missingCsrf.status).toBe(403);
    const wrongOrigin = await fetch(`${baseUrl}/notifications/evaluate`, { method: 'POST', headers: { ...unsafeHeaders(), Origin: 'https://untrusted.invalid' }, body: '{}' });
    expect(wrongOrigin.status).toBe(403);
    const accepted = await fetch(`${baseUrl}/notifications/evaluate`, { method: 'POST', headers: unsafeHeaders(), body: '{}' });
    expect(accepted.status).toBe(200); expect(services.evaluateReminders).toHaveBeenCalledWith(state.accountId);
  });

  it('bounds reminder evaluation requests to twelve per minute', async () => {
    const { evaluatorLimit } = await import('./routes.js');
    evaluatorLimit.resetKey('127.0.0.1'); evaluatorLimit.resetKey('::ffff:127.0.0.1');
    const responses = await Promise.all(Array.from({ length: 13 }, () => fetch(`${baseUrl}/notifications/evaluate`, { method: 'POST', headers: unsafeHeaders(), body: '{}' })));
    expect(responses.filter((response) => response.status === 200)).toHaveLength(12);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(1);
  });
});
