/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Server } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import argon2 from 'argon2';

const databaseUrl = process.env.DATABASE_URL ?? '';
const requiredHost = 'sathsec-zen-auth-it-db';
const requiredDatabase = 'sathsec_zen_auth_it';
const requiredUser = 'sathsec_zen_auth_it_app';
if (process.env.ZEN_AUTH_IT_APPROVED !== 'yes' || process.env.NODE_ENV !== 'test') {
  throw new Error('Auth integration tests require the explicitly approved isolated test environment.');
}
let parsedDatabaseUrl: URL;
try { parsedDatabaseUrl = new URL(databaseUrl); }
catch { throw new Error('Auth integration tests require the isolated test database URL.'); }
if (parsedDatabaseUrl.hostname !== requiredHost || parsedDatabaseUrl.pathname !== `/${requiredDatabase}` || decodeURIComponent(parsedDatabaseUrl.username) !== requiredUser) {
  throw new Error('Refusing auth integration tests: database host, name, or role is not the isolated test target.');
}

const username = 'integration-owner';
const password = 'integration passphrase 2026';
const origin = 'http://localhost:5174';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
let prisma: any;
let server: Server;
let baseUrl: string;
let privateApiUrl: string;
let privateApiAddress: string;
let isolatedDatabaseVerified = false;
let ownerService: typeof import('../../cli/owner.js');
let resetLoginRequestLimitForIntegrationTest: typeof import('../../app.js').resetLoginRequestLimitForIntegrationTest;
let hashPassword: typeof import('./security.js').hashPassword;
let verifyPassword: typeof import('./security.js').verifyPassword;

async function unusedLoopbackPort(): Promise<number> {
  const probe = createTcpServer();
  await new Promise<void>((resolvePort, rejectPort) => {
    probe.once('error', rejectPort);
    probe.listen(0, '127.0.0.1', () => resolvePort());
  });
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('Could not reserve an isolated API test port.');
  await new Promise<void>((resolveClose, rejectClose) => probe.close((error) => error ? rejectClose(error) : resolveClose()));
  return address.port;
}

beforeAll(async () => {
  process.env.LOG_LEVEL = 'error';
  process.env.TRUSTED_ORIGINS = origin;
  const database = await import('../../db/prisma.js');
  prisma = database.prisma;
  ownerService = await import('../../cli/owner.js');
  ({ hashPassword, verifyPassword } = await import('./security.js'));
  await prisma.$connect();
  const guardRows = await prisma.$queryRaw`SELECT shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()` as Array<{ marker: string | null }>;
  if (guardRows[0]?.marker !== 'sathsec-zen-auth-integration-only') {
    throw new Error('Refusing auth integration tests: isolated database marker is missing.');
  }
  isolatedDatabaseVerified = true;
  const { app, resetLoginRequestLimitForIntegrationTest: resetLimits } = await import('../../app.js');
  resetLoginRequestLimitForIntegrationTest = resetLimits;
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '0.0.0.0', () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Integration API did not bind a TCP port.');
  baseUrl = `http://127.0.0.1:${address.port}`;
  const interfaceAddress = Object.values(networkInterfaces()).flat().find((item) => item && !item.internal && item.family === 'IPv4');
  if (!interfaceAddress) throw new Error('Isolated test container has no private IPv4 interface.');
  privateApiAddress = interfaceAddress.address;
  privateApiUrl = `http://${privateApiAddress}:${address.port}`;
}, 60_000);

beforeEach(async () => {
  resetLoginRequestLimitForIntegrationTest('::ffff:127.0.0.1');
  resetLoginRequestLimitForIntegrationTest(privateApiAddress);
  await prisma.securityEvent.deleteMany();
  await prisma.loginAttempt.deleteMany();
  await prisma.account.deleteMany();
});

afterAll(async () => {
  if (prisma && isolatedDatabaseVerified) {
    await prisma.securityEvent.deleteMany();
    await prisma.loginAttempt.deleteMany();
    await prisma.account.deleteMany();
    await prisma.$disconnect();
  }
  else if (prisma) await prisma.$disconnect();
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function bootstrap(name = username, pass = password): Promise<void> {
  await ownerService.bootstrapOwner(prisma, name, await hashPassword(pass));
}

async function getCsrf(): Promise<{ token: string; cookie: string }> {
  const response = await fetch(`${baseUrl}/api/v1/auth/csrf`);
  const body = await response.json() as { csrfToken: string };
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith('sathsec_zen_csrf='))!.split(';', 1)[0]!;
  return { token: body.csrfToken, cookie };
}

async function signIn(pass = password, userAgent?: string) {
  const preAuth = await getCsrf();
  const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: preAuth.cookie, 'X-CSRF-Token': preAuth.token, ...(userAgent ? { 'User-Agent': userAgent } : {}) },
    body: JSON.stringify({ username, password: pass }),
  });
  const body = response.status === 200 ? await response.json() as { account: { id: string }; csrfToken: string } : null;
  const cookies = response.headers.getSetCookie().map((value) => value.split(';', 1)[0]).join('; ');
  return { response, body, cookies };
}

async function unsafe(path: string, cookie: string, csrf: string, body?: unknown, method = 'POST'): Promise<Response> {
  return fetch(`${baseUrl}/api/v1/auth${path}`, {
    method,
    headers: { Origin: origin, Cookie: cookie, 'X-CSRF-Token': csrf, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('isolated PostgreSQL authentication integration', () => {
  it('enforces one owner during concurrent bootstrap and persists the bootstrap event', async () => {
    const hash = await hashPassword(password);
    const attempts = await Promise.allSettled([
      ownerService.bootstrapOwner(prisma, username, hash),
      ownerService.bootstrapOwner(prisma, 'second-owner', hash),
    ]);
    expect(attempts.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((item) => item.status === 'rejected')).toHaveLength(1);
    expect(await prisma.account.count()).toBe(1);
    expect(await prisma.securityEvent.count({ where: { eventType: 'OWNER_BOOTSTRAPPED' } })).toBe(1);
  });

  it('uses the direct socket peer and ignores spoofed X-Forwarded-For', async () => {
    await bootstrap();
    const csrf = await getCsrf();
    const response = await fetch(`${privateApiUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: csrf.cookie, 'X-CSRF-Token': csrf.token, 'X-Forwarded-For': '203.0.113.99' },
      body: JSON.stringify({ username, password: 'wrong direct peer passphrase' }),
    });
    expect(response.status).toBe(401);
    const ipAttempt = await prisma.loginAttempt.findFirst({ where: { scope: 'IP' } });
    const possibleDirectPeerAddresses = [privateApiAddress, `::ffff:${privateApiAddress}`, '127.0.0.1', '::ffff:127.0.0.1', '::1'];
    expect(possibleDirectPeerAddresses.map((ip) => sha256(`ip:${ip}`))).toContain(ipAttempt.scopeKey);
    expect(ipAttempt.scopeKey).not.toBe(sha256('ip:203.0.113.99'));
  });

  it('stores persistent account and IP limits and blocks Argon2 checks during account cooldown', async () => {
    await bootstrap();
    const statuses: number[] = [];
    for (let index = 0; index < 5; index += 1) {
      const result = await signIn('wrong password for integration');
      statuses.push(result.response.status);
      if (index === 0) expect(await result.response.json()).toEqual({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' } });
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
    expect(await prisma.loginAttempt.count()).toBe(2);
    const accountLimit = await prisma.loginAttempt.findFirst({ where: { scope: 'ACCOUNT' } });
    expect(accountLimit?.restrictedUntil?.getTime()).toBeGreaterThan(Date.now());
    const originalRestriction = accountLimit!.restrictedUntil;
    await prisma.loginAttempt.deleteMany({ where: { scope: 'IP' } });
    const cooldownCsrf = await getCsrf();
    const allowedIpHeaderDoesNotBypassAccountLimit = await fetch(`${privateApiUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cooldownCsrf.cookie, 'X-CSRF-Token': cooldownCsrf.token, 'X-Forwarded-For': '203.0.113.9' },
      body: JSON.stringify({ username, password }),
    });
    expect(allowedIpHeaderDoesNotBypassAccountLimit.status).toBe(429);
    expect((await prisma.loginAttempt.findUnique({ where: { scopeKey: accountLimit!.scopeKey } })).restrictedUntil).toEqual(originalRestriction);
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.loginAttempt.count({ where: { scope: 'IP' } })).toBe(0);
    expect(await prisma.securityEvent.count({ where: { eventType: 'LOGIN_FAILED' } })).toBe(5);
  });

  it('serializes concurrent failures and persists only the threshold count', async () => {
    await bootstrap();
    const csrf = await getCsrf();
    const attempts = await Promise.all(Array.from({ length: 6 }, () => fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: csrf.cookie, 'X-CSRF-Token': csrf.token },
      body: JSON.stringify({ username, password: 'wrong concurrent phrase' }),
    })));
    expect(attempts.map((response) => response.status).sort()).toEqual([401, 401, 401, 401, 429, 429]);
    const accountLimit = await prisma.loginAttempt.findFirst({ where: { scope: 'ACCOUNT' } });
    expect(accountLimit?.failureCount).toBe(5);
    expect(await prisma.session.count()).toBe(0);
  });

  it('enforces a persistent IP restriction across otherwise distinct usernames', async () => {
    await bootstrap();
    const statuses: number[] = [];
    for (let index = 0; index < 5; index += 1) {
      const csrf = await getCsrf();
      const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: csrf.cookie, 'X-CSRF-Token': csrf.token },
        body: JSON.stringify({ username: `unknown-${index}`, password: 'wrong distinct username passphrase' }),
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
    const ipAttempt = await prisma.loginAttempt.findFirst({ where: { scope: 'IP' } });
    expect(ipAttempt?.restrictedUntil?.getTime()).toBeGreaterThan(Date.now());
    expect(await prisma.loginAttempt.count({ where: { scope: 'ACCOUNT' } })).toBe(5);
    expect((await signIn()).response.status).toBe(429);
    expect(await prisma.session.count()).toBe(0);
  });

  it('creates a hashed-token session, expires idle/absolute sessions, and enforces absolute caps', async () => {
    await bootstrap();
    const signedIn = await signIn();
    expect(signedIn.response.status).toBe(200);
    expect(JSON.stringify(signedIn.body)).not.toMatch(/tokenHash|passwordHash|session_token/);
    const rawToken = signedIn.cookies.match(/sathsec_zen_session=([^;]+)/)?.[1];
    expect(rawToken).toBeTruthy();
    const session = await prisma.session.findFirst();
    expect(session.tokenHash).toBe(sha256(rawToken!));
    expect(session.tokenHash).not.toBe(rawToken);
    expect(session.absoluteExpiresAt.getTime() - session.createdAt.getTime()).toBe(7 * 24 * 60 * 60 * 1000);

    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(Date.now() - 11 * 60_000), expiresAt: new Date(Date.now() + 10 * 60_000) } });
    const { body } = signedIn;
    const me = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: signedIn.cookies } });
    expect(me.status).toBe(200);
    const extended = await prisma.session.findUnique({ where: { id: session.id } });
    expect(extended.absoluteExpiresAt).toEqual(session.absoluteExpiresAt);
    expect(extended.expiresAt.getTime()).toBeLessThanOrEqual(extended.absoluteExpiresAt.getTime());
    expect(body?.account.id).toBe(session.accountId);

    await prisma.session.update({ where: { id: session.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: signedIn.cookies } })).status).toBe(401);
    await prisma.session.update({ where: { id: session.id }, data: {
      createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000),
      expiresAt: new Date(Date.now() - 2), absoluteExpiresAt: new Date(Date.now() - 1),
    } });
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: signedIn.cookies } })).status).toBe(401);
  });

  it('revokes other sessions and logs out the current session', async () => {
    await bootstrap();
    const first = await signIn();
    const second = await signIn();
    const firstSession = await prisma.session.findFirst({ where: { tokenHash: sha256(first.cookies.match(/sathsec_zen_session=([^;]+)/)![1]!) } });
    const secondCsrf = second.body!.csrfToken;
    const revoke = await unsafe('/sessions/revoke-others', second.cookies, secondCsrf);
    expect(revoke.status).toBe(200);
    expect((await prisma.session.findUnique({ where: { id: firstSession.id } })).revokedAt).toBeInstanceOf(Date);
    const logout = await unsafe('/logout', second.cookies, secondCsrf);
    expect(logout.status).toBe(204);
    const sessions = await prisma.session.findMany();
    expect(sessions.every((session: { revokedAt: Date | null }) => session.revokedAt instanceof Date)).toBe(true);
    expect(await prisma.securityEvent.count({ where: { eventType: 'LOGOUT' } })).toBe(1);
  });

  it('changes passwords transactionally, revokes sessions, and persists recovery events', async () => {
    await bootstrap();
    const signedIn = await signIn();
    const changed = await unsafe('/password/change', signedIn.cookies, signedIn.body!.csrfToken, {
      currentPassword: password, newPassword: 'new integration phrase 2026', confirmPassword: 'new integration phrase 2026',
    });
    expect(changed.status).toBe(204);
    let account = await prisma.account.findUnique({ where: { username } });
    expect(await verifyPassword(account.passwordHash, 'new integration phrase 2026')).toBe(true);
    expect((await prisma.session.findMany()).every((session: { revokedAt: Date | null }) => session.revokedAt instanceof Date)).toBe(true);

    const activeAfterChange = await signIn('new integration phrase 2026');
    expect(activeAfterChange.response.status).toBe(200);
    await prisma.loginAttempt.create({ data: { scope: 'ACCOUNT', scopeKey: sha256('account:integration-owner'), failureCount: 5, windowStartedAt: new Date(), restrictedUntil: new Date(Date.now() + 60_000) } });
    await ownerService.recoverOwnerPassword(prisma, username, await hashPassword('recovered integration phrase'));
    account = await prisma.account.findUnique({ where: { username } });
    expect(await verifyPassword(account.passwordHash, 'recovered integration phrase')).toBe(true);
    expect(await prisma.loginAttempt.count()).toBe(0);
    expect((await prisma.session.findMany()).every((session: { revokedAt: Date | null }) => session.revokedAt instanceof Date)).toBe(true);
    expect(await prisma.securityEvent.count({ where: { eventType: 'PASSWORD_CHANGED' } })).toBe(1);
    expect(await prisma.securityEvent.count({ where: { eventType: 'PASSWORD_RECOVERED_CLI' } })).toBe(1);
  });

  it('upgrades an older Argon2id hash after a successful login', async () => {
    await bootstrap();
    const legacyHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 8_192, timeCost: 1, parallelism: 1 });
    await prisma.account.update({ where: { username }, data: { passwordHash: legacyHash } });
    expect((await signIn()).response.status).toBe(200);
    const upgradedHash = (await prisma.account.findUnique({ where: { username } })).passwordHash;
    expect(upgradedHash).not.toBe(legacyHash);
    expect(upgradedHash).toContain('m=19456,t=2,p=1');
  });

  it('keeps the account restriction in PostgreSQL across an API process restart and expires it without extending it', async () => {
    await bootstrap();
    for (let index = 0; index < 5; index += 1) await signIn('wrong restart restriction passphrase');
    const accountKey = sha256(`account:${username}`);
    const restricted = await prisma.loginAttempt.findUnique({ where: { scopeKey: accountKey } });
    expect(restricted.restrictedUntil).toBeInstanceOf(Date);
    const port = await unusedLoopbackPort();
    const isolatedStorage = await mkdtemp(join(tmpdir(), 'sathsec-zen-auth-restart-'));
    const restarted = spawn(process.execPath, [resolve(process.cwd(), 'dist/server.js')], {
      env: { ...process.env, NODE_ENV: 'test', API_PORT: String(port), LOG_LEVEL: 'silent', LOGIN_REQUESTS_PER_MINUTE: '200', KNOWLEDGE_STORAGE_DIR: isolatedStorage },
      stdio: 'ignore',
    });
    try {
      let ready = false;
      for (let attempt = 0; attempt < 150; attempt += 1) {
        if (restarted.exitCode !== null) break;
        try {
          ready = (await fetch(`http://127.0.0.1:${port}/api/v1/health/live`)).status === 200;
          if (ready) break;
        } catch { /* Wait for the isolated child API to bind. */ }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
      }
      expect(ready).toBe(true);
      const preAuth = await fetch(`http://127.0.0.1:${port}/api/v1/auth/csrf`);
      const csrfBody = await preAuth.json() as { csrfToken: string };
      const csrfCookie = preAuth.headers.getSetCookie().find((value) => value.startsWith('sathsec_zen_csrf='))!.split(';', 1)[0]!;
      const denied = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: csrfCookie, 'X-CSRF-Token': csrfBody.csrfToken },
        body: JSON.stringify({ username, password }),
      });
      expect(denied.status).toBe(429);
      expect((await prisma.loginAttempt.findUnique({ where: { scopeKey: accountKey } })).restrictedUntil).toEqual(restricted.restrictedUntil);
    } finally {
      restarted.kill('SIGTERM');
      if (restarted.exitCode === null) await once(restarted, 'exit');
      await rm(isolatedStorage, { recursive: true, force: true });
    }
    await prisma.loginAttempt.update({ where: { scopeKey: accountKey }, data: { restrictedUntil: new Date(Date.now() - 1) } });
    await prisma.loginAttempt.updateMany({ where: { scope: 'IP' }, data: { restrictedUntil: new Date(Date.now() - 1) } });
    expect((await signIn(password)).response.status).toBe(200);
  });

  it('supports simultaneous sessions, individual revocation and revoke-all', async () => {
    await bootstrap();
    const sessions = [await signIn(), await signIn(), await signIn()];
    expect(sessions.every((item) => item.response.status === 200)).toBe(true);
    const ids = await prisma.session.findMany({ select: { id: true } });
    expect(ids).toHaveLength(3);
    const current = sessions[0]!;
    const csrf = current.body!.csrfToken;
    expect((await unsafe(`/sessions/${ids[1]!.id}`, current.cookies, csrf, undefined, 'DELETE')).status).toBe(204);
    expect((await prisma.session.findUnique({ where: { id: ids[1]!.id } })).revokedAt).toBeInstanceOf(Date);
    expect((await unsafe('/sessions/revoke-all', current.cookies, csrf)).status).toBe(200);
    expect((await prisma.session.findMany()).every((item: { revokedAt: Date | null }) => item.revokedAt instanceof Date)).toBe(true);
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: current.cookies } })).status).toBe(401);
  });

  it('lists only valid owner sessions with current-session context and safely revokes other sessions', async () => {
    await bootstrap();
    const current = await signIn(password, 'Mozilla/5.0 (X11; Linux x86_64) Firefox/132.0');
    const other = await signIn(password, 'Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile Safari/537.36');
    const currentToken = current.cookies.split('; ').find((cookie) => cookie.startsWith('sathsec_zen_session='))!.split('=', 2)[1]!;
    const otherToken = other.cookies.split('; ').find((cookie) => cookie.startsWith('sathsec_zen_session='))!.split('=', 2)[1]!;
    const currentRow = await prisma.session.findUnique({ where: { tokenHash: sha256(currentToken) } });
    const otherRow = await prisma.session.findUnique({ where: { tokenHash: sha256(otherToken) } });
    const owner = await prisma.account.findUnique({ where: { username } });
    const past = new Date(Date.now() - 60_000);
    const future = new Date(Date.now() + 60_000);
    await prisma.session.createMany({ data: [
      { accountId: owner.id, tokenHash: sha256('expired-session-fixture'), csrfTokenHash: sha256('expired-csrf-fixture'), createdAt: past, expiresAt: past, absoluteExpiresAt: future, userAgent: 'must not be shown' },
      { accountId: owner.id, tokenHash: sha256('revoked-session-fixture'), csrfTokenHash: sha256('revoked-csrf-fixture'), createdAt: past, expiresAt: future, absoluteExpiresAt: future, revokedAt: past, userAgent: 'must not be shown' },
    ] });

    const listed = await fetch(`${baseUrl}/api/v1/auth/sessions`, { headers: { Cookie: current.cookies, 'X-Forwarded-For': '203.0.113.99' } });
    expect(listed.status).toBe(200);
    expect(listed.headers.get('cache-control')).toContain('no-store');
    const listing = await listed.json() as { sessions: Array<Record<string, unknown>> };
    expect(listing.sessions).toHaveLength(2);
    expect(listing.sessions.filter((session) => session.current)).toHaveLength(1);
    expect(listing.sessions.find((session) => session.current)).toMatchObject({ id: currentRow.id, browser: 'Firefox', operatingSystem: 'Linux' });
    expect(listing.sessions.find((session) => session.id === otherRow.id)).toMatchObject({ browser: 'Chrome/Chromium', operatingSystem: 'Android', current: false });
    expect(JSON.stringify(listing)).not.toMatch(/userAgent|tokenHash|csrfTokenHash|must not be shown|203\.0\.113\.99/i);

    const currentCsrf = current.body!.csrfToken;
    const currentDelete = await unsafe(`/sessions/${currentRow.id}`, current.cookies, currentCsrf, undefined, 'DELETE');
    expect(currentDelete.status).toBe(409);
    const concurrentDeletes = await Promise.all([
      unsafe(`/sessions/${otherRow.id}`, current.cookies, currentCsrf, undefined, 'DELETE'),
      unsafe(`/sessions/${otherRow.id}`, current.cookies, currentCsrf, undefined, 'DELETE'),
    ]);
    expect(concurrentDeletes.map((response) => response.status)).toEqual([204, 204]);
    expect(await prisma.securityEvent.count({ where: { eventType: 'SESSION_REVOKED' } })).toBe(1);
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: other.cookies } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: current.cookies } })).status).toBe(200);

    const additional = await signIn();
    const bulk = await unsafe('/sessions/revoke-others', current.cookies, currentCsrf);
    expect(bulk.status).toBe(200);
    expect(await bulk.json()).toEqual({ revoked: 1 });
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: additional.cookies } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: current.cookies } })).status).toBe(200);
    expect(await prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: new Date() }, absoluteExpiresAt: { gt: new Date() } } })).toBe(1);
  });

  it('returns bounded owner-attributed login history without raw user-agent or event metadata', async () => {
    await bootstrap();
    const signedIn = await signIn(password, 'Mozilla/5.0 (X11; Linux x86_64) Firefox/132.0');
    await signIn('wrong password for login history');
    const unknownCsrf = await getCsrf();
    const unknownAccountLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: unknownCsrf.cookie, 'X-CSRF-Token': unknownCsrf.token },
      body: JSON.stringify({ username: 'unknown-integration-account', password: 'unknown account passphrase' }),
    });
    expect(unknownAccountLogin.status).toBe(401);

    const response = await fetch(`${baseUrl}/api/v1/auth/login-history?limit=10`, { headers: { Cookie: signedIn.cookies } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const result = await response.json() as { events: Array<Record<string, unknown>> };
    expect(result.events.map((event) => event.eventType)).toEqual(['LOGIN_FAILED', 'LOGIN_SUCCEEDED']);
    expect(result.events[0]).toMatchObject({ browser: 'Unknown browser', operatingSystem: 'Unknown operating system' });
    expect(result.events[1]).toMatchObject({ browser: 'Firefox', operatingSystem: 'Linux' });
    expect(result.events.every((event) => typeof event.occurredAt === 'string')).toBe(true);
    expect(new Date(result.events[0]!.occurredAt as string).getTime()).toBeGreaterThanOrEqual(new Date(result.events[1]!.occurredAt as string).getTime());
    expect(JSON.stringify(result)).not.toMatch(/metadata|sessionId|userAgent|tokenHash|csrfTokenHash|passwordHash|unknown-integration-account|unknown account passphrase|accountKey|ipKey/i);
    expect(await prisma.securityEvent.count({ where: { accountId: null, eventType: 'LOGIN_FAILED' } })).toBe(1);
    const bounded = await fetch(`${baseUrl}/api/v1/auth/login-history?limit=1`, { headers: { Cookie: signedIn.cookies } });
    expect((await bounded.json() as { events: unknown[] }).events).toHaveLength(1);
    expect((await fetch(`${baseUrl}/api/v1/auth/login-history?limit=51`, { headers: { Cookie: signedIn.cookies } })).status).toBe(422);
  });

  it('rejects malformed cookies and unauthenticated personal endpoints without exposing details', async () => {
    const me = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: 'sathsec_zen_session=malformed' } });
    const sessions = await fetch(`${baseUrl}/api/v1/auth/sessions`);
    const password = await fetch(`${baseUrl}/api/v1/auth/password/change`, { method: 'POST', headers: { Origin: origin } });
    expect(me.status).toBe(401);
    expect(sessions.status).toBe(401);
    expect(password.status).toBe(401);
    expect(await prisma.account.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);
    expect(me.headers.get('cache-control')).toContain('no-store');
    expect(JSON.stringify(await me.json())).not.toMatch(/token|hash|stack/i);
  });

  it('denies the runtime role access to Prisma migration metadata and schema changes', async () => {
    const privileges = await prisma.$queryRaw`SELECT
      has_table_privilege(current_user, '_prisma_migrations', 'SELECT') AS migration_read,
      has_table_privilege(current_user, '_prisma_migrations', 'INSERT') AS migration_write,
      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
      pg_has_role(current_user, 'sathsec_zen_auth_it_migrator', 'MEMBER') AS is_migrator` as Array<{
        migration_read: boolean; migration_write: boolean; schema_create: boolean; is_migrator: boolean;
      }>;
    expect(privileges[0]).toEqual({ migration_read: false, migration_write: false, schema_create: false, is_migrator: false });
  });

  it('rejects missing Origin, untrusted Origin, and missing CSRF before mutation', async () => {
    await bootstrap();
    const origins: Array<Record<string, string>> = [{}, { Origin: 'https://untrusted.example' }, { Origin: origin }];
    for (const headers of origins) {
      const response = await fetch(`${baseUrl}/api/v1/auth/logout`, { method: 'POST', headers });
      expect(response.status).toBe(403);
    }
    const loginCsrf = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    expect(loginCsrf.status).toBe(403);
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.securityEvent.count({ where: { eventType: 'LOGOUT' } })).toBe(0);
  });

  it('enforces database constraints and rolls back partial transactions', async () => {
    await expect(prisma.$transaction(async (tx: any) => {
      await tx.account.create({ data: { singletonKey: 1, username, displayName: username, passwordHash: await hashPassword(password) } });
      throw new Error('forced rollback');
    })).rejects.toThrow('forced rollback');
    expect(await prisma.account.count()).toBe(0);

    await bootstrap();
    await expect(prisma.account.create({ data: { singletonKey: 2, username: 'second-owner', displayName: 'Second', passwordHash: await hashPassword(password) } })).rejects.toBeDefined();
    const owner = await prisma.account.findUnique({ where: { username } });
    await expect(prisma.session.create({ data: {
      accountId: owner.id, tokenHash: sha256('invalid-session'), csrfTokenHash: sha256('invalid-csrf'),
      createdAt: new Date(), expiresAt: new Date(Date.now() + 2 * 86_400_000), absoluteExpiresAt: new Date(Date.now() + 86_400_000),
    } })).rejects.toBeDefined();
    await expect(prisma.loginAttempt.create({ data: {
      scope: 'IP', scopeKey: sha256('invalid-failure-count'), failureCount: -1, windowStartedAt: new Date(),
    } })).rejects.toBeDefined();
  });
});
