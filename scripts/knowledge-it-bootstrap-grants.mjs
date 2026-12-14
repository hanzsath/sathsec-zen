import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const url = new URL(process.env.DATABASE_URL ?? '');
if (url.hostname !== 'sathsec-zen-knowledge-it-db' || url.pathname !== '/sathsec_zen_knowledge_it' || decodeURIComponent(url.username) !== 'sathsec_zen_knowledge_it_migrator') {
  throw new Error('Refusing to apply isolated Knowledge fixture grants to a non-test target.');
}
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
try { await prisma.$executeRawUnsafe('GRANT SELECT, INSERT ON TABLE accounts, app_settings, sessions TO sathsec_zen_knowledge_it_bootstrap'); }
finally { await prisma.$disconnect(); }
