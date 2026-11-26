import { Router } from 'express';
import { prisma } from '../../db/prisma.js';
import { logger } from '../../config/logger.js';

export const healthRouter = Router();

healthRouter.get('/live', (_request, response) => {
  response.status(200).json({ status: 'ok' });
});

healthRouter.get('/ready', async (_request, response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    response.status(200).json({ status: 'ok' });
  } catch (error) {
    logger.warn({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Readiness check failed');
    response.status(503).json({ status: 'unavailable' });
  }
});
