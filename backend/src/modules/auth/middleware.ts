import { parseCookie } from 'cookie';
import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { constantTimeStringEqual, CSRF_COOKIE, IDLE_TIMEOUT_MS, SESSION_COOKIE, sha256 } from './security.js';

export const optionalAuthenticate: RequestHandler = async (request, _response, next) => {
  try {
    const token = parseCookie(request.headers.cookie ?? '')[SESSION_COOKIE];
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) { next(); return; }
    const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { account: true } });
    const now = new Date();
    if (!session || session.revokedAt || session.expiresAt <= now || session.absoluteExpiresAt <= now || session.account.singletonKey !== 1) {
      next();
      return;
    }
    if (session.lastSeenAt && now.getTime() - session.lastSeenAt.getTime() >= IDLE_TIMEOUT_MS) {
      await prisma.session.update({ where: { id: session.id }, data: { revokedAt: now } });
      next();
      return;
    }
    if (!session.lastSeenAt || now.getTime() - session.lastSeenAt.getTime() >= 10 * 60 * 1000) {
      const expiresAt = new Date(Math.min(now.getTime() + IDLE_TIMEOUT_MS, session.absoluteExpiresAt.getTime()));
      await prisma.session.updateMany({
        where: { id: session.id, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } },
        data: { lastSeenAt: now, expiresAt },
      });
      session.lastSeenAt = now;
      session.expiresAt = expiresAt;
    }
    request.auth = { accountId: session.accountId, username: session.account.username, session };
    next();
  } catch (error) {
    next(error);
  }
};

export const authenticate: RequestHandler = (request, response, next) => {
  optionalAuthenticate(request, response, (error?: unknown) => {
    if (error) { next(error); return; }
    if (!request.auth) { next(new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.')); return; }
    next();
  });
};

export const validateOrigin: RequestHandler = (request, _response, next) => {
  const origin = request.get('origin');
  if (!origin || !/^(https?):\/\//.test(origin) || !env.trustedOrigins.has(origin)) {
    next(new HttpError(403, 'ORIGIN_REJECTED', 'Request origin is not allowed.'));
    return;
  }
  if (request.get('sec-fetch-site') === 'cross-site') {
    next(new HttpError(403, 'ORIGIN_REJECTED', 'Request origin is not allowed.'));
    return;
  }
  next();
};

export const validateCsrf: RequestHandler = async (request, _response, next) => {
  try {
    const csrfCookie = parseCookie(request.headers.cookie ?? '')[CSRF_COOKIE];
    const csrfHeader = request.get('x-csrf-token');
    if (!csrfCookie || !csrfHeader || !/^[A-Za-z0-9_-]{43}$/.test(csrfHeader) || !constantTimeStringEqual(csrfCookie, csrfHeader)) {
      throw new HttpError(403, 'CSRF_REJECTED', 'Request verification failed. Refresh the page and try again.');
    }
    if (request.auth && !constantTimeStringEqual(sha256(csrfHeader), request.auth.session.csrfTokenHash)) {
      throw new HttpError(403, 'CSRF_REJECTED', 'Request verification failed. Refresh the page and try again.');
    }
    next();
  } catch (error) {
    next(error);
  }
};
