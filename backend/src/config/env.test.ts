import { describe, expect, it } from 'vitest';
import { env } from './env.js';

describe('isolated unit-test environment', () => {
  it('uses explicit local origins and an unreachable dummy database URL', () => {
    expect(env.NODE_ENV).toBe('test');
    expect(env.APP_ORIGIN).toBe('http://localhost:5174');
    expect(env.FRONTEND_ORIGIN).toBe('http://localhost:5174');
    expect([...env.trustedOrigins]).toEqual(['http://localhost:5174']);
    const databaseUrl = new URL(env.DATABASE_URL);
    const directUrl = new URL(env.DIRECT_URL);
    expect(databaseUrl.host).toBe('127.0.0.1:1');
    expect(databaseUrl.username).toBe('unit-test');
    expect(directUrl.host).toBe('127.0.0.1:1');
    expect(directUrl.username).toBe('unit-test');
    expect(env.COOKIE_SECURE).toBe('false');
  });
});
