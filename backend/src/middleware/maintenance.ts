import { lstatSync } from 'node:fs';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.js';

export function maintenanceGate(request: Request, response: Response, next: NextFunction): void {
  if (env.NODE_ENV !== 'production' || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    next();
    return;
  }
  let markerSize: number;
  try {
    const marker = lstatSync(env.ZEN_MAINTENANCE_FILE);
    if (!marker.isFile() || marker.isSymbolicLink()) throw new Error('Invalid maintenance marker');
    markerSize = marker.size;
  } catch {
    response.status(503).json({ error: { code: 'MAINTENANCE', message: 'This service is temporarily unavailable for changes.' } });
    return;
  }
  if (markerSize === 0) {
    next();
    return;
  }
  const origin = request.get('Origin');
  if (origin && !env.trustedOrigins.has(origin)) {
    response.status(403).json({ error: { code: 'ORIGIN_REJECTED', message: 'Request origin is not allowed.' } });
    return;
  }
  response.status(503).json({ error: { code: 'MAINTENANCE', message: 'This service is temporarily unavailable for changes.' } });
}

export function assertMaintenanceControlReady(): void {
  if (env.NODE_ENV !== 'production') return;
  const marker = lstatSync(env.ZEN_MAINTENANCE_FILE);
  if (!marker.isFile() || marker.isSymbolicLink() || (marker.mode & 0o022) !== 0) {
    throw new Error('The maintenance control file is unavailable or has unsafe permissions.');
  }
}
