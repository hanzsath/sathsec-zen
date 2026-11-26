import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

export const prisma = new PrismaClient({ adapter,
  log: [{ emit: 'event', level: 'error' }],
});

prisma.$on('error', () => logger.error('Prisma client error'));

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
