import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const host = 'sathsec-zen-archive-it-db';
const database = process.env.ZEN_ARCHIVE_IT_DATABASE === 'fresh' ? 'sathsec_zen_archive_it_fresh' : 'sathsec_zen_archive_it';
const marker = 'sathsec-zen-archive-integration-only';
const roles = { migrator: 'sathsec_zen_timetable_it_migrator', runtime: 'sathsec_zen_timetable_it_runtime', bootstrap: 'sathsec_zen_timetable_it_bootstrap' };
const mode = process.argv[2];
const expectedRole = mode === 'configure-bootstrap' ? roles.migrator : roles[mode];
if (process.env.ZEN_ARCHIVE_IT_APPROVED !== 'yes' || process.env.NODE_ENV !== 'test' || !expectedRole) {
  throw new Error('Refusing M5.4B database access without its explicit test marker and role mode.');
}
let url;
try { url = new URL(process.env.DATABASE_URL ?? ''); } catch { throw new Error('Archive test database URL is unavailable.'); }
if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== host || url.port !== '5432' || url.pathname !== `/${database}` || decodeURIComponent(url.username) !== expectedRole) {
  throw new Error('Refusing M5.4B database access: exact host, port, database or role mismatch.');
}
const pool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 5000 });
try {
  const result = await pool.query(`
    SELECT current_database() AS database, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
      has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_database,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_schema,
      CASE WHEN to_regclass('public._prisma_migrations') IS NULL THEN false ELSE has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') END AS can_read_migrations,
      CASE WHEN to_regclass('public.routines') IS NULL THEN false ELSE has_table_privilege(current_user, 'public.routines', 'INSERT') END AS can_insert_routines,
      CASE WHEN to_regclass('public.accounts') IS NULL THEN false ELSE has_table_privilege(current_user, 'public.accounts', 'INSERT') END AS can_insert_accounts
    FROM pg_database WHERE datname = current_database()`);
  const identity = result.rows[0];
  if (!identity || identity.database !== database || identity.role !== expectedRole || identity.marker !== marker || identity.superuser || identity.can_create_database) {
    throw new Error('Refusing M5.4B database access: live database marker, identity or role mismatch.');
  }
  if (mode === 'configure-bootstrap') {
    if (!identity.can_create_schema) throw new Error('Bootstrap grant configuration requires the isolated migration role.');
    await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.accounts, public.app_settings, public.sessions TO sathsec_zen_timetable_it_bootstrap');
    process.stdout.write(`Restricted synthetic-owner bootstrap grants configured for ${database}.\n`);
  } else if (mode === 'migrator' && !identity.can_create_schema) throw new Error('Migration role lacks required isolated schema privilege.');
  if ((mode === 'runtime' || mode === 'bootstrap') && (identity.can_create_schema || identity.can_read_migrations)) throw new Error('Application role has excessive schema or migration metadata privileges.');
  if (mode === 'runtime' && !identity.can_insert_routines) throw new Error('Runtime role lacks expected application table grants.');
  if (mode === 'bootstrap' && (!identity.can_insert_accounts || identity.can_insert_routines)) throw new Error('Bootstrap role grants exceed owner fixture creation scope.');
  const port = await pool.query("SELECT current_setting('port') AS port");
  if (port.rows[0]?.port !== '5432') throw new Error('Refusing M5.4B database access: server port mismatch.');
  process.stdout.write(`Verified isolated M5.4B target ${database}; role=${expectedRole}; marker and privileges valid.\n`);
} finally { await pool.end(); }
