import type { Response } from 'express';
import { stringifySetCookie } from 'cookie';
import { env } from '../../config/env.js';
import { ABSOLUTE_LIFETIME_MS, CSRF_COOKIE, SESSION_COOKIE } from './security.js';

function appendCookie(response: Response, value: string): void {
  response.append('Set-Cookie', value);
}

export function setSessionCookie(response: Response, token: string, absoluteExpiresAt: Date): void {
  const maxAge = Math.max(0, Math.floor((absoluteExpiresAt.getTime() - Date.now()) / 1000));
  appendCookie(response, stringifySetCookie({ name: SESSION_COOKIE, value: token,
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'lax',
    path: '/',
    expires: absoluteExpiresAt,
    maxAge: Math.min(maxAge, Math.floor(ABSOLUTE_LIFETIME_MS / 1000)),
  }));
}

export function setCsrfCookie(response: Response, token: string): void {
  appendCookie(response, stringifySetCookie({ name: CSRF_COOKIE, value: token,
    httpOnly: false,
    secure: env.cookieSecure,
    sameSite: 'strict',
    path: '/',
    maxAge: Math.floor(ABSOLUTE_LIFETIME_MS / 1000),
  }));
}

export function clearAuthCookies(response: Response): void {
  for (const name of [SESSION_COOKIE, CSRF_COOKIE]) {
    appendCookie(response, stringifySetCookie({ name, value: '',
      httpOnly: name === SESSION_COOKIE,
      secure: env.cookieSecure,
      sameSite: name === SESSION_COOKIE ? 'lax' : 'strict',
      path: '/',
      expires: new Date(0),
      maxAge: 0,
    }));
  }
}
