import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { validateBody } from '../../middleware/validate.js';
import { validateCsrf, validateOrigin } from '../auth/middleware.js';
import { attributeWaterEntrySchema, createWaterEntrySchema, deleteWaterEntrySchema, setWaterGoalSchema, updateWaterEntrySchema, waterDayQuerySchema, waterUnresolvedQuerySchema } from './schemas.js';
import { attributeLegacyWaterEntry, createWaterEntry, deleteWaterEntry, getWaterDay, listUnresolvedWaterEntries, setWaterGoalToday, updateWaterEntry } from './service.js';

export const waterRouter = Router();
const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => {
  Promise.resolve(handler(request, response, next)).catch(next);
};
const idParam = z.uuid();
const protectedUnsafe = [validateOrigin, validateCsrf];

waterRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });

waterRouter.get('/', asyncRoute(async (request, response) => {
  const parsed = waterDayQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Water date is invalid.');
  response.json(await getWaterDay(request.auth!.accountId, parsed.data.date));
}));

waterRouter.get('/unresolved', asyncRoute(async (request, response) => {
  const parsed = waterUnresolvedQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Water unresolved-entry cursor is invalid.');
  response.json(await listUnresolvedWaterEntries(request.auth!.accountId, parsed.data.cursor));
}));

waterRouter.post('/goals/today', ...protectedUnsafe, validateBody(setWaterGoalSchema), asyncRoute(async (request, response) => {
  response.json(await setWaterGoalToday(request.auth!.accountId, request.body));
}));

waterRouter.post('/unresolved/:id/attribute', ...protectedUnsafe, validateBody(attributeWaterEntrySchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Water entry identifier is invalid.');
  const { expectedUpdatedAt, confirmedLocalDate } = request.body;
  response.json({ entry: await attributeLegacyWaterEntry(request.auth!.accountId, parsedId.data, expectedUpdatedAt, confirmedLocalDate) });
}));

waterRouter.post('/', ...protectedUnsafe, validateBody(createWaterEntrySchema), asyncRoute(async (request, response) => {
  const entry = await createWaterEntry(request.auth!.accountId, request.body);
  response.status(201).json({ entry });
}));

waterRouter.patch('/:id', ...protectedUnsafe, validateBody(updateWaterEntrySchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Water entry identifier is invalid.');
  response.json({ entry: await updateWaterEntry(request.auth!.accountId, parsedId.data, request.body) });
}));

waterRouter.delete('/:id', ...protectedUnsafe, validateBody(deleteWaterEntrySchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Water entry identifier is invalid.');
  await deleteWaterEntry(request.auth!.accountId, parsedId.data, request.body.expectedUpdatedAt);
  response.status(204).end();
}));
