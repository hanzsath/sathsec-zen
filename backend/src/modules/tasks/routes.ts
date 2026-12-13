import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { validateBody } from '../../middleware/validate.js';
import { validateCsrf, validateOrigin } from '../auth/middleware.js';
import {
  archiveTaskSchema, categoryCreateSchema, categoryListQuerySchema, categoryUpdateSchema, correctTaskOutcomeSchema, createTaskSchema,
  deleteTaskSchema, recoveryTaskSchema, taskListQuerySchema, updateTaskSchema,
} from './schemas.js';
import { archiveTask, correctTaskOutcome, createCategory, createTask, deactivateCategory, deleteTask, getTask, listCategories, listTaskOutcomes, listTasks, recoverTask, summarizeTasks, updateCategory, updateTask } from './service.js';

export const tasksRouter = Router();
export const categoriesRouter = Router();

const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => {
  Promise.resolve(handler(request, response, next)).catch(next);
};
const idParam = z.uuid();
const protectedUnsafe = [validateOrigin, validateCsrf];

tasksRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
categoriesRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });

tasksRouter.get('/summary', asyncRoute(async (request, response) => {
  response.json({ summary: await summarizeTasks(request.auth!.accountId) });
}));

tasksRouter.get('/', asyncRoute(async (request, response) => {
  const parsed = taskListQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task filters are invalid.');
  response.json(await listTasks(request.auth!.accountId, parsed.data));
}));

tasksRouter.post('/', ...protectedUnsafe, validateBody(createTaskSchema), asyncRoute(async (request, response) => {
  const task = await createTask(request.auth!.accountId, request.body);
  response.status(201).json({ task });
}));

tasksRouter.get('/:id', asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task identifier is invalid.');
  response.json({ task: await getTask(request.auth!.accountId, parsedId.data) });
}));

tasksRouter.get('/:id/outcomes', asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task identifier is invalid.');
  response.json(await listTaskOutcomes(request.auth!.accountId, parsedId.data));
}));

tasksRouter.post('/:id/recover', ...protectedUnsafe, validateBody(recoveryTaskSchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task identifier is invalid.');
  response.status(201).json(await recoverTask(request.auth!.accountId, parsedId.data, request.body));
}));

tasksRouter.post('/:id/outcomes/correct', ...protectedUnsafe, validateBody(correctTaskOutcomeSchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task identifier is invalid.');
  response.json(await correctTaskOutcome(request.auth!.accountId, parsedId.data, request.body));
}));

tasksRouter.post('/:id/archive', ...protectedUnsafe, validateBody(archiveTaskSchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task identifier is invalid.');
  response.json({ task: await archiveTask(request.auth!.accountId, parsedId.data, request.body) });
}));

tasksRouter.post('/:id/restore', ...protectedUnsafe, validateBody(archiveTaskSchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task identifier is invalid.');
  response.json({ task: await archiveTask(request.auth!.accountId, parsedId.data, request.body, true) });
}));

tasksRouter.patch('/:id', ...protectedUnsafe, validateBody(updateTaskSchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task identifier is invalid.');
  response.json({ task: await updateTask(request.auth!.accountId, parsedId.data, request.body) });
}));

tasksRouter.delete('/:id', ...protectedUnsafe, validateBody(deleteTaskSchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Task identifier is invalid.');
  await deleteTask(request.auth!.accountId, parsedId.data, request.body.expectedUpdatedAt);
  response.status(204).end();
}));

categoriesRouter.get('/', asyncRoute(async (request, response) => {
  const parsed = categoryListQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Category filters are invalid.');
  response.json(await listCategories(request.auth!.accountId, parsed.data.includeInactive === 'true'));
}));

categoriesRouter.post('/', ...protectedUnsafe, validateBody(categoryCreateSchema), asyncRoute(async (request, response) => {
  response.status(201).json({ category: await createCategory(request.auth!.accountId, request.body) });
}));

categoriesRouter.patch('/:id', ...protectedUnsafe, validateBody(categoryUpdateSchema), asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Category identifier is invalid.');
  response.json({ category: await updateCategory(request.auth!.accountId, parsedId.data, request.body) });
}));

categoriesRouter.delete('/:id', ...protectedUnsafe, asyncRoute(async (request, response) => {
  const parsedId = idParam.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Category identifier is invalid.');
  await deactivateCategory(request.auth!.accountId, parsedId.data);
  response.status(204).end();
}));
