import { randomBytes } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { parseCookie } from 'cookie';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { validateBody } from '../../middleware/validate.js';
import { authenticate, optionalAuthenticate, validateCsrf, validateOrigin } from './middleware.js';
import { clearAuthCookies, setCsrfCookie, setSessionCookie } from './cookies.js';
import { isLoginRestricted, lockLoginScopes, loginScopeKeys, passwordWork, recordFailedLogin } from './login-protection.js';
import { ABSOLUTE_LIFETIME_MS, constantTimeStringEqual, CSRF_COOKIE, IDLE_TIMEOUT_MS, PASSWORD_OPTIONS, randomToken, SESSION_COOKIE, sha256, validatePassword, verifyPassword, passwordNeedsRehash } from './security.js';
import { userAgentLabels } from './user-agent.js';

export const authRouter = Router();

// Authentication responses can contain CSRF material or account/session data.
// Keep them out of browser and intermediary caches, including error responses.
authRouter.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  response.set('Pragma', 'no-cache');
  next();
});

const loginSchema = z.object({
  username: z.string().min(3).max(80).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  password: z.string().min(1).max(1024),
}).strict();
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(1).max(1024),
  confirmPassword: z.string().min(1).max(1024),
}).strict();
const idSchema = z.string().uuid();
const loginHistoryQuerySchema = z.object({
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(50)).optional(),
}).strict();

const dummyHash = argon2.hash(randomBytes(32).toString('base64'), PASSWORD_OPTIONS);
const originAndCsrf: RequestHandler[] = [validateOrigin, validateCsrf];
const protectedUnsafe: RequestHandler[] = [validateOrigin, authenticate, validateCsrf];

function accountResponse(account: { id: string; username: string; displayName: string }) {
  return { id: account.id, username: account.username, displayName: account.displayName };
}

function requestIp(request: Parameters<RequestHandler>[0]): string {
  return request.socket.remoteAddress ?? 'unknown';
}

function safeUserAgent(request: Parameters<RequestHandler>[0]): string | null {
  const value = request.get('user-agent');
  return value ? Array.from(value).filter((character) => {
    const point = character.codePointAt(0) ?? 0;
    return point >= 32 && point !== 127;
  }).join('').slice(0, 500) : null;
}

authRouter.get('/csrf', async (request, response, next) => {
  try {
    const cookies = parseCookie(request.headers.cookie ?? '');
    const sessionToken = cookies[SESSION_COOKIE];
    const existingCsrf = cookies[CSRF_COOKIE];
    if (sessionToken && /^[A-Za-z0-9_-]{43}$/.test(sessionToken)) {
      const session = await prisma.session.findUnique({ where: { tokenHash: sha256(sessionToken) }, include: { account: true } });
      const now = new Date();
      if (session && !session.revokedAt && session.expiresAt > now && session.absoluteExpiresAt > now && session.account.singletonKey === 1) {
        if (existingCsrf && /^[A-Za-z0-9_-]{43}$/.test(existingCsrf) && constantTimeStringEqual(sha256(existingCsrf), session.csrfTokenHash)) {
          response.json({ csrfToken: existingCsrf });
          return;
        }
        const csrfToken = randomToken();
        await prisma.session.updateMany({ where: { id: session.id, revokedAt: null, absoluteExpiresAt: { gt: now } }, data: { csrfTokenHash: sha256(csrfToken) } });
        setCsrfCookie(response, csrfToken);
        response.json({ csrfToken });
        return;
      }
    }
    if (existingCsrf && /^[A-Za-z0-9_-]{43}$/.test(existingCsrf)) {
      response.json({ csrfToken: existingCsrf });
      return;
    }
    const csrfToken = randomToken();
    setCsrfCookie(response, csrfToken);
    response.json({ csrfToken });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/login', ...originAndCsrf, validateBody(loginSchema), async (request, response, next) => {
  try {
    const username = request.body.username.trim().toLocaleLowerCase('en-US');
    const password = request.body.password as string;
    if (Buffer.byteLength(password, 'utf8') > 1024) throw new HttpError(422, 'VALIDATION_ERROR', 'Password input is too large.');
    const ip = requestIp(request);
    const now = new Date();
    const absoluteExpiresAt = new Date(now.getTime() + ABSOLUTE_LIFETIME_MS);
    const expiresAt = new Date(Math.min(now.getTime() + IDLE_TIMEOUT_MS, absoluteExpiresAt.getTime()));
    const token = randomToken();
    const csrfToken = randomToken();
    const keys = loginScopeKeys(username, ip);
    const outcome = await prisma.$transaction(async (tx) => {
      await lockLoginScopes(tx, keys);
      if (await isLoginRestricted(keys, now, tx)) return { kind: 'restricted' as const };
      const account = await tx.account.findUnique({ where: { username } });
      const verified = await passwordWork.run(async () => {
        const hash = account?.passwordHash ?? await dummyHash;
        return verifyPassword(hash, password);
      });
      if (verified === null) return { kind: 'busy' as const };
      if (!account || !verified || account.singletonKey !== 1) {
        const restricted = await recordFailedLogin(tx, username, ip, account?.id ?? null, now);
        return { kind: restricted ? 'restricted' as const : 'invalid' as const };
      }
      if (passwordNeedsRehash(account.passwordHash)) {
        const hash = await passwordWork.run(() => argon2.hash(password, PASSWORD_OPTIONS));
        if (!hash) return { kind: 'busy' as const };
        await tx.account.update({ where: { id: account.id }, data: { passwordHash: hash } });
      }
      await tx.loginAttempt.deleteMany({ where: { scopeKey: { in: keys } } });
      const created = await tx.session.create({ data: {
        accountId: account.id,
        tokenHash: sha256(token),
        csrfTokenHash: sha256(csrfToken),
        createdAt: now,
        lastSeenAt: now,
        expiresAt,
        absoluteExpiresAt,
        userAgent: safeUserAgent(request),
      } });
      await tx.securityEvent.create({ data: { accountId: account.id, eventType: 'LOGIN_SUCCEEDED', metadata: { sessionId: created.id } } });
      return { kind: 'success' as const, account, session: created };
    });
    if (outcome.kind !== 'success') {
      const throttled = outcome.kind === 'restricted' || outcome.kind === 'busy';
      response.status(throttled ? 429 : 401).json({ error: {
        code: throttled ? 'LOGIN_THROTTLED' : 'INVALID_CREDENTIALS',
        message: throttled ? 'Too many sign-in attempts. Try again later.' : 'Invalid username or password.',
      } });
      return;
    }
    setSessionCookie(response, token, outcome.session.absoluteExpiresAt);
    setCsrfCookie(response, csrfToken);
    response.json({ account: accountResponse(outcome.account), csrfToken });
  } catch (error) {
    next(error);
  }
});

authRouter.get('/me', authenticate, (request, response) => {
  response.json({ account: { id: request.auth!.accountId, username: request.auth!.username } });
});

authRouter.post('/logout', validateOrigin, optionalAuthenticate, validateCsrf, async (request, response, next) => {
  try {
    const now = new Date();
    if (request.auth) {
      await prisma.$transaction([
        prisma.session.updateMany({ where: { id: request.auth.session.id, revokedAt: null }, data: { revokedAt: now } }),
        prisma.securityEvent.create({ data: { accountId: request.auth.accountId, eventType: 'LOGOUT', metadata: { sessionId: request.auth.session.id } } }),
      ]);
    }
    clearAuthCookies(response);
    response.status(204).end();
  } catch (error) { next(error); }
});

authRouter.post('/password/change', ...protectedUnsafe, validateBody(changePasswordSchema), async (request, response, next) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = request.body as z.infer<typeof changePasswordSchema>;
    validatePassword(newPassword);
    if (newPassword !== confirmPassword) throw new HttpError(422, 'VALIDATION_ERROR', 'New password confirmation does not match.');
    const account = await prisma.account.findUnique({ where: { id: request.auth!.accountId } });
    if (!account) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    const currentValid = await passwordWork.run(() => verifyPassword(account.passwordHash, currentPassword));
    if (!currentValid) throw new HttpError(403, 'CURRENT_PASSWORD_INVALID', 'Current password is incorrect.');
    const nextHash = await passwordWork.run(() => argon2.hash(newPassword, PASSWORD_OPTIONS));
    if (!nextHash) throw new HttpError(429, 'PASSWORD_WORK_BUSY', 'Password service is busy. Try again shortly.');
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.account.update({ where: { id: account.id }, data: { passwordHash: nextHash } });
      await tx.session.updateMany({ where: { accountId: account.id, revokedAt: null }, data: { revokedAt: now } });
      await tx.securityEvent.create({ data: { accountId: account.id, eventType: 'PASSWORD_CHANGED' } });
    });
    clearAuthCookies(response);
    response.status(204).end();
  } catch (error) { next(error); }
});

authRouter.get('/sessions', authenticate, async (request, response, next) => {
  try {
    const now = new Date();
    const sessions = await prisma.session.findMany({
      where: { accountId: request.auth!.accountId, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, absoluteExpiresAt: true, userAgent: true },
      take: 100,
    });
    response.json({ sessions: sessions.map(({ userAgent, ...session }) => ({
      ...session,
      ...userAgentLabels(userAgent),
      current: session.id === request.auth!.session.id,
    })) });
  } catch (error) { next(error); }
});

authRouter.get('/login-history', authenticate, async (request, response, next) => {
  try {
    const query = loginHistoryQuerySchema.safeParse(request.query);
    if (!query.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Login history limit is invalid.');
    const events = await prisma.securityEvent.findMany({
      where: {
        accountId: request.auth!.accountId,
        eventType: { in: ['LOGIN_SUCCEEDED', 'LOGIN_FAILED', 'LOGIN_TEMPORARILY_RESTRICTED'] },
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: query.data.limit ?? 20,
      select: { id: true, eventType: true, occurredAt: true, metadata: true },
    });
    const sessionIds = events.flatMap((event) => {
      if (event.eventType !== 'LOGIN_SUCCEEDED' || !event.metadata || typeof event.metadata !== 'object' || Array.isArray(event.metadata)) return [];
      const sessionId = (event.metadata as { sessionId?: unknown }).sessionId;
      return typeof sessionId === 'string' && z.string().uuid().safeParse(sessionId).success ? [sessionId] : [];
    });
    const sessions = sessionIds.length ? await prisma.session.findMany({
      where: { accountId: request.auth!.accountId, id: { in: sessionIds } },
      select: { id: true, userAgent: true },
      take: 50,
    }) : [];
    const labelsBySession = new Map(sessions.map((session) => [session.id, userAgentLabels(session.userAgent)]));
    response.json({ events: events.map((event) => {
      const metadata = event.metadata && typeof event.metadata === 'object' && !Array.isArray(event.metadata)
        ? event.metadata as { sessionId?: unknown }
        : null;
      const labels = typeof metadata?.sessionId === 'string' ? labelsBySession.get(metadata.sessionId) : undefined;
      return {
        id: event.id,
        eventType: event.eventType,
        occurredAt: event.occurredAt,
        browser: labels?.browser ?? 'Unknown browser',
        operatingSystem: labels?.operatingSystem ?? 'Unknown operating system',
      };
    }) });
  } catch (error) { next(error); }
});

authRouter.delete('/sessions/:id', ...protectedUnsafe, async (request, response, next) => {
  try {
    const parsed = idSchema.safeParse(request.params.id);
    if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Session id is invalid.');
    if (parsed.data === request.auth!.session.id) throw new HttpError(409, 'CURRENT_SESSION', 'Use Sign out to end the current session.');
    const now = new Date();
    const result = await prisma.session.updateMany({ where: { id: parsed.data, accountId: request.auth!.accountId, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } }, data: { revokedAt: now } });
    if (result.count) await prisma.securityEvent.create({ data: { accountId: request.auth!.accountId, eventType: 'SESSION_REVOKED', metadata: { sessionId: parsed.data } } });
    response.status(204).end();
  } catch (error) { next(error); }
});

authRouter.post('/sessions/revoke-others', ...protectedUnsafe, async (request, response, next) => {
  try {
    const now = new Date();
    const result = await prisma.session.updateMany({ where: { accountId: request.auth!.accountId, id: { not: request.auth!.session.id }, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } }, data: { revokedAt: now } });
    await prisma.securityEvent.create({ data: { accountId: request.auth!.accountId, eventType: 'SESSIONS_REVOKED_OTHERS', metadata: { count: result.count } } });
    response.json({ revoked: result.count });
  } catch (error) { next(error); }
});

authRouter.post('/sessions/revoke-all', ...protectedUnsafe, async (request, response, next) => {
  try {
    const now = new Date();
    const result = await prisma.session.updateMany({ where: { accountId: request.auth!.accountId, revokedAt: null }, data: { revokedAt: now } });
    await prisma.securityEvent.create({ data: { accountId: request.auth!.accountId, eventType: 'SESSIONS_REVOKED_ALL', metadata: { count: result.count } } });
    clearAuthCookies(response);
    response.json({ revoked: result.count });
  } catch (error) { next(error); }
});
