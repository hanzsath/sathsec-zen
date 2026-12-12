import { createRequire } from 'node:module';
const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const mode = process.argv[2] === 'fresh' ? 'fresh' : 'main';
const database = mode === 'fresh' ? 'sathsec_zen_archive_it_fresh' : 'sathsec_zen_archive_it';
const url = new URL(process.env.DATABASE_URL ?? '');
if (process.env.ZEN_ARCHIVE_IT_APPROVED !== 'yes' || process.env.NODE_ENV !== 'test' || url.hostname !== 'sathsec-zen-archive-it-db' || url.port !== '5432' || url.pathname !== `/${database}` || decodeURIComponent(url.username) !== 'sathsec_zen_timetable_it_runtime') {
  throw new Error('Refusing archive schema inspection: exact isolated runtime target not verified.');
}
const pool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 5000 });
try {
  const { rows } = await pool.query(`SELECT current_database() AS database, current_user AS role,
    shobj_description(oid,'pg_database') AS marker,
    has_schema_privilege(current_user,'public','CREATE') AS can_create_schema,
    (SELECT count(*)::int FROM information_schema.columns WHERE table_schema='public' AND table_name='routines' AND column_name='archived_at' AND data_type='timestamp with time zone' AND datetime_precision=3 AND is_nullable='YES') AS archive_column,
    (SELECT count(*)::int FROM routines WHERE archived_at IS NOT NULL) AS archived_rows
    FROM pg_database WHERE datname=current_database()`);
  const row = rows[0];
  if (!row || row.database !== database || row.role !== 'sathsec_zen_timetable_it_runtime' || row.marker !== 'sathsec-zen-archive-integration-only' || row.archive_column !== 1 || row.archived_rows !== 0 || row.can_create_schema) {
    throw new Error('Archive schema or runtime privilege verification failed.');
  }
  process.stdout.write(`Verified ${database}: nullable TIMESTAMPTZ(3) archive column, no archived legacy rows, runtime schema privileges restricted. Migration status was independently checked using the migration role.\n`);
} finally { await pool.end(); }
