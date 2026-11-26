import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { HttpError } from './errors.js';

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (request, _response, next) => {
    const result = schema.safeParse(request.body);
    if (!result.success) return next(new HttpError(422, 'VALIDATION_ERROR', 'Request validation failed.'));
    request.body = result.data;
    next();
  };
}
