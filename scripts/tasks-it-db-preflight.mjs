import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');

const expectedHost = 'sathsec-zen-tasks-it-db';
const expectedDatabase = 'sathsec_zen_tasks_it';
const expectedMarker = 'sathsec-zen-tasks-integration-only';
const expectedRoles = new Map([['migrator', 'sathsec_zen_tasks_it_migrator'], ['runtime', 'sathsec_zen_tasks_it_app']]);
const mode = process.argv[2];
const expectedRole = expectedRoles.get(mode);
if (process.env.ZEN_TASKS_IT_APPROVED !== 'yes' || process.env.NODE_ENV !== 'test' || !expectedRole) {
  throw new Error('Refusing task integration database access without the explicit test approval flag and role mode.');
}
let url;
try { url = new URL(process.env.DATABASE_URL ?? ''); }
catch { throw new Error('Task integration database URL is unavailable.'); }
if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') throw new Error('Task integration database URL scheme is invalid.');
if (url.hostname !== expectedHost || url.port !== '5432' || url.pathname !== `/${expectedDatabase}` || decodeURIComponent(url.username) !== expectedRole) {
  throw new Error('Refusing task integration database connection: target host, port, database, or role mismatch.');
}

const pool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 5000 });
try {
  const result = await pool.query(`
    SELECT current_database() AS database, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
      has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_database,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_schema
    FROM pg_database WHERE datname = current_database()
  `);
  const identity = result.rows[0];
  if (!identity || identity.database !== expectedDatabase || identity.role !== expectedRole || identity.marker !== expectedMarker || identity.superuser) {
    throw new Error('Refusing task integration database access: live server identity or marker mismatch.');
  }
  if (mode === 'runtime' && (identity.can_create_database || identity.can_create_schema)) {
    throw new Error('Task runtime role unexpectedly has database or schema creation privileges.');
  }
  process.stdout.write(`Task integration database verified: ${identity.database}; role=${identity.role}; marker valid; no secrets displayed.\n`);
} finally {
  await pool.end();
}
