import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { maintenanceGate } from './middleware/maintenance.js';
import { healthRouter } from './modules/health/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { authenticate } from './modules/auth/middleware.js';
import { categoriesRouter, tasksRouter } from './modules/tasks/routes.js';
import { timetableRouter } from './modules/timetable/routes.js';
import { waterRouter } from './modules/water/routes.js';
import { trainingRouter } from './modules/training/routes.js';
import { knowledgeRouter } from './modules/knowledge/routes.js';
import { dashboardRouter } from './modules/dashboard/routes.js';
import { sleepRouter } from './modules/sleep/routes.js';
import { notificationsRouter } from './modules/notifications/routes.js';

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
// Knowledge articles allow larger bounded Markdown bodies; keep the existing
// request limit unchanged for every other API module.
app.use('/api/v1/knowledge', express.json({ limit: '2.1mb', strict: true }));
app.use(express.json({ limit: '64kb', strict: true }));
app.use(express.urlencoded({ extended: false, limit: '16kb', parameterLimit: 100 }));

// Apply cache protections before authentication so rejected requests to protected
// API routes cannot be cached by browsers or intermediaries.
app.use('/api/v1', (_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  response.set('Pragma', 'no-cache');
  next();
});
app.use('/api/v1', maintenanceGate);

app.use('/api/v1/health', healthRouter);
const loginRequestLimiter = rateLimit({
  windowMs: 60_000,
  limit: env.LOGIN_REQUESTS_PER_MINUTE,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // Proxy trust stays disabled. Ignore the header-presence diagnostic because this
  // endpoint intentionally keys limits on the direct socket peer and disregards XFF.
  validate: { xForwardedForHeader: false },
  message: { error: { code: 'LOGIN_THROTTLED', message: 'Too many sign-in attempts. Try again later.' } },
});
app.use('/api/v1/auth/login', loginRequestLimiter);

export function resetLoginRequestLimitForIntegrationTest(peerAddress: string): void {
  if (env.NODE_ENV !== 'test') throw new Error('Test rate-limit reset is unavailable outside test mode.');
  loginRequestLimiter.resetKey(peerAddress);
}
app.use('/api/v1/auth', authRouter);
// All future personal-data API routes are protected unless deliberately mounted earlier.
app.use('/api/v1', authenticate);
app.use('/api/v1/dashboard', dashboardRouter);
app.use('/api/v1/tasks', tasksRouter);
app.use('/api/v1/categories', categoriesRouter);
app.use('/api/v1/timetable', timetableRouter);
app.use('/api/v1/water', waterRouter);
app.use('/api/v1/sleep', sleepRouter);
app.use('/api/v1/notifications', notificationsRouter);
app.use('/api/v1/training', trainingRouter);
app.use('/api/v1/knowledge', knowledgeRouter);
app.use(notFoundHandler);
app.use(errorHandler);
