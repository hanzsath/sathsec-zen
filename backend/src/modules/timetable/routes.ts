import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { validateBody } from '../../middleware/validate.js';
import { validateCsrf, validateOrigin } from '../auth/middleware.js';
import {
  createActivitySchema, executionDateQuerySchema, recordOccurrenceSchema, removeActivitySchema, timetableQuerySchema,
  timetableSummaryQuerySchema, updateActivitySchema,
  updateOccurrenceSchema,
} from './schemas.js';
import { createActivity, getActivity, getCurrentAndNext, getDailyExecution, getTimetable, recordOccurrence, removeActivity, summarizeTimetable, updateActivity, updateOccurrence } from './service.js';

export const timetableRouter = Router();
const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => {
  Promise.resolve(handler(request, response, next)).catch(next);
};
const idParam = z.uuid();
const protectedUnsafe = [validateOrigin, validateCsrf];

timetableRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });

timetableRouter.get('/summary', asyncRoute(async (request, response) => {
  const parsed = timetableSummaryQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Timetable summary filters are invalid.');
  response.json({ summary: await summarizeTimetable(request.auth!.accountId, parsed.data.date, parsed.data.categoryId) });
}));

timetableRouter.get('/current', asyncRoute(async (request, response) => {
  response.json(await getCurrentAndNext(request.auth!.accountId));
}));

timetableRouter.get('/execution', asyncRoute(async (request, response) => {
  const parsed = executionDateQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Execution date is invalid.');
  response.json(await getDailyExecution(request.auth!.accountId, parsed.data.date));
}));

timetableRouter.post('/occurrences', ...protectedUnsafe, validateBody(recordOccurrenceSchema), asyncRoute(async (request, response) => {
  response.status(201).json(await recordOccurrence(request.auth!.accountId, request.body));
}));

timetableRouter.patch('/occurrences/:id', ...protectedUnsafe, validateBody(updateOccurrenceSchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Occurrence identifier is invalid.');
  response.json(await updateOccurrence(request.auth!.accountId, parsedId.data, request.body));
}));

timetableRouter.get('/', asyncRoute(async (request, response) => {
  const parsed = timetableQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Timetable filters are invalid.');
  response.json(await getTimetable(request.auth!.accountId, parsed.data));
}));

timetableRouter.post('/', ...protectedUnsafe, validateBody(createActivitySchema), asyncRoute(async (request, response) => {
  response.status(201).json({ activity: await createActivity(request.auth!.accountId, request.body) });
}));

timetableRouter.get('/:id', asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Activity identifier is invalid.');
  response.json({ activity: await getActivity(request.auth!.accountId, parsedId.data) });
}));

timetableRouter.patch('/:id', ...protectedUnsafe, validateBody(updateActivitySchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Activity identifier is invalid.');
  response.json({ activity: await updateActivity(request.auth!.accountId, parsedId.data, request.body) });
}));

timetableRouter.delete('/:id', ...protectedUnsafe, validateBody(removeActivitySchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Activity identifier is invalid.');
  await removeActivity(request.auth!.accountId, parsedId.data, request.body.expectedUpdatedAt);
  response.status(204).end();
}));
