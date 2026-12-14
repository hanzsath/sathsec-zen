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
if (sourceDirs.length !== 9 || sourceDirs[7] !== '20261216100000_knowledge_base' || sourceDirs[8] !== '20261217100000_sleep_tracker') throw new Error('Unexpected migration inventory for isolated Knowledge checks.');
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

async function migrationWorkspace(label, count = 8, inject = false, injectionIndex = 7) {
  const base = await mkdtemp(`/tmp/sathsec-zen-kb-migration-${label}-`);
  workspaces.push(base);
  const migrationPath = join(base, 'migrations');
  await mkdir(migrationPath);
  for (const dir of sourceDirs.slice(0, count)) await cp(join(migrationsRoot, dir), join(migrationPath, dir), { recursive: true });
  await cp(join(migrationsRoot, 'migration_lock.toml'), join(migrationPath, 'migration_lock.toml'));
  if (inject) {
    const file = join(migrationPath, sourceDirs[injectionIndex], 'migration.sql');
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

  // Eight-to-nine upgrade: preserve a synthetic legacy Sleep record and effective goal.
  const sleepUpgradeDb = await createDatabase('sleepupgrade');
  const eightWorkspace = await migrationWorkspace('sleep-upgrade-eight', 8);
  const nineWorkspace = await migrationWorkspace('sleep-upgrade-nine', 9);
  await prisma(sleepUpgradeDb, eightWorkspace.config, 'deploy');
  const sleepPool = createPool({ connectionString: dbUrl(sleepUpgradeDb), max: 2 });
  const sleepAccount = 'c01d0000-0000-4000-8000-000000000041'; const sleepEntry = 'c01d0000-0000-4000-8000-000000000042'; const goalId = 'c01d0000-0000-4000-8000-000000000043';
  const preservedExerciseId = 'c01d0000-0000-4000-8000-000000000048';
  const legacyBedtime = new Date('2026-12-10T16:00:00.000Z'); const legacyWake = new Date('2026-12-11T00:00:00.000Z'); const fixtureNow = new Date('2026-12-11T00:00:00.000Z');
  await sleepPool.query(`INSERT INTO accounts(id,singleton_key,username,display_name,password_hash,created_at,updated_at) VALUES($1,1,'sleep-migration-owner','Synthetic Sleep owner','not-a-login-credential',$2,$2)`, [sleepAccount, fixtureNow]);
  await sleepPool.query(`INSERT INTO sleep_entries(id,account_id,bedtime,wake_time,quality,notes,created_at,updated_at) VALUES($1,$2,$3,$4,'GREAT','legacy synthetic note',$5,$5)`, [sleepEntry, sleepAccount, legacyBedtime, legacyWake, fixtureNow]);
  await sleepPool.query(`INSERT INTO sleep_goal_history(id,account_id,effective_date,goal_minutes,created_at) VALUES($1,$2,'2026-12-01',450,$3)`, [goalId, sleepAccount, fixtureNow]);
  await sleepPool.query(`INSERT INTO training_exercises(id,account_id,name,type,tracking_mode,updated_at) VALUES($1,$2,'Synthetic preservation exercise','CALISTHENICS','REPETITIONS',$3)`, [preservedExerciseId, sleepAccount, fixtureNow]);
  const legacyBefore = await sleepPool.query(`SELECT id,account_id,bedtime,wake_time,quality,notes,created_at,updated_at FROM sleep_entries WHERE id=$1`, [sleepEntry]);
  await prisma(sleepUpgradeDb, nineWorkspace.config, 'deploy');
  const legacyAfter = await sleepPool.query(`SELECT id,account_id,bedtime,wake_time,quality,notes,created_at,updated_at,type::text,awake_minutes FROM sleep_entries WHERE id=$1`, [sleepEntry]);
  const preservedGoal = await sleepPool.query(`SELECT id,account_id,effective_date,goal_minutes,created_at FROM sleep_goal_history WHERE id=$1`, [goalId]);
  const preservedExercise = await sleepPool.query(`SELECT id,account_id,name,type::text,tracking_mode::text,updated_at FROM training_exercises WHERE id=$1`, [preservedExerciseId]);
  const m10Catalog = await sleepPool.query(`SELECT to_regtype('public."SleepEntryType"') AS sleep_type, (SELECT count(*)::int FROM pg_constraint WHERE conname='sleep_entries_awake_minutes_nonnegative_check') AS awake_check, (SELECT count(*)::int FROM pg_indexes WHERE schemaname='public' AND indexname='sleep_entries_account_id_wake_time_idx') AS old_index, has_table_privilege('sathsec_zen_app','public.sleep_entries','SELECT') AS runtime_read, has_table_privilege('sathsec_zen_app','public.sleep_entries','INSERT') AS runtime_insert, has_table_privilege('sathsec_zen_app','public.sleep_entries','UPDATE') AS runtime_update, has_table_privilege('sathsec_zen_app','public._prisma_migrations','SELECT') AS migration_read, has_schema_privilege('sathsec_zen_app','public','CREATE') AS schema_create`);
  const finalSleep = legacyAfter.rows[0]; const catalogSleep = m10Catalog.rows[0];
  const exerciseRow = preservedExercise.rows[0];
  if (!finalSleep || finalSleep.id !== sleepEntry || finalSleep.account_id !== sleepAccount || finalSleep.bedtime.getTime() !== legacyBedtime.getTime() || finalSleep.wake_time.getTime() !== legacyWake.getTime() || finalSleep.quality !== 'GREAT' || finalSleep.notes !== 'legacy synthetic note' || finalSleep.created_at.getTime() !== fixtureNow.getTime() || finalSleep.updated_at.getTime() !== fixtureNow.getTime() || finalSleep.type !== 'MAIN' || finalSleep.awake_minutes !== null || preservedGoal.rows[0]?.id !== goalId || preservedGoal.rows[0]?.effective_date.toISOString().slice(0,10) !== '2026-12-01' || preservedGoal.rows[0]?.goal_minutes !== 450 || preservedGoal.rows[0]?.created_at.getTime() !== fixtureNow.getTime() || exerciseRow?.id !== preservedExerciseId || exerciseRow?.account_id !== sleepAccount || exerciseRow?.name !== 'Synthetic preservation exercise' || !catalogSleep.sleep_type || catalogSleep.awake_check !== 1 || catalogSleep.old_index !== 1 || !catalogSleep.runtime_read || !catalogSleep.runtime_insert || !catalogSleep.runtime_update || catalogSleep.migration_read || catalogSleep.schema_create) throw new Error('Eight-to-nine Sleep upgrade failed record preservation, legacy defaults, constraint, index, or privilege verification.');
  await sleepPool.query(`INSERT INTO sleep_entries(id,account_id,bedtime,wake_time,quality,notes,created_at,updated_at,type,awake_minutes) VALUES($1,$2,$3,$4,NULL,NULL,$5,$5,'NAP',0)`, ['c01d0000-0000-4000-8000-000000000044', sleepAccount, legacyBedtime, legacyWake, fixtureNow]);
  await sleepPool.query(`INSERT INTO sleep_entries(id,account_id,bedtime,wake_time,quality,notes,created_at,updated_at,type,awake_minutes) VALUES($1,$2,$3,$4,NULL,NULL,$5,$5,'NAP',NULL)`, ['c01d0000-0000-4000-8000-000000000045', sleepAccount, legacyBedtime, legacyWake, fixtureNow]);
  let negativeRejected = false; try { await sleepPool.query(`UPDATE sleep_entries SET awake_minutes=-1 WHERE id=$1`, [sleepEntry]); } catch (error) { negativeRejected = error?.code === '23514'; }
  let enumRejected = false; try { await sleepPool.query(`UPDATE sleep_entries SET type='INVALID' WHERE id=$1`, [sleepEntry]); } catch (error) { enumRejected = error?.code === '22P02'; }
  if (!negativeRejected || !enumRejected) throw new Error('Sleep enum or nonnegative awake-minute constraint did not reject invalid values.');
  await sleepPool.end();
  const sleepInventory = await prisma(sleepUpgradeDb, nineWorkspace.config, 'status');
  if (!sleepInventory.output.includes('Database schema is up to date')) throw new Error('Eight-to-nine Sleep upgrade did not finish with nine migrations applied.');
  console.log('PASS: eight-to-nine upgrade preserved synthetic Sleep identity, ownership, all timestamps, quality, notes, effective goal and unrelated Training data; legacy type=MAIN/awakeMinutes=NULL; null/zero accepted, negative and invalid enum rejected; runtime DML retained, schema/migration access restricted.');

  // Transactional failure and verified recovery of the ninth migration.
  const sleepFailureDb = await createDatabase('sleepfailure');
  const sleepInjected = await migrationWorkspace('sleep-failure-injected', 9, true, 8);
  const sleepFailed = await prisma(sleepFailureDb, sleepInjected.config, 'deploy', false);
  if (!/current transaction is aborted|division by zero|1 \/ 0/i.test(sleepFailed.output)) throw new Error(`Sleep migration fault injection was not observed: ${sleepFailed.output.slice(-800)}`);
  const sleepFailurePool = createPool({ connectionString: dbUrl(sleepFailureDb), max: 2 });
  const sleepRolledBack = await sleepFailurePool.query(`SELECT to_regtype('public."SleepEntryType"') AS sleep_type, EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='sleep_entries' AND column_name='awake_minutes') AS awake_column, EXISTS(SELECT 1 FROM pg_constraint WHERE conname='sleep_entries_awake_minutes_nonnegative_check') AS awake_check, count(*) FILTER(WHERE migration_name='20261217100000_sleep_tracker' AND finished_at IS NULL AND rolled_back_at IS NULL)::int AS unresolved FROM _prisma_migrations`);
  if (sleepRolledBack.rows[0]?.sleep_type !== null || sleepRolledBack.rows[0]?.awake_column || sleepRolledBack.rows[0]?.awake_check || sleepRolledBack.rows[0]?.unresolved !== 1) throw new Error('Ninth migration failure left partial schema or missing Prisma failure metadata.');
  const sleepBlocked = await prisma(sleepFailureDb, sleepInjected.config, 'deploy', false); if (!sleepBlocked.output.includes('P3009')) throw new Error('Unresolved failed ninth migration did not block Prisma deploy.');
  const sleepStatus = await prisma(sleepFailureDb, sleepInjected.config, 'status', false); if (!sleepStatus.output.toLowerCase().includes('failed')) throw new Error('Prisma status did not report the failed ninth migration.');
  await sleepFailurePool.end();
  await prisma(sleepFailureDb, sleepInjected.config, ['resolve','--rolled-back','20261217100000_sleep_tracker'], true);
  const beforeReplay = createPool({ connectionString: dbUrl(sleepFailureDb), max: 1 });
  const emptyM10 = await beforeReplay.query(`SELECT to_regtype('public."SleepEntryType"') AS sleep_type, EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='sleep_entries' AND column_name='awake_minutes') AS awake_column`);
  await beforeReplay.end(); if (emptyM10.rows[0]?.sleep_type !== null || emptyM10.rows[0]?.awake_column) throw new Error('Refusing to mark Sleep migration rolled back while partial changes remain.');
  await prisma(sleepFailureDb, nineWorkspace.config, 'deploy');
  const sleepRecovered = createPool({ connectionString: dbUrl(sleepFailureDb), max: 1 });
  const sleepState = await sleepRecovered.query(`SELECT count(*) FILTER(WHERE migration_name='20261217100000_sleep_tracker' AND finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS applied, count(*) FILTER(WHERE migration_name='20261217100000_sleep_tracker' AND finished_at IS NULL AND rolled_back_at IS NULL)::int AS unresolved FROM _prisma_migrations`);
  if (sleepState.rows[0]?.applied !== 1 || sleepState.rows[0]?.unresolved !== 0) throw new Error('Isolated ninth migration replay did not resolve successfully.');
  await sleepRecovered.end(); console.log(`PASS: injected ninth-migration failure rolled back enum, column and constraint (${sleepFailed.elapsedMs}ms); Prisma blocked retry (P3009), reported failure, verified rollback resolution and replayed the exact ninth migration.`);

  // Lock timeout against the table altered by M10, with independent connection.
  const sleepLockDb = await createDatabase('sleeplocking');
  const sleepEight = await migrationWorkspace('sleep-lock-eight', 8);
  await prisma(sleepLockDb, sleepEight.config, 'deploy');
  const sleepLockPool = createPool({ connectionString: dbUrl(sleepLockDb), max: 2 }); const sleepLocker = await sleepLockPool.connect(); checkedOutClients.add(sleepLocker);
  await sleepLocker.query('BEGIN'); await sleepLocker.query('LOCK TABLE sleep_entries IN ACCESS EXCLUSIVE MODE');
  const heldSleepLock = await sleepLocker.query(`SELECT lock_row.granted FROM pg_locks lock_row JOIN pg_class relation_row ON relation_row.oid=lock_row.relation WHERE lock_row.pid=pg_backend_pid() AND relation_row.relname='sleep_entries' AND lock_row.mode='AccessExclusiveLock'`);
  if (heldSleepLock.rowCount !== 1 || !heldSleepLock.rows[0]?.granted) throw new Error('Could not verify conflicting lock on sleep_entries before migration.');
  const sleepLockStart = Date.now(); const sleepLockAttempt = await prisma(sleepLockDb, nineWorkspace.config, 'deploy', false, 20000); const sleepLockElapsed = Date.now() - sleepLockStart;
  await sleepLocker.query('ROLLBACK'); sleepLocker.release(); checkedOutClients.delete(sleepLocker);
  const sleepLockSchema = await sleepLockPool.query(`SELECT to_regtype('public."SleepEntryType"') AS sleep_type, EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='sleep_entries' AND column_name='awake_minutes') AS awake_column, EXISTS(SELECT 1 FROM pg_constraint WHERE conname='sleep_entries_awake_minutes_nonnegative_check') AS awake_check, count(*) FILTER(WHERE migration_name='20261217100000_sleep_tracker' AND finished_at IS NULL AND rolled_back_at IS NULL)::int AS unresolved FROM _prisma_migrations`);
  if (sleepLockAttempt.code === 0 || !/lock timeout|55P03|current transaction is aborted/i.test(sleepLockAttempt.output) || sleepLockElapsed < 4000 || sleepLockElapsed > 15000 || sleepLockSchema.rows[0]?.sleep_type !== null || sleepLockSchema.rows[0]?.awake_column || sleepLockSchema.rows[0]?.awake_check || sleepLockSchema.rows[0]?.unresolved !== 1) throw new Error(`Ninth migration lock timeout did not roll back cleanly; elapsed=${sleepLockElapsed}ms; ${sleepLockAttempt.output.slice(-800)}`);
  await sleepLockPool.end(); console.log(`PASS: verified ACCESS EXCLUSIVE lock on sleep_entries caused the ninth migration to time out in ${sleepLockElapsed}ms; no partial Sleep schema or constraint remained.`);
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
