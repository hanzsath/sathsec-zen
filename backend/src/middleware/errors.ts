import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';

export class HttpError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({ error: { code: 'NOT_FOUND', message: 'The requested resource was not found.' } });
};

export const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  void _next;
  if (error instanceof ZodError) {
    response.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Request validation failed.' } });
    return;
  }
  if (error instanceof HttpError) {
    response.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  if (error && typeof error === 'object' && 'type' in error && error.type === 'entity.too.large') {
    response.status(413).json({ error: { code: 'REQUEST_TOO_LARGE', message: 'The request exceeds the supported size limit.' } });
    return;
  }
  const errorCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  const metadata = error && typeof error === 'object' && 'meta' in error && error.meta && typeof error.meta === 'object' ? error.meta : undefined;
  const databaseCode = metadata && 'code' in metadata && typeof metadata.code === 'string' ? metadata.code : undefined;
  logger.error({ errorName: error instanceof Error ? error.name : 'UnknownError', ...(errorCode ? { errorCode } : {}), ...(databaseCode ? { databaseCode } : {}) }, 'Unhandled request error');
  response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } });
};
