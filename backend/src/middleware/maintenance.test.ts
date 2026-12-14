import express from 'express';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../config/env.js';
import { maintenanceGate } from './maintenance.js';

const originalNodeEnv = env.NODE_ENV;
const originalMaintenanceFile = env.ZEN_MAINTENANCE_FILE;
let server: Server | undefined;
let temporaryDirectory = '';

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
  temporaryDirectory = '';
  env.NODE_ENV = originalNodeEnv;
  env.ZEN_MAINTENANCE_FILE = originalMaintenanceFile;
});

async function startGate(): Promise<string> {
  const app = express();
  app.use(maintenanceGate);
  app.all('/write', (_request, response) => response.status(204).end());
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind.');
  return `http://127.0.0.1:${address.port}`;
}

describe('production maintenance gate', () => {
  it('blocks writes, keeps reads available, and preserves exact Origin rejection', async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'zen-maintenance-test-'));
    const marker = join(temporaryDirectory, 'maintenance');
    await writeFile(marker, 'maintenance\n', { mode: 0o644 });
    env.NODE_ENV = 'production';
    env.ZEN_MAINTENANCE_FILE = marker;
    const base = await startGate();
    expect((await fetch(`${base}/write`, { method: 'POST' })).status).toBe(503);
    expect((await fetch(`${base}/write`, { method: 'POST', headers: { Origin: 'https://untrusted.invalid' } })).status).toBe(403);
    expect((await fetch(`${base}/write`)).status).toBe(204);
  });

  it('fails writes closed if the mounted marker is unavailable and allows writes when cleared', async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'zen-maintenance-test-'));
    const marker = join(temporaryDirectory, 'maintenance');
    await writeFile(marker, '', { mode: 0o644 });
    env.NODE_ENV = 'production';
    env.ZEN_MAINTENANCE_FILE = marker;
    const base = await startGate();
    expect((await fetch(`${base}/write`, { method: 'POST' })).status).toBe(204);
    await rm(marker);
    expect((await fetch(`${base}/write`, { method: 'POST' })).status).toBe(503);
  });
});
