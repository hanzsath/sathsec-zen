import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { writeFile, readFile } from 'node:fs/promises';

const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const expectedHost = 'sathsec-zen-archive-it-db';
const expectedDb = 'sathsec_zen_archive_it';
const expectedRole = 'sathsec_zen_timetable_it_runtime';
const expectedMarker = 'sathsec-zen-archive-integration-only';
const snapshotPath = '/run/archive-artifacts/pre-migration-fixtures.json';
if (process.env.ZEN_ARCHIVE_IT_APPROVED !== 'yes' || process.env.NODE_ENV !== 'test' || process.env.ZEN_ARCHIVE_IT_PROFILE !== 'm54b-archive') {
  throw new Error('Refusing archive fixture operation without the explicit isolated test profile.');
}
const url = new URL(process.env.DATABASE_URL ?? '');
if (url.hostname !== expectedHost || url.port !== '5432' || url.pathname !== `/${expectedDb}` || decodeURIComponent(url.username) !== expectedRole) {
  throw new Error('Refusing archive fixture operation: exact isolated database identity mismatch.');
}
const pool = new Pool({ connectionString: url.toString(), max: 2, connectionTimeoutMillis: 5000 });

async function assertIdentity(client) {
  const { rows } = await client.query(`SELECT current_database() AS database, current_user AS role,
    shobj_description(oid, 'pg_database') AS marker,
    has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_database,
    has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_schema,
    has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS can_read_migrations
    FROM pg_database WHERE datname=current_database()`);
  const id = rows[0];
  if (!id || id.database !== expectedDb || id.role !== expectedRole || id.marker !== expectedMarker || id.can_create_database || id.can_create_schema || id.can_read_migrations) {
    throw new Error('Refusing archive fixtures: database identity or restricted runtime privileges failed.');
  }
}

async function snapshot(client, requireArchiveColumn) {
  const columns = await client.query("SELECT column_name, data_type, datetime_precision, is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='routines' AND column_name='archived_at'");
  if (requireArchiveColumn && (columns.rowCount !== 1 || columns.rows[0].data_type !== 'timestamp with time zone' || columns.rows[0].datetime_precision !== 3 || columns.rows[0].is_nullable !== 'YES')) {
    throw new Error('Archive column does not match nullable TIMESTAMPTZ(3).');
  }
  if (!requireArchiveColumn && columns.rowCount !== 0) throw new Error('Stage A unexpectedly includes archived_at before the approved migration.');
  const tables = {};
  for (const [name, query] of Object.entries({
    accounts: 'SELECT id::text, singleton_key, username, display_name, created_at, updated_at FROM accounts ORDER BY id',
    settings: 'SELECT id::text, account_id::text, timezone FROM app_settings ORDER BY id',
    categories: 'SELECT id::text, account_id::text, name, color, active, sort_order FROM categories ORDER BY id',
    routines: 'SELECT id::text, account_id::text, title, active, created_at, updated_at FROM routines ORDER BY id',
    versions: 'SELECT id::text, routine_id::text, version, effective_start, effective_end, weekdays, start_time, end_time, description, category_id::text, color FROM routine_versions ORDER BY routine_id, version',
    exceptions: 'SELECT id::text, routine_version_id::text, occurrence_date, kind, replacement_date, replacement_start_time, replacement_end_time FROM routine_exceptions ORDER BY id',
    occurrences: 'SELECT id::text, routine_version_id::text, occurrence_date, scheduled_date, start_time, end_time, status, completed_at FROM routine_occurrences ORDER BY id',
    constraints: "SELECT conrelid::regclass::text AS table_name, conname, contype, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY conrelid::regclass::text, conname",
    indexes: "SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename, indexname",
  })) {
    tables[name] = (await client.query(query)).rows;
  }
  if (requireArchiveColumn) {
    const archived = await client.query('SELECT count(*)::int AS count FROM routines WHERE archived_at IS NOT NULL');
    if (archived.rows[0].count !== 0) throw new Error('Existing routines were unexpectedly classified as archived.');
  }
  return tables;
}

const mode = process.argv[2];
const client = await pool.connect();
try {
  await assertIdentity(client);
  if (mode === 'create') {
    const hasColumn = await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='routines' AND column_name='archived_at'");
    if (hasColumn.rowCount !== 0) throw new Error('Refusing Stage A fixture setup after archive migration.');
    const existing = await client.query('SELECT (SELECT count(*) FROM accounts) AS accounts, (SELECT count(*) FROM routines) AS routines, (SELECT count(*) FROM categories) AS categories');
    if (Number(existing.rows[0].accounts) || Number(existing.rows[0].routines) || Number(existing.rows[0].categories)) throw new Error('Refusing Stage A fixture creation in a non-empty database.');
    const account = randomUUID();
    const category = randomUUID();
    const activeRoutine = randomUUID();
    const disabledRoutine = randomUUID();
    const firstVersion = randomUUID();
    const latestVersion = randomUUID();
    const disabledVersion = randomUUID();
    const exception = randomUUID();
    const occurrence = randomUUID();
    await client.query('BEGIN');
    await client.query(`INSERT INTO accounts (id,singleton_key,username,display_name,password_hash,created_at,updated_at) VALUES ($1,1,$2,'Synthetic archive owner','synthetic-fixture-only',now(),now())`, [account, `archive-it-${account}`]);
    await client.query('INSERT INTO app_settings (id,account_id,timezone,created_at,updated_at) VALUES ($1,$2,$3,now(),now())', [randomUUID(), account, 'Asia/Colombo']);
    await client.query('INSERT INTO categories (id,account_id,name,color,active,sort_order,created_at) VALUES ($1,$2,$3,$4,true,10,now())', [category, account, 'Archive fixture category', '#FBBF24']);
    await client.query('INSERT INTO routines (id,account_id,title,active,created_at,updated_at) VALUES ($1,$2,$3,true,now(),now()),($4,$2,$5,false,now(),now())', [activeRoutine, account, 'Synthetic active routine', disabledRoutine, 'Synthetic disabled routine']);
    await client.query(`INSERT INTO routine_versions (id,routine_id,version,effective_start,effective_end,weekdays,start_time,end_time,description,category_id,color,created_at)
      VALUES ($1,$2,1,'2026-10-01','2026-10-31',ARRAY[1,3]::int[],'09:00','10:00','Synthetic historical version',$6,'#FBBF24',now()),
      ($3,$2,2,'2026-11-01',NULL,ARRAY[2]::int[],'10:00','11:00','Synthetic current version',$6,'#818CF8',now()),
      ($4,$5,1,'2026-10-01',NULL,ARRAY[5]::int[],'12:00','13:00','Synthetic disabled routine',$6,'#34D399',now())`, [firstVersion, activeRoutine, latestVersion, disabledVersion, disabledRoutine, category]);
    await client.query("INSERT INTO routine_exceptions (id,routine_version_id,occurrence_date,kind,created_at) VALUES ($1,$2,'2026-10-07','SKIP',now())", [exception, firstVersion]);
    await client.query("INSERT INTO routine_occurrences (id,routine_version_id,occurrence_date,scheduled_date,start_time,end_time,status,completed_at,created_at) VALUES ($1,$2,'2026-10-05','2026-10-05','09:00','10:00','COMPLETED','2026-10-05T05:00:00Z',now())", [occurrence, firstVersion]);
    await client.query('COMMIT');
    const data = { ids: { account, category, activeRoutine, disabledRoutine, firstVersion, latestVersion, disabledVersion, exception, occurrence }, snapshot: await snapshot(client, false) };
    await writeFile(snapshotPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(`Stage A created synthetic fixtures: routines=2, versions=3, categories=1, exceptions=1, occurrences=1. Snapshot saved without credentials.\n`);
  } else if (mode === 'compare-and-clean') {
    const baseline = JSON.parse(await readFile(snapshotPath, 'utf8'));
    const after = await snapshot(client, true);
    if (JSON.stringify(after) !== JSON.stringify(baseline.snapshot)) throw new Error('Migration changed pre-existing fixture, constraint, or index data.');
    const { account, category, activeRoutine, disabledRoutine, firstVersion, latestVersion, disabledVersion, exception, occurrence } = baseline.ids;
    await client.query('BEGIN');
    await client.query('DELETE FROM routine_occurrences WHERE id=$1', [occurrence]);
    await client.query('DELETE FROM routine_exceptions WHERE id=$1', [exception]);
    await client.query('DELETE FROM routine_versions WHERE id=ANY($1::uuid[])', [[firstVersion, latestVersion, disabledVersion]]);
    await client.query('DELETE FROM routines WHERE id=ANY($1::uuid[])', [[activeRoutine, disabledRoutine]]);
    await client.query('DELETE FROM categories WHERE id=$1', [category]);
    await client.query('DELETE FROM app_settings WHERE account_id=$1', [account]);
    await client.query('DELETE FROM accounts WHERE id=$1', [account]);
    await client.query('COMMIT');
    const remaining = await client.query('SELECT (SELECT count(*) FROM accounts) AS accounts, (SELECT count(*) FROM routines) AS routines, (SELECT count(*) FROM categories) AS categories');
    if (Object.values(remaining.rows[0]).some((value) => Number(value) !== 0)) throw new Error('Synthetic Stage A fixtures were not fully cleaned.');
    process.stdout.write('Stage B preserved all pre-migration fixture identities, values, constraints and indexes; archive_at is NULL on all legacy routines; exact synthetic fixtures were removed.\n');
  } else throw new Error('Expected create or compare-and-clean mode.');
} catch (error) {
  try { await client.query('ROLLBACK'); } catch {}
  throw error;
} finally { client.release(); await pool.end(); }
