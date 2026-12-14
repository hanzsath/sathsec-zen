import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';

loadDotenv({ path: resolve(process.cwd(), '../.env') });
loadDotenv();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_ORIGIN: z.url().refine((value) => value.startsWith('http://') || value.startsWith('https://')).default('http://localhost:5174'),
  FRONTEND_ORIGIN: z.url().refine((value) => value.startsWith('http://') || value.startsWith('https://')).default('http://localhost:5174'),
  TRUSTED_ORIGINS: z.string().default('http://localhost:5174'),
  SESSION_IDLE_TIMEOUT_SECONDS: z.coerce.number().int().min(900).max(604800).default(86400),
  SESSION_ABSOLUTE_LIFETIME_SECONDS: z.coerce.number().int().min(86400).max(2592000).default(604800),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  LOGIN_FAILURE_WINDOW_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  LOGIN_FAILURE_LIMIT: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_RESTRICTION_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  PASSWORD_HASH_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  LOGIN_REQUESTS_PER_MINUTE: z.coerce.number().int().min(5).max(1000).default(20),
  DATABASE_URL: z.url().refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://')),
  DIRECT_URL: z.url().refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://')),
  KNOWLEDGE_STORAGE_DIR: z.string().min(1).default('/var/lib/sathsec-zen/knowledge'),
  KNOWLEDGE_STORAGE_QUOTA_BYTES: z.coerce.number().int().min(10_000_000).max(10_000_000_000).default(1_000_000_000),
  KNOWLEDGE_MAX_UPLOAD_BYTES: z.coerce.number().int().min(100_000).max(5_242_880).default(5_242_880),
  ZEN_MAINTENANCE_FILE: z.string().min(1).default('/run/sathsec-zen/maintenance'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const keys = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new Error(`Invalid environment configuration; check required settings: ${keys}`);
}

if (parsed.data.NODE_ENV === 'production' && parsed.data.COOKIE_SECURE !== 'true') {
  throw new Error('Invalid environment configuration; COOKIE_SECURE must be true in production.');
}

const trustedOrigins = parsed.data.TRUSTED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);
if (parsed.data.NODE_ENV === 'production' && (!process.env.TRUSTED_ORIGINS || trustedOrigins.some((origin) => !origin.startsWith('https://')))) {
  throw new Error('Invalid environment configuration; production TRUSTED_ORIGINS must explicitly list HTTPS origins.');
}
for (const origin of trustedOrigins) {
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.origin !== origin || (parsedOrigin.protocol !== 'https:' && parsedOrigin.hostname !== 'localhost' && parsedOrigin.hostname !== '127.0.0.1')) {
      throw new Error();
    }
  } catch {
    throw new Error('Invalid environment configuration; TRUSTED_ORIGINS must contain exact origins.');
  }
}

export const env = { ...parsed.data, trustedOrigins: new Set(trustedOrigins), cookieSecure: parsed.data.NODE_ENV === 'production' || parsed.data.COOKIE_SECURE === 'true' };
