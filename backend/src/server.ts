import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { disconnectDatabase } from './db/prisma.js';
import { assertKnowledgeStorageReady } from './modules/knowledge/storage.js';
import { assertMaintenanceControlReady } from './middleware/maintenance.js';

assertMaintenanceControlReady();
await assertKnowledgeStorageReady();
const server = app.listen(env.API_PORT, '0.0.0.0', () => logger.info({ port: env.API_PORT }, 'API server listening'));

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown started');
  const timeout = setTimeout(() => {
    logger.error('Graceful shutdown timed out');
    process.exitCode = 1;
    server.closeAllConnections();
  }, 10_000);
  timeout.unref();
  server.close(async (error) => {
    try {
      await disconnectDatabase();
      if (error) throw error;
      process.exitCode = 0;
    } catch (shutdownError) {
      logger.error({ err: shutdownError }, 'Graceful shutdown failed');
      process.exitCode = 1;
    } finally {
      clearTimeout(timeout);
    }
  });
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
