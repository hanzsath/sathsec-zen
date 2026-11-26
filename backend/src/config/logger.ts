import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: ['req.headers.cookie', 'req.headers.authorization', 'password', 'token', 'DATABASE_URL', 'DIRECT_URL'],
    censor: '[REDACTED]',
  },
  base: { service: 'sathsec-zen-api', environment: env.NODE_ENV },
  timestamp: pino.stdTimeFunctions.isoTime,
});
