import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../middleware/errors.js';
import { hashPassword, validatePassword } from '../modules/auth/security.js';
import { bootstrapOwner, recoverOwnerPassword } from './owner.js';
import { readHidden } from './terminal-input.js';
import { runAdministrationAction } from './lifecycle.js';
import { askAndClose } from './readline-prompt.js';

function validateUsername(input: string): string {
  const username = input.trim().toLocaleLowerCase('en-US');
  if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(username)) {
    throw new HttpError(2, 'INVALID_USERNAME', 'Username must be 3–80 characters and use letters, numbers, dots, underscores or hyphens.');
  }
  return username;
}

async function promptUsername(): Promise<string> {
  const terminal = createInterface({ input: stdin, output: stdout });
  return askAndClose(terminal, 'Owner username: ', validateUsername);
}

function samePassword(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function bootstrap(): Promise<void> {
  const username = await promptUsername();
  const password = await readHidden('Owner password: ');
  const confirmation = await readHidden('Confirm password: ');
  validatePassword(password);
  if (!samePassword(password, confirmation)) throw new HttpError(2, 'PASSWORD_MISMATCH', 'Password confirmation does not match.');
  const passwordHash = await hashPassword(password);
  await bootstrapOwner(prisma, username, passwordHash);
  stdout.write('Owner account created. You can now sign in.\n');
}

async function recover(): Promise<void> {
  const terminal = createInterface({ input: stdin, output: stdout });
  const username = await askAndClose(terminal, 'Owner username: ', validateUsername);
  const password = await readHidden('New owner password: ');
  const confirmation = await readHidden('Confirm new password: ');
  validatePassword(password);
  if (!samePassword(password, confirmation)) throw new HttpError(2, 'PASSWORD_MISMATCH', 'Password confirmation does not match.');
  const passwordHash = await hashPassword(password);
  await recoverOwnerPassword(prisma, username, passwordHash);
  stdout.write('Owner password updated and all sessions revoked.\n');
}

async function main(): Promise<void> {
  const action = process.argv[2];
  if (action !== 'bootstrap' && action !== 'recover') {
    stdout.write('Usage: auth-admin <bootstrap|recover>\n');
    process.exitCode = 64;
    return;
  }
  process.exitCode = await runAdministrationAction(action, { bootstrap, recover }, () => prisma.$disconnect(), (error) => {
    const message = error instanceof HttpError || error instanceof Error ? error.message : 'Authentication administration failed.';
    stdout.write(`${message}\n`);
    return error instanceof HttpError ? error.status : 1;
  });
}

void main();
