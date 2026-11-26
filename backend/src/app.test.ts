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

  it('returns a safe JSON not-found response', async () => {
    const response = await fetch(`${baseUrl}/api/v1/missing`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'The requested resource was not found.' } });
  });

  it('reports database unavailability without exposing connection details', async () => {
    const response = await fetch(`${baseUrl}/api/v1/health/ready`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });
});
