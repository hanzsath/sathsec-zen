import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { validateBody } from '../../middleware/validate.js';
import { validateCsrf, validateOrigin } from '../auth/middleware.js';
import { archiveSchema, correctSchema, exerciseCreateSchema, exerciseListSchema, exerciseUpdateSchema, finalizeSchema, historyQuerySchema, planCreateSchema, planListSchema, planUpdateSchema, progressQuerySchema, recoverySchema, sessionCreateSchema, sessionUpdateSchema } from './schemas.js';
import { archiveExercise, archivePlan, correctSession, createExercise, createPlan, createSession, exerciseProgress, finalizeSession, getExercise, getPlan, getSession, listExercises, listHistory, listPlans, recoverSession, updateExercise, updatePlan, updateSession } from './service.js';

export const trainingRouter = Router();
const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => { Promise.resolve(handler(request, response, next)).catch(next); };
const idParam = z.uuid();
const unsafe = [validateOrigin, validateCsrf];
trainingRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
function parseQuery<T extends z.ZodType>(schema: T, query: unknown, message: string): z.infer<T> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', message);
  return parsed.data;
}
function parseId(value: string | string[] | undefined): string {
  if (typeof value !== 'string') throw new HttpError(422, 'VALIDATION_ERROR', 'Training identifier is invalid.');
  const parsed = idParam.safeParse(value);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Training identifier is invalid.');
  return parsed.data;
}

trainingRouter.get('/exercises', asyncRoute(async (req, res) => res.json(await listExercises(req.auth!.accountId, parseQuery(exerciseListSchema, req.query, 'Exercise filters are invalid.')))));
trainingRouter.post('/exercises', ...unsafe, validateBody(exerciseCreateSchema), asyncRoute(async (req, res) => res.status(201).json({ exercise: await createExercise(req.auth!.accountId, req.body) })));
trainingRouter.get('/exercises/:id', asyncRoute(async (req, res) => res.json({ exercise: await getExercise(req.auth!.accountId, parseId(req.params.id)) })));
trainingRouter.patch('/exercises/:id', ...unsafe, validateBody(exerciseUpdateSchema), asyncRoute(async (req, res) => res.json({ exercise: await updateExercise(req.auth!.accountId, parseId(req.params.id), req.body) })));
trainingRouter.post('/exercises/:id/archive', ...unsafe, validateBody(archiveSchema), asyncRoute(async (req, res) => res.json({ exercise: await archiveExercise(req.auth!.accountId, parseId(req.params.id), req.body) })));
trainingRouter.post('/exercises/:id/restore', ...unsafe, validateBody(archiveSchema), asyncRoute(async (req, res) => res.json({ exercise: await archiveExercise(req.auth!.accountId, parseId(req.params.id), req.body, true) })));

trainingRouter.get('/plans', asyncRoute(async (req, res) => res.json(await listPlans(req.auth!.accountId, parseQuery(planListSchema, req.query, 'Plan filters are invalid.')))));
trainingRouter.post('/plans', ...unsafe, validateBody(planCreateSchema), asyncRoute(async (req, res) => res.status(201).json({ plan: await createPlan(req.auth!.accountId, req.body) })));
trainingRouter.get('/plans/:id', asyncRoute(async (req, res) => res.json({ plan: await getPlan(req.auth!.accountId, parseId(req.params.id)) })));
trainingRouter.patch('/plans/:id', ...unsafe, validateBody(planUpdateSchema), asyncRoute(async (req, res) => res.json({ plan: await updatePlan(req.auth!.accountId, parseId(req.params.id), req.body) })));
trainingRouter.post('/plans/:id/archive', ...unsafe, validateBody(archiveSchema), asyncRoute(async (req, res) => res.json({ plan: await archivePlan(req.auth!.accountId, parseId(req.params.id), req.body) })));
trainingRouter.post('/plans/:id/restore', ...unsafe, validateBody(archiveSchema), asyncRoute(async (req, res) => res.json({ plan: await archivePlan(req.auth!.accountId, parseId(req.params.id), req.body, true) })));

trainingRouter.get('/history', asyncRoute(async (req, res) => res.json(await listHistory(req.auth!.accountId, parseQuery(historyQuerySchema, req.query, 'Training history filters are invalid.')))));
trainingRouter.get('/progress/exercises/:id', asyncRoute(async (req, res) => res.json({ progress: await exerciseProgress(req.auth!.accountId, parseId(req.params.id), parseQuery(progressQuerySchema, req.query, 'Progress date range is invalid.')) })));
trainingRouter.get('/sessions/:id', asyncRoute(async (req, res) => res.json({ session: await getSession(req.auth!.accountId, parseId(req.params.id)) })));
trainingRouter.patch('/sessions/:id', ...unsafe, validateBody(sessionUpdateSchema), asyncRoute(async (req, res) => res.json({ session: await updateSession(req.auth!.accountId, parseId(req.params.id), req.body) })));
trainingRouter.post('/sessions/:id/finalize', ...unsafe, validateBody(finalizeSchema), asyncRoute(async (req, res) => res.json({ session: await finalizeSession(req.auth!.accountId, parseId(req.params.id), req.body) })));
trainingRouter.post('/sessions/:id/corrections', ...unsafe, validateBody(correctSchema), asyncRoute(async (req, res) => res.status(201).json({ session: await correctSession(req.auth!.accountId, parseId(req.params.id), req.body) })));
trainingRouter.post('/sessions/:id/recover', ...unsafe, validateBody(recoverySchema), asyncRoute(async (req, res) => res.status(201).json({ session: await recoverSession(req.auth!.accountId, parseId(req.params.id), req.body) })));

trainingRouter.post('/sessions', ...unsafe, validateBody(sessionCreateSchema), asyncRoute(async (req, res) => res.status(201).json({ session: await createSession(req.auth!.accountId, req.body) })));
