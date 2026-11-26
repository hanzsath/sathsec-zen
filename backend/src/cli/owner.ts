import type { PrismaClient } from '@prisma/client';
import { HttpError } from '../middleware/errors.js';

export async function bootstrapOwner(database: PrismaClient, username: string, passwordHash: string): Promise<void> {
  try {
    await database.$transaction(async (tx) => {
      if (await tx.account.count() !== 0) throw new HttpError(3, 'OWNER_EXISTS', 'The owner account already exists.');
      const account = await tx.account.create({ data: { singletonKey: 1, username, displayName: username, passwordHash } });
      await tx.securityEvent.create({ data: { accountId: account.id, eventType: 'OWNER_BOOTSTRAPPED' } });
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      throw new HttpError(3, 'OWNER_EXISTS', 'The owner account already exists.');
    }
    throw error;
  }
}

export async function recoverOwnerPassword(database: PrismaClient, username: string, passwordHash: string): Promise<void> {
  await database.$transaction(async (tx) => {
    const account = await tx.account.findUnique({ where: { username } });
    if (!account || account.singletonKey !== 1) throw new HttpError(3, 'OWNER_NOT_FOUND', 'Owner account was not found.');
    const now = new Date();
    await tx.account.update({ where: { id: account.id }, data: { passwordHash } });
    await tx.session.updateMany({ where: { accountId: account.id, revokedAt: null }, data: { revokedAt: now } });
    await tx.loginAttempt.deleteMany();
    await tx.securityEvent.create({ data: { accountId: account.id, eventType: 'PASSWORD_RECOVERED_CLI' } });
  });
}
