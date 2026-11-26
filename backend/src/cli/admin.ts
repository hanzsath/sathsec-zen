import { createInterface } from 'node:readline/promises';
import { StringDecoder } from 'node:string_decoder';
import { stdin, stdout } from 'node:process';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../middleware/errors.js';
import { hashPassword, validatePassword } from '../modules/auth/security.js';
import { bootstrapOwner, recoverOwnerPassword } from './owner.js';

function validateUsername(input: string): string {
  const username = input.trim().toLocaleLowerCase('en-US');
  if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(username)) {
    throw new HttpError(2, 'INVALID_USERNAME', 'Username must be 3–80 characters and use letters, numbers, dots, underscores or hyphens.');
  }
  return username;
}

async function readHidden(prompt: string): Promise<string> {
  if (!stdin.isTTY || !stdout.isTTY) throw new Error('Owner password commands require an interactive terminal.');
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  const decoder = new StringDecoder('utf8');
  let value = '';
  try {
    return await new Promise<string>((resolve, reject) => {
      const cleanup = () => {
        stdin.off('data', onData);
        stdin.setRawMode(false);
        stdout.write('\n');
      };
      const onData = (buffer: Buffer) => {
        for (const character of decoder.write(buffer)) {
          if (character === '\u0003') {
            cleanup();
            reject(new Error('Interactive command cancelled.'));
            return;
          }
          if (character === '\r' || character === '\n') {
            cleanup();
            resolve(value);
            return;
          }
          if (character === '\u0008' || character === '\u007f') value = Array.from(value).slice(0, -1).join('');
          else if (character >= ' ' && character !== '\u007f') value += character;
        }
      };
      stdin.on('data', onData);
    });
  } finally {
    if (stdin.isRaw) stdin.setRawMode(false);
  }
}

async function promptUsername(): Promise<string> {
  const terminal = createInterface({ input: stdin, output: stdout });
  try { return validateUsername(await terminal.question('Owner username: ')); }
  finally { terminal.close(); }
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
  let username: string;
  try { username = validateUsername(await terminal.question('Owner username: ')); }
  finally { terminal.close(); }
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
  try {
    if (action === 'bootstrap') await bootstrap();
    else await recover();
  } catch (error) {
    const message = error instanceof HttpError || error instanceof Error ? error.message : 'Authentication administration failed.';
    stdout.write(`${message}\n`);
    process.exitCode = error instanceof HttpError ? error.status : 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
