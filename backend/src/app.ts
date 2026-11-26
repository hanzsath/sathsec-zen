import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { healthRouter } from './modules/health/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { authenticate } from './modules/auth/middleware.js';

export const app = express();

app.disable('x-powered-by');
app.use(helmet({ strictTransportSecurity: env.NODE_ENV === 'production' ? undefined : false }));
app.use(pinoHttp({
  logger,
  serializers: {
    req: (request) => ({ id: request.id, method: request.method }),
  },
  customSuccessObject: (request, response) => ({ method: request.method, statusCode: response.statusCode }),
  customErrorObject: (request, response) => ({ method: request.method, statusCode: response.statusCode }),
  quietReqLogger: true,
  quietResLogger: true,
  autoLogging: { ignore: (request) => request.url === '/api/v1/health/live' },
}));
app.use(express.json({ limit: '64kb', strict: true }));
app.use(express.urlencoded({ extended: false, limit: '16kb', parameterLimit: 100 }));

app.use('/api/v1/health', healthRouter);
app.use('/api/v1/auth/login', rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'LOGIN_THROTTLED', message: 'Too many sign-in attempts. Try again later.' } },
}));
app.use('/api/v1/auth', authRouter);
// All future personal-data API routes are protected unless deliberately mounted earlier.
app.use('/api/v1', authenticate);
app.use(notFoundHandler);
app.use(errorHandler);
