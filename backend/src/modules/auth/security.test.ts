import { describe, expect, it } from 'vitest';
import { hashPassword, PASSWORD_OPTIONS, passwordNeedsRehash, randomToken, sha256, validatePassword, verifyPassword } from './security.js';
import { HashSemaphore, loginScopeKeys } from './login-protection.js';

describe('password security primitives', () => {
  it('uses unique Argon2id salts and verifies the exact Unicode password', async () => {
    const password = '  🌿 calm phrase 123  ';
    const [first, second] = await Promise.all([hashPassword(password), hashPassword(password)]);
    expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(first).not.toBe(second);
    expect(await verifyPassword(first, password)).toBe(true);
    expect(await verifyPassword(first, '  🌿 calm phrase 124  ')).toBe(false);
    expect(passwordNeedsRehash(first)).toBe(false);
    expect(first).not.toContain(password);
  });

  it('accepts long passwords and rejects short or resource-exhausting inputs without truncation', () => {
    expect(() => validatePassword('a'.repeat(64))).not.toThrow();
    expect(() => validatePassword('  空白を含む月明かり🌙  ')).not.toThrow();
    expect(() => validatePassword('short')).toThrow();
    expect(() => validatePassword('🌿'.repeat(300))).toThrow();
    expect(PASSWORD_OPTIONS).toMatchObject({ memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  });

  it('generates opaque 256-bit tokens and hashes tokens before storage', () => {
    const token = randomToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sha256(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(sha256(token)).not.toBe(token);
  });
});

describe('login abuse controls', () => {
  it('uses separate opaque account and IP keys', () => {
    const [accountKey, ipKey] = loginScopeKeys('Owner.Name', '127.0.0.1');
    expect(accountKey).toMatch(/^[a-f0-9]{64}$/);
    expect(ipKey).toMatch(/^[a-f0-9]{64}$/);
    expect(accountKey).not.toBe(ipKey);
    expect(accountKey).not.toContain('Owner');
  });

  it('bounds simultaneous password work and rejects excess queued work', async () => {
    const semaphore = new HashSemaphore(1, 1);
    let release!: () => void;
    const hold = semaphore.run(() => new Promise<string>((resolve) => { release = () => resolve('held'); }));
    const queued = semaphore.run(async () => 'queued');
    const rejected = await semaphore.run(async () => 'overflow');
    expect(rejected).toBeNull();
    release();
    await expect(hold).resolves.toBe('held');
    await expect(queued).resolves.toBe('queued');
  });
});
