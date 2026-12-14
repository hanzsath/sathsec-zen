import { createRequire } from 'node:module';
import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';

const execFileAsync = promisify(execFile);
const require = createRequire(`${process.cwd()}/package.json`);
const { Pool } = require('pg');
const approval = process.env.ZEN_KNOWLEDGE_IT_APPROVED === 'yes' && process.env.NODE_ENV === 'test';
const host = 'sathsec-zen-knowledge-it-db';
const marker = 'sathsec-zen-knowledge-integration-only';
const prefix = 'sathsec_zen_kb_check_';
if (!approval) throw new Error('Refusing Knowledge migration experiments outside the authorized disposable profile.');
const bootstrapPassword = (await readFile('/run/secrets/knowledge_it_bootstrap_password', 'utf8')).trim();
const migratorPassword = (await readFile('/run/secrets/knowledge_it_migrator_password', 'utf8')).trim();
const admin = new Pool({ connectionString: `postgresql://sathsec_zen_knowledge_it_admin:${encodeURIComponent(bootstrapPassword)}@${host}:5432/postgres`, max: 2 });
const root = resolve('/workspace');
const migrationsRoot = resolve(root, 'backend/prisma/migrations');
const sourceDirs = (await readdir(migrationsRoot, { withFileTypes: true })).filter((item) => item.isDirectory()).map((item) => item.name).sort();
if (sourceDirs.length !== 8 || sourceDirs.at(-1) !== '20261216100000_knowledge_base') throw new Error('Unexpected migration inventory for isolated Knowledge checks.');
const created = new Set();
const workspaces = [];
const pools = new Set();
const checkedOutClients = new Set();

function createPool(options) {
  const pool = new Pool(options);
  pool.on('error', (error) => console.error(`Isolated PostgreSQL background connection error (${error.code ?? 'unknown'}).`));
  pools.add(pool);
  return pool;
}

async function createDatabase(suffix) {
  const name = `${prefix}${suffix}`;
  if (!/^sathsec_zen_kb_check_[a-z]+$/.test(name)) throw new Error('Invalid isolated test database name.');
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [name]);
  if (exists.rowCount) throw new Error(`Refusing pre-existing isolated check database ${name}.`);
  await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0 OWNER sathsec_zen_knowledge_it_migrator`);
  created.add(name);
  await admin.query(`GRANT CONNECT ON DATABASE "${name}" TO sathsec_zen_knowledge_it_bootstrap, sathsec_zen_knowledge_it_runtime`);
  await admin.query(`REVOKE ALL ON DATABASE "${name}" FROM PUBLIC`);
  await admin.query(`COMMENT ON DATABASE "${name}" IS '${marker}'`);
  const db = createPool({ connectionString: `postgresql://sathsec_zen_knowledge_it_migrator:${encodeURIComponent(migratorPassword)}@${host}:5432/${name}`, max: 2 });
  await db.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await db.query('ALTER SCHEMA public OWNER TO sathsec_zen_knowledge_it_migrator');
  await db.query('GRANT USAGE, CREATE ON SCHEMA public TO sathsec_zen_knowledge_it_migrator');
  await db.query('GRANT USAGE ON SCHEMA public TO sathsec_zen_app, sathsec_zen_knowledge_it_bootstrap');
  await db.query('ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_knowledge_it_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sathsec_zen_app');
  await db.query('ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_knowledge_it_migrator IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO sathsec_zen_app');
  await db.end();
  const identity = await admin.query('SELECT datname, shobj_description(oid,\'pg_database\') marker FROM pg_database WHERE datname=$1', [name]);
  if (identity.rows[0]?.marker !== marker) throw new Error(`Isolated database marker failed for ${name}.`);
  return name;
}

async function migrationWorkspace(label, count = 8, inject = false) {
  const base = await mkdtemp(`/tmp/sathsec-zen-kb-migration-${label}-`);
  workspaces.push(base);
  const migrationPath = join(base, 'migrations');
  await mkdir(migrationPath);
  for (const dir of sourceDirs.slice(0, count)) await cp(join(migrationsRoot, dir), join(migrationPath, dir), { recursive: true });
  await cp(join(migrationsRoot, 'migration_lock.toml'), join(migrationPath, 'migration_lock.toml'));
  if (inject) {
    const file = join(migrationPath, sourceDirs[7], 'migration.sql');
    const source = await readFile(file, 'utf8');
    if (!source.endsWith('COMMIT;\n')) throw new Error('Expected the approved migration transaction to end in COMMIT.');
    await writeFile(file, `${source.slice(0, -'COMMIT;\n'.length)}SELECT 1 / 0;\nCOMMIT;\n`, { mode: 0o600 });
  }
  const configDirectory = process.env.ZEN_KNOWLEDGE_IT_CONFIG_DIR;
  if (!configDirectory || !configDirectory.startsWith('/workspace/.knowledge-it-configs')) throw new Error('Temporary Prisma config directory is outside the isolated workspace mount.');
  const config = join(configDirectory, `${label}.config.ts`);
  const sourceConfig = await readFile(join(root, 'prisma.config.ts'), 'utf8');
  const rewritten = sourceConfig
    .replace("schema: 'backend/prisma/schema.prisma'", `schema: ${JSON.stringify(join(root, 'backend/prisma/schema.prisma'))}`)
    .replace("path: 'backend/prisma/migrations'", `path: ${JSON.stringify(migrationPath)}`);
  if (rewritten === sourceConfig) throw new Error('Could not construct isolated Prisma migration config.');
  await writeFile(config, rewritten, { mode: 0o600 });
  return { migrationPath, config };
}

function dbUrl(name, role = 'sathsec_zen_knowledge_it_migrator', password = migratorPassword) {
  return `postgresql://${role}:${encodeURIComponent(password)}@${host}:5432/${name}?schema=public`;
}

async function prisma(name, config, command, expectedSuccess = true, timeout = 30000) {
  const env = { ...process.env, DATABASE_URL: dbUrl(name), DIRECT_URL: dbUrl(name), ZEN_KNOWLEDGE_IT_APPROVED: 'yes', NODE_ENV: 'test' };
  const started = Date.now();
  const commandArgs = Array.isArray(command) ? command : [command];
  try {
    const result = await execFileAsync('node_modules/.bin/prisma', ['migrate', ...commandArgs, '--config', config], { cwd: root, env, timeout, maxBuffer: 2_000_000 });
    if (!expectedSuccess) throw new Error(`Prisma migrate ${commandArgs.join(' ')} unexpectedly succeeded for ${name}.`);
    return { output: `${result.stdout}\n${result.stderr}`, elapsedMs: Date.now() - started, code: 0 };
  } catch (error) {
    if (expectedSuccess) throw error;
    const value = error && typeof error === 'object' ? error : {};
    const output = `${value.stdout ?? ''}\n${value.stderr ?? ''}`;
    return { output, elapsedMs: Date.now() - started, code: Number(value.code ?? 1) };
  }
}

try {
  // Seven-to-eight upgrade with a synthetic M9 exercise record.
  const upgradeDb = await createDatabase('upgrade');
  const upgrade = await migrationWorkspace('upgrade', 7);
  await prisma(upgradeDb, upgrade.config, 'deploy');
  const upgradePool = createPool({ connectionString: dbUrl(upgradeDb), max: 1 });
  const accountId = 'c01d0000-0000-4000-8000-000000000001';
  const exerciseId = 'c01d0000-0000-4000-8000-000000000002';
  const now = new Date().toISOString();
  await upgradePool.query(`INSERT INTO accounts(id,singleton_key,username,display_name,password_hash,created_at,updated_at) VALUES($1,1,'kb-upgrade-fixture','Synthetic Upgrade','not-a-login-credential',$2,$2)`, [accountId, now]);
  await upgradePool.query(`INSERT INTO training_exercises(id,account_id,name,type,tracking_mode,updated_at) VALUES($1,$2,'Synthetic preservation fixture','CALISTHENICS','REPETITIONS',$3)`, [exerciseId, accountId, now]);
  const accountBefore = await upgradePool.query('SELECT id, username FROM accounts WHERE id=$1', [accountId]);
  const exerciseBefore = await upgradePool.query('SELECT id, account_id, name FROM training_exercises WHERE id=$1', [exerciseId]);
  const allEight = await migrationWorkspace('upgrade8', 8);
  await prisma(upgradeDb, allEight.config, 'deploy');
  const preserved = await upgradePool.query('SELECT (SELECT count(*) FROM accounts WHERE id=$1)::int AS account_count, (SELECT count(*) FROM training_exercises WHERE id=$2)::int AS exercise_count, (SELECT count(*) FROM knowledge_articles)::int AS article_count', [accountId, exerciseId]);
  if (accountBefore.rows[0]?.id !== accountId || exerciseBefore.rows[0]?.account_id !== accountId || preserved.rows[0]?.account_count !== 1 || preserved.rows[0]?.exercise_count !== 1 || preserved.rows[0]?.article_count !== 0) throw new Error('Seven-to-eight upgrade did not preserve synthetic M9 data or created an article unexpectedly.');
  const inventory = await prisma(upgradeDb, allEight.config, 'status');
  if (!inventory.output.includes('Database schema is up to date')) throw new Error('Seven-to-eight migration inventory is not fully applied.');
  await upgradePool.end();
  console.log('PASS: seven-to-eight upgrade preserved synthetic account and Training exercise; no Knowledge article was seeded; eight migrations applied.');

  // Prisma failure metadata, transactional rollback, isolated resolve, and replay.
  const failureDb = await createDatabase('failure');
  const injected = await migrationWorkspace('failure-injected', 8, true);
  const failed = await prisma(failureDb, injected.config, 'deploy', false);
  if (!failed.output.includes('current transaction is aborted') && !failed.output.includes('division by zero') && !failed.output.includes('1 / 0')) throw new Error(`Injected failure was not observed as expected: ${failed.output.slice(-1000)}`);
  const failurePool = createPool({ connectionString: dbUrl(failureDb), max: 1 });
  const rolledBack = await failurePool.query(`SELECT to_regclass('public.knowledge_articles') AS articles, to_regclass('public.knowledge_categories') AS categories, to_regprocedure('public.knowledge_guard_revision_immutable()') AS guard, CASE WHEN to_regclass('public.knowledge_articles') IS NULL THEN false ELSE has_table_privilege('sathsec_zen_app',to_regclass('public.knowledge_articles'),'SELECT') END AS article_grant, count(*) FILTER (WHERE migration_name='20261216100000_knowledge_base' AND finished_at IS NULL AND rolled_back_at IS NULL)::int AS unresolved FROM _prisma_migrations`);
  if (rolledBack.rows[0]?.articles !== null || rolledBack.rows[0]?.categories !== null || rolledBack.rows[0]?.guard !== null || rolledBack.rows[0]?.article_grant || rolledBack.rows[0]?.unresolved !== 1) throw new Error('Injected Prisma migration failure did not leave expected transactional rollback and failed metadata.');
  const blocked = await prisma(failureDb, injected.config, 'deploy', false);
  if (!blocked.output.includes('P3009')) throw new Error(`Prisma did not block deployment on unresolved failed migration: ${blocked.output.slice(-1000)}`);
  const status = await prisma(failureDb, injected.config, 'status', false);
  if (!status.output.toLowerCase().includes('failed')) throw new Error(`Prisma status did not report the failed migration: ${status.output.slice(-1000)}`);
  await failurePool.end();
  await prisma(failureDb, injected.config, ['resolve', '--rolled-back', '20261216100000_knowledge_base'], true);
  const verified = createPool({ connectionString: dbUrl(failureDb), max: 1 });
  const empty = await verified.query(`SELECT to_regclass('public.knowledge_articles') AS articles, to_regprocedure('public.knowledge_guard_revision_immutable()') AS guard`);
  if (empty.rows[0]?.articles !== null || empty.rows[0]?.guard !== null) throw new Error('Schema was not empty before marking the injected migration rolled back.');
  await verified.end();
  const approvedCopy = await migrationWorkspace('failure-approved-replay', 8);
  const applied = await prisma(failureDb, approvedCopy.config, 'deploy');
  if (!applied.output.includes('20261216100000_knowledge_base')) throw new Error('Approved migration replay did not apply the eighth migration.');
  const recovered = createPool({ connectionString: dbUrl(failureDb), max: 1 });
  const finalFailureState = await recovered.query(`SELECT count(*) FILTER (WHERE migration_name='20261216100000_knowledge_base' AND finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS applied, count(*) FILTER (WHERE migration_name='20261216100000_knowledge_base' AND finished_at IS NULL AND rolled_back_at IS NULL)::int AS unresolved FROM _prisma_migrations`);
  if (finalFailureState.rows[0]?.applied !== 1 || finalFailureState.rows[0]?.unresolved !== 0) throw new Error('Isolated migration recovery did not produce one applied and zero unresolved eighth migrations.');
  await recovered.end();
  console.log(`PASS: Prisma injected failure rolled back schema and grants (${failed.elapsedMs}ms); P3009 blocked retry; status reported failure; isolated rolled-back resolution followed schema verification; exact eighth migration replayed successfully.`);

  // Five-second lock_timeout on the real seventh migration, held by an independent connection.
  const lockDb = await createDatabase('locking');
  const seven = await migrationWorkspace('locking-seven', 7);
  const eight = await migrationWorkspace('locking-eight', 8);
  await prisma(lockDb, seven.config, 'deploy');
  const lockPool = createPool({ connectionString: dbUrl(lockDb), max: 1 });
  const locker = await lockPool.connect();
  checkedOutClients.add(locker);
  await locker.query('BEGIN');
  await locker.query('LOCK TABLE accounts IN ACCESS EXCLUSIVE MODE');
  const lockCheck = await locker.query(`SELECT lock_row.mode, lock_row.granted FROM pg_locks AS lock_row JOIN pg_class AS relation_row ON relation_row.oid=lock_row.relation WHERE lock_row.pid=pg_backend_pid() AND relation_row.relname='accounts' AND lock_row.mode='AccessExclusiveLock'`);
  if (lockCheck.rows.length !== 1 || !lockCheck.rows[0].granted) throw new Error('Could not verify the isolated migration lock before contention test.');
  const blockedStarted = Date.now();
  const lockAttempt = await prisma(lockDb, eight.config, 'deploy', false, 20000);
  await locker.query('ROLLBACK');
  locker.release();
  checkedOutClients.delete(locker);
  const lockElapsed = Date.now() - blockedStarted;
  if (lockAttempt.code === 0 || (!/lock timeout|55P03|canceling statement due to lock timeout|current transaction is aborted/i.test(lockAttempt.output)) || lockElapsed < 4000 || lockElapsed > 15000) throw new Error(`Expected bounded migration failure under the verified five-second lock; elapsed=${lockElapsed}ms; output=${lockAttempt.output.slice(-1200)}`);
  const lockPoolCheck = await lockPool.query(`SELECT to_regclass('public.knowledge_articles') AS articles, to_regprocedure('public.knowledge_guard_revision_immutable()') AS guard, CASE WHEN to_regclass('public.knowledge_articles') IS NULL THEN false ELSE has_table_privilege('sathsec_zen_app',to_regclass('public.knowledge_articles'),'SELECT') END AS article_grant`);
  if (lockPoolCheck.rows[0]?.articles !== null || lockPoolCheck.rows[0]?.guard !== null || lockPoolCheck.rows[0]?.article_grant) throw new Error('Lock-timeout transaction left partial Knowledge schema or privileges.');
  await lockPool.end();
  console.log(`PASS: verified ACCESS EXCLUSIVE lock on accounts caused the exact migration transaction to fail within ${lockElapsed}ms (five-second SET LOCAL lock_timeout; Prisma surfaced only the aborted-transaction wrapper); no partial schema or privileges remained.`);
} catch (error) {
  console.error(`Knowledge isolated migration verification failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  for (const client of checkedOutClients) { try { client.release(true); } catch { /* isolated cleanup */ } }
  await Promise.allSettled([...pools].map((pool) => pool.end()));
  await admin.end();
  for (const name of created) {
    try {
      const cleanup = new Pool({ connectionString: `postgresql://sathsec_zen_knowledge_it_admin:${encodeURIComponent(bootstrapPassword)}@${host}:5432/postgres`, max: 1 });
      await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await cleanup.end();
    } catch (error) { console.error(`Isolated temporary database cleanup needs inspection for ${name}: ${error instanceof Error ? error.message : 'unknown error'}`); }
  }
  for (const workspace of workspaces) await rm(workspace, { recursive: true, force: true });
}
