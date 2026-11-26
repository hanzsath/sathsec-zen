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
  DATABASE_URL: z.url().refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://')),
  DIRECT_URL: z.url().refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://')),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const keys = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new Error(`Invalid environment configuration; check required settings: ${keys}`);
}

export const env = parsed.data;
