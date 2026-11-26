import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';
import { env } from '../../config/env.js';
import { HttpError } from '../../middleware/errors.js';

export const PASSWORD_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
} as const;

export const IDLE_TIMEOUT_MS = env.SESSION_IDLE_TIMEOUT_SECONDS * 1000;
export const ABSOLUTE_LIFETIME_MS = env.SESSION_ABSOLUTE_LIFETIME_SECONDS * 1000;
export const SESSION_COOKIE = 'sathsec_zen_session';
export const CSRF_COOKIE = 'sathsec_zen_csrf';

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function constantTimeStringEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function validatePassword(password: string): void {
  if (Array.from(password).length < 12 || Buffer.byteLength(password, 'utf8') > 1024) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'Password must be at least 12 characters and no more than 1024 UTF-8 bytes.');
  }
}

export async function hashPassword(password: string): Promise<string> {
  validatePassword(password);
  return argon2.hash(password, PASSWORD_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if (Buffer.byteLength(password, 'utf8') > 1024) return false;
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function passwordNeedsRehash(hash: string): boolean {
  try {
    return argon2.needsRehash(hash, PASSWORD_OPTIONS);
  } catch {
    return true;
  }
}
