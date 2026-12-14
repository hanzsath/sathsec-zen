/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { loginScopeKeys } from './login-protection.js';
import { randomToken, sha256 } from './security.js';

const state = vi.hoisted(() => ({
  account: null as Record<string, any> | null,
  sessions: new Map<string, Record<string, any>>(),
  attempts: new Map<string, { failureCount: number; windowStartedAt: Date; restrictedUntil: Date | null }>(),
  events: [] as Array<Record<string, any>>,
  prisma: null as any,
  locks: new Map<string, symbol>(),
  waiters: new Map<string, Array<() => void>>(),
}));

async function acquireAdvisory(key: string, owner: symbol): Promise<void> {
  if (!state.locks.has(key)) { state.locks.set(key, owner); return; }
  await new Promise<void>((resolve) => {
    const queue = state.waiters.get(key) ?? [];
    queue.push(() => { state.locks.set(key, owner); resolve(); });
    state.waiters.set(key, queue);
  });
}

function releaseAdvisory(owner: symbol): void {
  for (const [key, currentOwner] of state.locks) {
    if (currentOwner !== owner) continue;
    const queue = state.waiters.get(key) ?? [];
    const next = queue.shift();
    if (next) next();
    else state.locks.delete(key);
    if (queue.length === 0) state.waiters.delete(key);
  }
}

vi.mock('../../db/prisma.js', () => {
  const prisma: any = {
    account: {
      findUnique: vi.fn(async ({ where }: any) => state.account && (where.username ? state.account.username === where.username : state.account.id === where.id) ? state.account : null),
      update: vi.fn(async ({ data }: any) => { if (state.account) Object.assign(state.account, data); return state.account; }),
    },
    session: {
      findUnique: vi.fn(async ({ where }: any) => {
        const session = state.sessions.get(where.tokenHash);
        return session && state.account ? { ...session, account: state.account } : null;
      }),
      create: vi.fn(async ({ data }: any) => { const session = { id: crypto.randomUUID(), ...data, revokedAt: null }; state.sessions.set(data.tokenHash, session); return session; }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const sessions = [...state.sessions.values()].filter((item) => (!where.id || (typeof where.id === 'string' ? item.id === where.id : (where.id.not === undefined || item.id !== where.id.not)))
          && (!where.accountId || item.accountId === where.accountId)
          && (where.revokedAt === undefined || item.revokedAt === where.revokedAt)
          && (!where.expiresAt?.gt || item.expiresAt > where.expiresAt.gt)
          && (!where.absoluteExpiresAt?.gt || item.absoluteExpiresAt > where.absoluteExpiresAt.gt));
        for (const session of sessions) Object.assign(session, data);
        return { count: sessions.length };
      }),
      update: vi.fn(async ({ where, data }: any) => { const session = [...state.sessions.values()].find((item) => item.id === where.id); if (session) Object.assign(session, data); return session; }),
      findMany: vi.fn(async ({ where = {}, take, orderBy, select }: any = {}) => {
        let sessions = [...state.sessions.values()].filter((item) => (!where.accountId || item.accountId === where.accountId)
          && (!where.id || (typeof where.id === 'string' ? item.id === where.id : !where.id.in || where.id.in.includes(item.id)))
          && (where.revokedAt === undefined || item.revokedAt === where.revokedAt)
          && (!where.expiresAt?.gt || item.expiresAt > where.expiresAt.gt)
          && (!where.absoluteExpiresAt?.gt || item.absoluteExpiresAt > where.absoluteExpiresAt.gt));
        if (orderBy) sessions.sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
        if (typeof take === 'number') sessions = sessions.slice(0, take);
        return sessions.map((session) => select ? Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, session[key]])) : session);
      }),
    },
    loginAttempt: {
      findMany: vi.fn(async ({ where }: any) => {
        const scopeKeys = typeof where.scopeKey === 'string' ? [where.scopeKey] : where.scopeKey.in;
        return [...state.attempts.entries()].filter(([key]) => scopeKeys.includes(key)).map(([, row]) => ({ restrictedUntil: row.restrictedUntil }));
      }),
      deleteMany: vi.fn(async ({ where }: any = {}) => {
        const keys: string[] | undefined = where?.scopeKey?.in;
        if (keys) for (const key of keys) state.attempts.delete(key);
        else if (where?.scopeKey) state.attempts.delete(where.scopeKey);
        return { count: 0 };
      }),
    },
    securityEvent: {
      create: vi.fn(async ({ data }: any) => { const event = { id: crypto.randomUUID(), occurredAt: new Date(), ...data }; state.events.push(event); return event; }),
      findMany: vi.fn(async ({ where, take }: any) => state.events
        .filter((event) => event.accountId === where.accountId && where.eventType.in.includes(event.eventType))
        .sort((left, right) => right.occurredAt.getTime() - left.occurredAt.getTime() || right.id.localeCompare(left.id))
        .slice(0, take)),
    },
    $executeRaw: vi.fn(async (_strings: TemplateStringsArray, ...values: any[]) => {
      const [scope, scopeKey] = [values[1], values[2]];
      const now = values[3] as Date;
      const windowStart = values[5] as Date;
      const threshold = values[10] as number;
      const restrictionUntil = values[11] as Date;
      const old = state.attempts.get(scopeKey);
      const expiredWindow = !!old && old.windowStartedAt <= windowStart;
      const failureCount = expiredWindow ? 1 : (old?.failureCount ?? 0) + 1;
      const restrictedUntil = old?.restrictedUntil && old.restrictedUntil > now ? old.restrictedUntil : expiredWindow ? null : failureCount >= threshold ? restrictionUntil : null;
      state.attempts.set(scopeKey, { failureCount, windowStartedAt: expiredWindow || !old ? now : old.windowStartedAt, restrictedUntil });
      void scope;
      return 1;
    }),
    $transaction: vi.fn(async (operation: any) => {
      if (typeof operation !== 'function') return Promise.all(operation);
      const owner = Symbol('transaction');
      const tx = Object.create(prisma);
      tx.$queryRaw = async (_strings: TemplateStringsArray, ...values: any[]) => { await acquireAdvisory(values[0], owner); return []; };
      try { return await operation(tx); }
      finally { releaseAdvisory(owner); }
    }),
    $disconnect: vi.fn(async () => undefined),
  };
  state.prisma = prisma;
  return { prisma, disconnectDatabase: async () => undefined };
});

let baseUrl = '';
let server: Server;
let passwordHash = '';
let resetLoginLimit: (peerAddress: string) => void;

beforeAll(async () => {
  process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:55432/test';
  process.env.DIRECT_URL ??= 'postgresql://test:test@127.0.0.1:55432/test';
  process.env.NODE_ENV = 'test';
  process.env.COOKIE_SECURE = 'false';
  const { hashPassword } = await import('./security.js');
  passwordHash = await hashPassword('correct horse battery');
  const { app, resetLoginRequestLimitForIntegrationTest } = await import('../../app.js');
  resetLoginLimit = resetLoginRequestLimitForIntegrationTest;
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

beforeEach(() => {
  resetLoginLimit('::ffff:127.0.0.1');
  resetLoginLimit('127.0.0.1');
  state.account = { id: 'd84b3c48-6b2d-4fbe-9cae-1be9634f4f6d', singletonKey: 1, username: 'owner', displayName: 'Owner', passwordHash };
  state.sessions.clear();
  state.attempts.clear();
  state.events.length = 0;
  state.locks.clear();
  state.waiters.clear();
  vi.clearAllMocks();
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function csrf(): Promise<{ token: string; cookie: string }> {
  const response = await fetch(`${baseUrl}/api/v1/auth/csrf`);
  const body = await response.json() as { csrfToken: string };
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith('sathsec_zen_csrf='))!.split(';', 1)[0]!;
  return { token: body.csrfToken, cookie };
}

async function login(token: string, cookie: string, password = 'correct horse battery'): Promise<Response> {
  return fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { Origin: 'http://localhost:5174', 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': token },
    body: JSON.stringify({ username: 'owner', password }),
  });
}

describe('authentication HTTP behavior', () => {
  it('creates an opaque session, returns no secret fields, and supports logout', async () => {
    const preAuth = await csrf();
    const response = await login(preAuth.token, preAuth.cookie);
    expect(response.status).toBe(200);
    const payload = await response.json() as any;
    expect(payload.account).toEqual({ id: state.account!.id, username: 'owner', displayName: 'Owner' });
    expect(JSON.stringify(payload)).not.toMatch(/passwordHash|tokenHash|sathsec_zen_session/);
    const cookies = response.headers.getSetCookie();
    const sessionCookie = cookies.find((value) => value.startsWith('sathsec_zen_session='))!;
    const sessionToken = sessionCookie.split('=', 2)[1]!.split(';', 1)[0]!;
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(sessionCookie).toContain('Path=/');
    expect(sessionCookie).not.toContain('Domain=');
    expect(sessionCookie).not.toContain('Secure');
    const [stored] = [...state.sessions.values()];
    expect(stored!.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored!.tokenHash).not.toBe(sessionToken);
    expect(stored!.absoluteExpiresAt.getTime() - stored!.createdAt.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
    expect(stored!.expiresAt.getTime() - stored!.createdAt.getTime()).toBe(24 * 60 * 60 * 1000);

    const me = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: `${sessionCookie.split(';', 1)[0]}` } });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ account: { id: state.account!.id, username: 'owner' } });

    const csrfCookie = cookies.find((value) => value.startsWith('sathsec_zen_csrf='))!.split(';', 1)[0]!;
    const csrfAgain = await fetch(`${baseUrl}/api/v1/auth/csrf`, { headers: { Cookie: `${sessionCookie.split(';', 1)[0]}; ${csrfCookie}` } });
    expect((await csrfAgain.json()).csrfToken).toBe(payload.csrfToken);
    const logout = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5174', Cookie: `${sessionCookie.split(';', 1)[0]}; ${csrfCookie}`, 'X-CSRF-Token': payload.csrfToken },
    });
    expect(logout.status).toBe(204);
    expect([...state.sessions.values()][0]!.revokedAt).toBeInstanceOf(Date);
  });

  it('uses a generic credential error and applies the persistent fifth-failure restriction', async () => {
    const preAuth = await csrf();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await login(preAuth.token, preAuth.cookie, 'incorrect password');
      statuses.push(response.status);
      if (attempt === 0) expect(await response.json()).toEqual({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' } });
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
    expect(state.events.some((event) => event.eventType === 'LOGIN_TEMPORARILY_RESTRICTED')).toBe(true);
    const denied = await login(preAuth.token, preAuth.cookie);
    expect(denied.status).toBe(429);
    expect(state.sessions.size).toBe(0);
  });

  it('blocks password verification during an account cooldown, including the correct password', async () => {
    const preAuth = await csrf();
    const [accountKey] = loginScopeKeys('owner', '127.0.0.1');
    state.attempts.set(accountKey!, { failureCount: 5, windowStartedAt: new Date(), restrictedUntil: new Date(Date.now() + 15 * 60_000) });
    const response = await login(preAuth.token, preAuth.cookie);
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: { code: 'LOGIN_THROTTLED', message: 'Too many sign-in attempts. Try again later.' } });
    expect(state.prisma.account.findUnique).not.toHaveBeenCalled();
    expect(state.sessions.size).toBe(0);
  });

  it('allows login after the fixed account cooldown expires', async () => {
    const preAuth = await csrf();
    const [accountKey] = loginScopeKeys('owner', '127.0.0.1');
    state.attempts.set(accountKey!, { failureCount: 5, windowStartedAt: new Date(Date.now() - 16 * 60_000), restrictedUntil: new Date(Date.now() - 1) });
    const response = await login(preAuth.token, preAuth.cookie);
    expect(response.status).toBe(200);
    expect(state.sessions.size).toBe(1);
  });

  it('returns the same invalid-credentials response for an unknown account', async () => {
    const preAuth = await csrf();
    state.account = null;
    const response = await login(preAuth.token, preAuth.cookie, 'incorrect password');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' } });
  });

  it('changes the password only with current-password and CSRF validation, then revokes every session', async () => {
    const preAuth = await csrf();
    const signedIn = await login(preAuth.token, preAuth.cookie);
    const body = await signedIn.json() as { csrfToken: string };
    const cookies = signedIn.headers.getSetCookie();
    const sessionCookie = cookies.find((value) => value.startsWith('sathsec_zen_session='))!.split(';', 1)[0]!;
    const csrfCookie = cookies.find((value) => value.startsWith('sathsec_zen_csrf='))!.split(';', 1)[0]!;
    const invalid = await fetch(`${baseUrl}/api/v1/auth/password/change`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5174', Cookie: `${sessionCookie}; ${csrfCookie}`, 'X-CSRF-Token': body.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'wrong current password', newPassword: 'new owner phrase 2026', confirmPassword: 'new owner phrase 2026' }),
    });
    expect(invalid.status).toBe(403);
    const changed = await fetch(`${baseUrl}/api/v1/auth/password/change`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5174', Cookie: `${sessionCookie}; ${csrfCookie}`, 'X-CSRF-Token': body.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'correct horse battery', newPassword: 'new owner phrase 2026', confirmPassword: 'new owner phrase 2026' }),
    });
    expect(changed.status).toBe(204);
    expect(state.sessions.size).toBe(1);
    expect([...state.sessions.values()][0]!.revokedAt).toBeInstanceOf(Date);
    const { verifyPassword } = await import('./security.js');
    expect(await verifyPassword(state.account!.passwordHash, 'new owner phrase 2026')).toBe(true);
    expect(state.events.some((event) => event.eventType === 'PASSWORD_CHANGED')).toBe(true);
  });

  it('serializes concurrent failures around account and IP restrictions', async () => {
    const preAuth = await csrf();
    const results = await Promise.all(Array.from({ length: 8 }, () => login(preAuth.token, preAuth.cookie, 'incorrect password')));
    expect(results.map((result) => result.status).sort()).toEqual([401, 401, 401, 401, 429, 429, 429, 429]);
    expect(state.sessions.size).toBe(0);
  });

  it('rejects expired and revoked sessions', async () => {
    const preAuth = await csrf();
    const response = await login(preAuth.token, preAuth.cookie);
    const sessionCookie = response.headers.getSetCookie().find((value) => value.startsWith('sathsec_zen_session='))!.split(';', 1)[0]!;
    const stored = [...state.sessions.values()][0]!;
    stored.expiresAt = new Date(Date.now() - 1);
    const expired = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: sessionCookie } });
    expect(expired.status).toBe(401);
    stored.expiresAt = new Date(Date.now() + 60_000);
    stored.revokedAt = new Date();
    const revoked = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: sessionCookie } });
    expect(revoked.status).toBe(401);
  });

  it('lists only valid owner sessions and returns informational labels rather than raw user-agent data', async () => {
    const preAuth = await csrf();
    const signedIn = await login(preAuth.token, preAuth.cookie);
    const sessionCookie = signedIn.headers.getSetCookie().find((value) => value.startsWith('sathsec_zen_session='))!.split(';', 1)[0]!;
    const current = [...state.sessions.values()][0]!;
    current.userAgent = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0 Safari/537.36';
    const now = new Date();
    const addSession = (key: string, values: Record<string, unknown>) => state.sessions.set(key, {
      id: crypto.randomUUID(), accountId: state.account!.id, tokenHash: 'secret-token-hash', csrfTokenHash: 'secret-csrf-hash',
      createdAt: now, lastSeenAt: now, expiresAt: new Date(now.getTime() + 60_000), absoluteExpiresAt: new Date(now.getTime() + 120_000), revokedAt: null,
      userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile Safari/537.36', ...values,
    });
    addSession('other-valid', {});
    addSession('expired', { expiresAt: new Date(now.getTime() - 1) });
    addSession('revoked', { revokedAt: now });
    addSession('other-owner', { accountId: '4bf15c9b-0bb5-4e31-b6ab-5709690d41ec' });

    const response = await fetch(`${baseUrl}/api/v1/auth/sessions`, { headers: { Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.99' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const body = await response.json() as { sessions: Array<Record<string, unknown>> };
    expect(body.sessions).toHaveLength(2);
    expect(body.sessions.find((item) => item.current)).toMatchObject({ browser: 'Chrome/Chromium', operatingSystem: 'Linux' });
    expect(body.sessions.some((item) => item.browser === 'Chrome/Chromium' && item.operatingSystem === 'Android')).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/userAgent|tokenHash|csrfTokenHash|secret-token|secret-csrf|passwordHash|203\.0\.113\.99|clientIp|ipAddress/i);
    expect(state.prisma.session.findMany.mock.calls.at(-1)?.[0]).toMatchObject({ take: 100, where: { accountId: state.account!.id, revokedAt: null } });
  });

  it('revokes only other owner sessions and prevents the individual revoke route from ending the current session', async () => {
    const preAuth = await csrf();
    const signedIn = await login(preAuth.token, preAuth.cookie);
    const body = await signedIn.json() as { csrfToken: string };
    const cookies = signedIn.headers.getSetCookie();
    const sessionCookie = cookies.find((value) => value.startsWith('sathsec_zen_session='))!.split(';', 1)[0]!;
    const csrfCookie = cookies.find((value) => value.startsWith('sathsec_zen_csrf='))!.split(';', 1)[0]!;
    const current = [...state.sessions.values()][0]!;
    const otherToken = randomToken();
    const other = { ...current, id: crypto.randomUUID(), tokenHash: sha256(otherToken), csrfTokenHash: sha256(randomToken()), revokedAt: null };
    state.sessions.set(other.tokenHash, other);
    const headers = { Origin: 'http://localhost:5174', Cookie: `${sessionCookie}; ${csrfCookie}`, 'X-CSRF-Token': body.csrfToken };

    const currentRevoke = await fetch(`${baseUrl}/api/v1/auth/sessions/${current.id}`, { method: 'DELETE', headers });
    expect(currentRevoke.status).toBe(409);
    expect(current.revokedAt).toBeNull();
    const revokeOther = await fetch(`${baseUrl}/api/v1/auth/sessions/${other.id}`, { method: 'DELETE', headers });
    expect(revokeOther.status).toBe(204);
    expect(other.revokedAt).toBeInstanceOf(Date);
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: sessionCookie } })).status).toBe(200);
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: `sathsec_zen_session=${otherToken}` } })).status).toBe(401);
    const secondOtherToken = randomToken();
    const secondOther = { ...other, id: crypto.randomUUID(), tokenHash: sha256(secondOtherToken), revokedAt: null };
    state.sessions.set(secondOther.tokenHash, secondOther);
    const bulk = await fetch(`${baseUrl}/api/v1/auth/sessions/revoke-others`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
    expect(bulk.status).toBe(200);
    expect(await bulk.json()).toEqual({ revoked: 1 });
    expect(secondOther.revokedAt).toBeInstanceOf(Date);
    expect(current.revokedAt).toBeNull();
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: sessionCookie } })).status).toBe(200);
    const badOrigin = await fetch(`${baseUrl}/api/v1/auth/sessions/${other.id}`, { method: 'DELETE', headers: { ...headers, Origin: 'https://untrusted.invalid' } });
    expect(badOrigin.status).toBe(403);
    const missingCsrf = await fetch(`${baseUrl}/api/v1/auth/sessions/revoke-others`, { method: 'POST', headers: { Origin: 'http://localhost:5174', Cookie: sessionCookie } });
    expect(missingCsrf.status).toBe(403);
  });

  it('joins successful sign-in history to safe browser labels without returning event metadata', async () => {
    const preAuth = await csrf();
    const signedIn = await login(preAuth.token, preAuth.cookie);
    const sessionCookie = signedIn.headers.getSetCookie().find((value) => value.startsWith('sathsec_zen_session='))!.split(';', 1)[0]!;
    [...state.sessions.values()][0]!.userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/132.0';
    const response = await fetch(`${baseUrl}/api/v1/auth/login-history`, { headers: { Cookie: sessionCookie } });
    expect(response.status).toBe(200);
    const result = await response.json() as { events: Array<Record<string, unknown>> };
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ eventType: 'LOGIN_SUCCEEDED', browser: 'Firefox', operatingSystem: 'Windows' });
    expect(JSON.stringify(result)).not.toMatch(/metadata|sessionId|tokenHash|csrf|passwordHash/i);
    expect(state.prisma.session.findMany.mock.calls.at(-1)?.[0]).toMatchObject({ where: { accountId: state.account!.id } });
  });

  it('returns a bounded owner-scoped login history without security-event metadata', async () => {
    const preAuth = await csrf();
    const signedIn = await login(preAuth.token, preAuth.cookie);
    const sessionCookie = signedIn.headers.getSetCookie().find((value) => value.startsWith('sathsec_zen_session='))!.split(';', 1)[0]!;
    const current = [...state.sessions.values()][0]!;
    current.userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604';
    const now = new Date();
    state.events.push(
      { id: crypto.randomUUID(), accountId: state.account!.id, eventType: 'LOGIN_FAILED', occurredAt: new Date(now.getTime() + 1000), metadata: { accountKey: 'sensitive-account-hash', ipKey: 'sensitive-ip-hash' } },
      { id: crypto.randomUUID(), accountId: state.account!.id, eventType: 'LOGIN_TEMPORARILY_RESTRICTED', occurredAt: new Date(now.getTime() + 2000), metadata: { accountKey: 'sensitive-account-hash' } },
      { id: crypto.randomUUID(), accountId: '4bf15c9b-0bb5-4e31-b6ab-5709690d41ec', eventType: 'LOGIN_FAILED', occurredAt: new Date(now.getTime() + 3000), metadata: { accountKey: 'other-owner' } },
    );

    const response = await fetch(`${baseUrl}/api/v1/auth/login-history?limit=2`, { headers: { Cookie: sessionCookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const result = await response.json() as { events: Array<Record<string, unknown>> };
    expect(result.events).toHaveLength(2);
    expect(result.events.map((event) => event.eventType)).toEqual(['LOGIN_TEMPORARILY_RESTRICTED', 'LOGIN_FAILED']);
    expect(result.events.every((event) => event.browser === 'Unknown browser' && event.operatingSystem === 'Unknown operating system')).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/metadata|accountKey|ipKey|sensitive|userAgent|tokenHash|passwordHash/i);
    expect(state.prisma.securityEvent.findMany.mock.calls.at(-1)?.[0]).toMatchObject({ take: 2, where: { accountId: state.account!.id } });
    expect((await fetch(`${baseUrl}/api/v1/auth/login-history?limit=51`, { headers: { Cookie: sessionCookie } })).status).toBe(422);
    expect((await fetch(`${baseUrl}/api/v1/auth/login-history?unexpected=1`, { headers: { Cookie: sessionCookie } })).status).toBe(422);
  });
});
