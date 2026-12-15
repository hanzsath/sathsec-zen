import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const expectedHost = 'sathsec-zen-reminders-it-db';
const expectedDatabase = 'sathsec_zen_reminders_it';
const expectedMarker = 'sathsec-zen-reminders-integration-only';
const expectedRoles = new Map([
  ['migrator', 'sathsec_zen_reminders_it_migrator'],
  ['runtime', 'sathsec_zen_reminders_it_runtime'],
  ['bootstrap', 'sathsec_zen_reminders_it_bootstrap'],
]);
const mode = process.argv[2];
if (mode === 'configure-bootstrap') {
  if (process.env.ZEN_REMINDERS_IT_APPROVED !== 'yes' || process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL?.includes(`@${expectedHost}:5432/${expectedDatabase}?`)) {
    throw new Error('Refusing reminders bootstrap grant configuration outside the approved isolated migration connection.');
  }
  const url = new URL(process.env.DATABASE_URL);
  if (decodeURIComponent(url.username) !== expectedRoles.get('migrator')) throw new Error('Refusing reminders bootstrap grant configuration with a non-migrator role.');
  const pool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 5000 });
  try {
    const identity = await pool.query(`SELECT current_database() AS database, current_user AS role, shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()`);
    const row = identity.rows[0];
    if (!row || row.database !== expectedDatabase || row.role !== expectedRoles.get('migrator') || row.marker !== expectedMarker) throw new Error('Refusing bootstrap grant: isolated database identity mismatch.');
    await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.accounts, public.app_settings, public.sessions TO sathsec_zen_reminders_it_bootstrap');
  } finally { await pool.end(); }
  process.stdout.write('Restricted synthetic-owner bootstrap table grants configured; no secret values displayed.\n');
  process.exit(0);
}

const expectedRole = expectedRoles.get(mode);
if (process.env.ZEN_REMINDERS_IT_APPROVED !== 'yes' || process.env.NODE_ENV !== 'test' || !expectedRole) {
  throw new Error('Refusing reminders integration database access without the explicit test approval flag and role mode.');
}
let url;
try { url = new URL(mode === 'bootstrap' ? process.env.ZEN_REMINDERS_IT_BOOTSTRAP_URL ?? '' : process.env.DATABASE_URL ?? ''); }
catch { throw new Error('Reminders integration database URL is unavailable.'); }
if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.hostname !== expectedHost || url.port !== '5432' || url.pathname !== `/${expectedDatabase}` || decodeURIComponent(url.username) !== expectedRole) {
  throw new Error('Refusing reminders integration database connection: target host, port, database, or role mismatch.');
}
const pool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 5000 });
try {
  const tablePrivilegeSelect = mode === 'migrator'
    ? 'false AS can_read_migrations, false AS can_insert_account, false AS can_insert_routine'
    : `has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS can_read_migrations,
       has_table_privilege(current_user, 'public.accounts', 'INSERT') AS can_insert_account,
       has_table_privilege(current_user, 'public.routines', 'INSERT') AS can_insert_routine`;
  const result = await pool.query(`
    SELECT current_database() AS database, current_user AS role,
      shobj_description(oid, 'pg_database') AS marker,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
      has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_database,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_schema,
      ${tablePrivilegeSelect}
    FROM pg_database WHERE datname = current_database()
  `);
  const identity = result.rows[0];
  if (!identity || identity.database !== expectedDatabase || identity.role !== expectedRole || identity.marker !== expectedMarker || identity.superuser) {
    throw new Error('Refusing reminders integration database access: live database identity or role mismatch.');
  }
  if (identity.can_create_database || (mode === 'migrator' ? !identity.can_create_schema : identity.can_create_schema || identity.can_read_migrations)) {
    throw new Error('Refusing reminders integration database access: role has excessive database, schema, or migration-table privileges.');
  }
  if (mode === 'runtime' && !identity.can_insert_routine) {
    throw new Error('Refusing reminders integration database access: runtime application grants are unexpected.');
  }
  if (mode === 'bootstrap' && (!identity.can_insert_account || identity.can_insert_routine)) {
    throw new Error('Refusing reminders integration database access: bootstrap grants are not restricted as expected.');
  }
  const address = await pool.query('SELECT current_setting(\'port\') AS port');
  if (address.rows[0]?.port !== '5432') throw new Error('Refusing reminders integration database access: server port mismatch.');
  process.stdout.write(`Reminders integration database verified: ${identity.database}; role=${identity.role}; marker valid; privileges restricted; no secrets displayed.\n`);
} finally { await pool.end(); }
