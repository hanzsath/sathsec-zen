import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { healthRouter } from './modules/health/routes.js';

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
app.use(notFoundHandler);
app.use(errorHandler);
