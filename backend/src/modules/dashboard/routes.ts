import { Router, type RequestHandler } from 'express';
import { getDashboardSummary } from './service.js';

export const dashboardRouter = Router();
const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => {
  Promise.resolve(handler(request, response, next)).catch(next);
};

dashboardRouter.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store, private');
  response.set('Pragma', 'no-cache');
  next();
});

dashboardRouter.get('/summary', asyncRoute(async (request, response) => {
  response.json(await getDashboardSummary(request.auth!.accountId));
}));
