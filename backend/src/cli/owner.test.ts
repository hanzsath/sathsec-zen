/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { bootstrapOwner, recoverOwnerPassword } from './owner.js';

function fakeDatabase() {
  const state: { account: Record<string, any> | null; events: Array<Record<string, any>>; sessions: Array<Record<string, any>>; throttleDeleted: number } = {
    account: null, events: [], sessions: [{ revokedAt: null }], throttleDeleted: 0,
  };
  const tx: any = {
    account: {
      count: vi.fn(async () => { await Promise.resolve(); return state.account ? 1 : 0; }),
      create: vi.fn(async ({ data }: any) => {
        await Promise.resolve();
        if (state.account) throw Object.assign(new Error('unique'), { code: 'P2002' });
        state.account = { id: 'd84b3c48-6b2d-4fbe-9cae-1be9634f4f6d', ...data };
        return state.account;
      }),
      findUnique: vi.fn(async ({ where }: any) => state.account?.username === where.username ? state.account : null),
      update: vi.fn(async ({ data }: any) => { if (!state.account) throw new Error('owner missing'); Object.assign(state.account, data); return state.account; }),
    },
    session: { updateMany: vi.fn(async ({ data }: any) => { state.sessions.forEach((session) => Object.assign(session, data)); return { count: state.sessions.length }; }) },
    loginAttempt: { deleteMany: vi.fn(async () => { state.throttleDeleted += 1; return { count: 1 }; }) },
    securityEvent: { create: vi.fn(async ({ data }: any) => { state.events.push(data); return data; }) },
  };
  const database: any = { $transaction: vi.fn(async (operation: (value: unknown) => unknown) => operation(tx)) };
  return { database: database as PrismaClient, state, tx };
}

describe('single-owner administration', () => {
  it('permits only one owner when bootstrap attempts race', async () => {
    const { database, state } = fakeDatabase();
    const attempts = await Promise.allSettled([
      bootstrapOwner(database, 'owner', '$argon2id$hash-one'),
      bootstrapOwner(database, 'second', '$argon2id$hash-two'),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(1);
    expect(state.account?.singletonKey).toBe(1);
    expect(state.events).toHaveLength(1);
    expect(state.events[0]?.eventType).toBe('OWNER_BOOTSTRAPPED');
  });

  it('refuses bootstrap after an owner exists', async () => {
    const { database, state } = fakeDatabase();
    await bootstrapOwner(database, 'owner', '$argon2id$hash');
    await expect(bootstrapOwner(database, 'other', '$argon2id$hash')).rejects.toMatchObject({ code: 'OWNER_EXISTS' });
    expect(state.account?.username).toBe('owner');
  });

  it('recovers only the existing owner, revokes sessions, clears throttles, and audits without the password', async () => {
    const { database, state, tx } = fakeDatabase();
    await bootstrapOwner(database, 'owner', '$argon2id$old');
    await recoverOwnerPassword(database, 'owner', '$argon2id$new');
    expect(state.account?.passwordHash).toBe('$argon2id$new');
    expect(state.sessions[0]?.revokedAt).toBeInstanceOf(Date);
    expect(state.throttleDeleted).toBe(1);
    expect(state.events.map((event) => event.eventType)).toEqual(['OWNER_BOOTSTRAPPED', 'PASSWORD_RECOVERED_CLI']);
    expect(JSON.stringify(state.events)).not.toContain('$argon2id$new');
    await expect(recoverOwnerPassword(database, 'missing', '$argon2id$new')).rejects.toMatchObject({ code: 'OWNER_NOT_FOUND' });
    expect(tx.session.updateMany).toHaveBeenCalledTimes(1);
  });
});
