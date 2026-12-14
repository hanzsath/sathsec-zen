import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const mode = process.argv[2];
const approved = process.env.ZEN_KNOWLEDGE_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
const expectedHost = 'sathsec-zen-knowledge-it-db';
const expectedDatabase = 'sathsec_zen_knowledge_it';
const expectedRoles = {
  migrator: 'sathsec_zen_knowledge_it_migrator',
  runtime: 'sathsec_zen_knowledge_it_runtime',
  bootstrap: 'sathsec_zen_knowledge_it_bootstrap',
};
if (!approved || !expectedRoles[mode]) throw new Error('Refusing Knowledge DB preflight outside the approved isolated profile.');
const url = new URL(process.env.DATABASE_URL ?? '');
if (url.hostname !== expectedHost || url.port !== '5432' || url.pathname !== `/${expectedDatabase}` || decodeURIComponent(url.username) !== expectedRoles[mode]) {
  throw new Error('Refusing Knowledge DB preflight: exact isolated database identity mismatch.');
}
const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
try {
  const rows = await client.$queryRaw`SELECT current_database() AS database, current_user AS role, shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  const row = rows[0];
  if (row?.database !== expectedDatabase || row.role !== expectedRoles[mode] || row.marker !== 'sathsec-zen-knowledge-integration-only') {
    throw new Error('Refusing Knowledge DB preflight: isolated identity marker or role mismatch.');
  }
  process.stdout.write(`Verified isolated Knowledge database; role=${row.role}; mode=${mode}.\n`);
} finally {
  await client.$disconnect();
}
