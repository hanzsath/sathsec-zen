import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { validateBody } from '../../middleware/validate.js';
import { validateCsrf, validateOrigin } from '../auth/middleware.js';
import { createSleepEntry, deleteSleepEntry, getSleepDay, getSleepOverview, setSleepGoalToday, updateSleepEntry } from './service.js';
import { createSleepEntry as createSchema, deleteSleepEntry as deleteSchema, setSleepGoal as goalSchema, sleepDateQuery, updateSleepEntry as updateSchema } from './schemas.js';

export const sleepRouter = Router();
const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => { Promise.resolve(handler(request, response, next)).catch(next); };
const idParam = z.uuid();
const unsafe = [validateOrigin, validateCsrf];
sleepRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store, private'); response.set('Pragma', 'no-cache'); next(); });

sleepRouter.get('/overview', asyncRoute(async (request, response) => response.json(await getSleepOverview(request.auth!.accountId))));
sleepRouter.get('/', asyncRoute(async (request, response) => {
  const parsed = sleepDateQuery.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Sleep date must be a valid YYYY-MM-DD value.');
  response.json(await getSleepDay(request.auth!.accountId, parsed.data.date));
}));
sleepRouter.post('/', ...unsafe, validateBody(createSchema), asyncRoute(async (request, response) => response.status(201).json({ entry: await createSleepEntry(request.auth!.accountId, request.body) })));
sleepRouter.patch('/:id', ...unsafe, validateBody(updateSchema), asyncRoute(async (request, response) => {
  const id = idParam.safeParse(request.params.id); if (!id.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Sleep entry identifier is invalid.');
  response.json({ entry: await updateSleepEntry(request.auth!.accountId, id.data, request.body) });
}));
sleepRouter.delete('/:id', ...unsafe, validateBody(deleteSchema), asyncRoute(async (request, response) => {
  const id = idParam.safeParse(request.params.id); if (!id.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Sleep entry identifier is invalid.');
  await deleteSleepEntry(request.auth!.accountId, id.data, request.body.expectedUpdatedAt); response.status(204).end();
}));
sleepRouter.post('/goals/today', ...unsafe, validateBody(goalSchema), asyncRoute(async (request, response) => response.json(await setSleepGoalToday(request.auth!.accountId, request.body.goalMinutes))));
