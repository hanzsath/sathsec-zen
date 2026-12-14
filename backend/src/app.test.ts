import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';

let server: Server;
let baseUrl: string;
let disconnect: (() => Promise<void>) | undefined;

beforeAll(async () => {
  process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:55432/test';
  process.env.DIRECT_URL ??= 'postgresql://test:test@127.0.0.1:55432/test';
  process.env.NODE_ENV = 'test';
  const { app } = await import('./app.js');
  const { disconnectDatabase } = await import('./db/prisma.js');
  disconnect = disconnectDatabase;
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await disconnect?.();
});

describe('API foundation', () => {
  it('serves liveness without requiring database connectivity', async () => {
    const response = await fetch(`${baseUrl}/api/v1/health/live`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('strict-transport-security')).toBeNull();
  });

  it('requires authentication before unmatched personal API routes', async () => {
    const response = await fetch(`${baseUrl}/api/v1/missing`);
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('pragma')).toBe('no-cache');
    expect(await response.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
  });

  it('protects Training library reads and keeps the response private without a database connection', async () => {
    const response = await fetch(`${baseUrl}/api/v1/training/exercises`);
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
  });

  it('protects Knowledge articles and keeps the response private without a database connection', async () => {
    const response = await fetch(`${baseUrl}/api/v1/knowledge/articles`);
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toMatch(/no-store/);
    expect(await response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
  });

  it('protects dashboard summaries and marks the response private before any database read', async () => {
    const response = await fetch(`${baseUrl}/api/v1/dashboard/summary`);
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('pragma')).toBe('no-cache');
    expect(await response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
  });

  it('issues a pre-login CSRF token in a host-only Strict cookie', async () => {
    const response = await fetch(`${baseUrl}/api/v1/auth/csrf`);
    expect(response.status).toBe(200);
    const { csrfToken } = await response.json() as { csrfToken: string };
    expect(csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const csrfCookie = response.headers.getSetCookie().find((value) => value.startsWith('sathsec_zen_csrf='));
    expect(csrfCookie).toContain('SameSite=Strict');
    expect(csrfCookie).toContain('Path=/');
    expect(csrfCookie).not.toContain('Domain=');
    expect(csrfCookie).not.toContain('HttpOnly');
    const repeat = await fetch(`${baseUrl}/api/v1/auth/csrf`, { headers: { Cookie: csrfCookie!.split(';', 1)[0]! } });
    expect((await repeat.json()).csrfToken).toBe(csrfToken);
  });

  it('rejects cross-origin login and login without a CSRF token', async () => {
    const crossOrigin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST', headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: 'not-a-password' }),
    });
    expect(crossOrigin.status).toBe(403);
    const noCsrf = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST', headers: { Origin: 'http://localhost:5174', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: 'not-a-password' }),
    });
    expect(noCsrf.status).toBe(403);
  });

  it('reports database unavailability without exposing connection details', async () => {
    const response = await fetch(`${baseUrl}/api/v1/health/ready`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });
});
