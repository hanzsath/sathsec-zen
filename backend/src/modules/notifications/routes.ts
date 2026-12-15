import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { validateBody } from '../../middleware/validate.js';
import { validateCsrf, validateOrigin } from '../auth/middleware.js';
import { confirmSchema, notificationListQuery, preferencesSchema } from './schemas.js';
import { dismissNotification, evaluateReminders, getPreferences, listNotifications, markNotificationRead, savePreferences } from './service.js';

export const notificationsRouter = Router();
const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => { Promise.resolve(handler(request, response, next)).catch(next); };
const unsafe = [validateOrigin, validateCsrf];
const idParam = z.uuid();
export const evaluatorLimit = rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false, validate: { xForwardedForHeader: false }, message: { error: { code: 'REMINDER_EVALUATION_THROTTLED', message: 'Reminder evaluation is temporarily limited.' } } });

notificationsRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store, private'); response.set('Pragma', 'no-cache'); next(); });

notificationsRouter.get('/preferences', asyncRoute(async (request, response) => response.json({ preferences: await getPreferences(request.auth!.accountId) })));
notificationsRouter.put('/preferences', ...unsafe, validateBody(preferencesSchema), asyncRoute(async (request, response) => response.json({ preferences: await savePreferences(request.auth!.accountId, request.body) })));
notificationsRouter.post('/evaluate', ...unsafe, evaluatorLimit, validateBody(z.object({}).strict()), asyncRoute(async (request, response) => response.json(await evaluateReminders(request.auth!.accountId))));
notificationsRouter.get('/', asyncRoute(async (request, response) => {
  const parsed = notificationListQuery.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Notification filters are invalid.');
  response.json(await listNotifications(request.auth!.accountId, parsed.data.limit, parsed.data.cursor));
}));
notificationsRouter.post('/:id/dismiss', ...unsafe, validateBody(confirmSchema), asyncRoute(async (request, response) => {
  const id = idParam.safeParse(request.params.id); if (!id.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Notification identifier is invalid.');
  await dismissNotification(request.auth!.accountId, id.data); response.status(204).end();
}));
notificationsRouter.post('/:id/read', ...unsafe, validateBody(confirmSchema), asyncRoute(async (request, response) => {
  const id = idParam.safeParse(request.params.id); if (!id.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Notification identifier is invalid.');
  await markNotificationRead(request.auth!.accountId, id.data); response.status(204).end();
}));
