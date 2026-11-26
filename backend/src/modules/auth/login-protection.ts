import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { sha256 } from './security.js';

export const failureWindowMs = env.LOGIN_FAILURE_WINDOW_SECONDS * 1000;
export const restrictionMs = env.LOGIN_RESTRICTION_SECONDS * 1000;
const failureLimit = env.LOGIN_FAILURE_LIMIT;

export function loginScopeKeys(username: string, ip: string): string[] {
  return [sha256(`account:${username.toLocaleLowerCase('en-US')}`), sha256(`ip:${ip}`)];
}

export async function lockLoginScopes(tx: Prisma.TransactionClient, keys: string[]): Promise<void> {
  for (const key of [...keys].sort()) {
    // Prisma's PostgreSQL adapter cannot decode a `void` projection. Keep the
    // lock operation in the subquery and return a regular integer column.
    await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))) AS advisory_lock`;
  }
}

export async function isLoginRestricted(keys: string[], now = new Date(), tx: Prisma.TransactionClient = prisma): Promise<boolean> {
  // Reject restricted account and IP scopes before Argon2 work. Recovery CLI clears temporary rows.
  const rows = await tx.loginAttempt.findMany({ where: { scopeKey: { in: keys } }, select: { restrictedUntil: true } });
  return rows.some((row) => row.restrictedUntil && row.restrictedUntil > now);
}

export async function recordFailedLogin(tx: Prisma.TransactionClient, username: string, ip: string, accountId: string | null, now = new Date()): Promise<boolean> {
  const keys = loginScopeKeys(username, ip);
  const windowStart = new Date(now.getTime() - failureWindowMs);
  const restrictedUntil = new Date(now.getTime() + restrictionMs);
  const scopes = ['ACCOUNT', 'IP'] as const;
  for (const [index, scope] of scopes.entries()) {
      await tx.$executeRaw`
        INSERT INTO "login_attempts" ("id", "scope", "scope_key", "failure_count", "window_started_at", "updated_at")
        VALUES (${randomUUID()}::uuid, ${scope}::"LoginAttemptScope", ${keys[index]}, 1, ${now}, ${now})
        ON CONFLICT ("scope_key") DO UPDATE SET
          "failure_count" = CASE WHEN "login_attempts"."window_started_at" <= ${windowStart} THEN 1 ELSE "login_attempts"."failure_count" + 1 END,
          "window_started_at" = CASE WHEN "login_attempts"."window_started_at" <= ${windowStart} THEN ${now} ELSE "login_attempts"."window_started_at" END,
          "restricted_until" = CASE
            WHEN "login_attempts"."restricted_until" > ${now} THEN "login_attempts"."restricted_until"
            WHEN "login_attempts"."window_started_at" <= ${windowStart} THEN NULL
            WHEN "login_attempts"."failure_count" + 1 >= ${failureLimit} THEN ${restrictedUntil}
            ELSE NULL
          END,
          "updated_at" = ${now}
      `;
  }
  await tx.securityEvent.create({
      data: {
        accountId,
        eventType: 'LOGIN_FAILED',
        metadata: { accountKey: keys[0], ipKey: keys[1] },
      },
  });
  const rows = await tx.loginAttempt.findMany({ where: { scopeKey: { in: keys } }, select: { restrictedUntil: true } });
  const restricted = rows.some((row) => row.restrictedUntil && row.restrictedUntil > now);
  if (restricted) {
    await tx.securityEvent.create({ data: {
      accountId,
      eventType: 'LOGIN_TEMPORARILY_RESTRICTED',
      metadata: { accountKey: keys[0], ipKey: keys[1] },
    } });
  }
  return restricted;
}

export async function resetLoginRestrictions(tx: Prisma.TransactionClient, username: string): Promise<void> {
  const key = sha256(`account:${username.toLocaleLowerCase('en-US')}`);
  await tx.loginAttempt.deleteMany({ where: { scopeKey: key } });
}

export class HashSemaphore {
  private active = 0;
  private queued = 0;

  constructor(private readonly maximum: number, private readonly maximumQueue = 8) {}

  async run<T>(operation: () => Promise<T>): Promise<T | null> {
    if (this.active >= this.maximum && this.queued >= this.maximumQueue) return null;
    if (this.active >= this.maximum) {
      this.queued += 1;
      await new Promise<void>((resolve) => this.waiters.push(resolve));
      this.queued -= 1;
    }
    this.active += 1;
    try {
      return await operation();
    } finally {
      this.active -= 1;
      this.waiters.shift()?.();
    }
  }

  private readonly waiters: Array<() => void> = [];
}

export const passwordWork = new HashSemaphore(env.PASSWORD_HASH_CONCURRENCY);
