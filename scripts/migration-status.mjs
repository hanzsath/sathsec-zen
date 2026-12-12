import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATOR_REPOSITORY = 'localhost/sathsec-zen-migrator';
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_PATH = path.join(PROJECT_ROOT, 'backend/prisma/migrations');
const IMAGE_INVENTORY_PROGRAM = `const fs=require('node:fs'),crypto=require('node:crypto'),p='backend/prisma/migrations';const dirs=fs.readdirSync(p,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>x.name).sort();const migrations=dirs.map(name=>{const file=p+'/'+name+'/migration.sql',s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink())throw Error('invalid migration file');return{name,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}});const lock='backend/prisma/migrations/migration_lock.toml';const lockHash=crypto.createHash('sha256').update(fs.readFileSync(lock)).digest('hex');if(!require.resolve('prisma/package.json'))throw Error('Prisma CLI unavailable');console.log(JSON.stringify({lockSha256:lockHash,migrations}));`;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function normalizeInventory(value) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || !/^[a-f0-9]{64}$/.test(parsed.lockSha256) ||
      !Array.isArray(parsed.migrations) || parsed.migrations.length === 0) {
    throw new Error('Migration inventory has an invalid shape.');
  }
  const migrations = parsed.migrations.map((migration) => {
    if (!migration || typeof migration.name !== 'string' ||
        !/^\d{14}_[a-z][a-z0-9_]*$/.test(migration.name) ||
        !/^[a-f0-9]{64}$/.test(migration.sha256)) {
      throw new Error('Migration inventory contains an invalid entry.');
    }
    return { name: migration.name, sha256: migration.sha256 };
  }).sort((left, right) => left.name.localeCompare(right.name));
  if (new Set(migrations.map(({ name }) => name)).size !== migrations.length) {
    throw new Error('Migration inventory contains duplicate names.');
  }
  return { lockSha256: parsed.lockSha256, migrations };
}

export function inventoriesMatch(expected, actual) {
  try {
    return JSON.stringify(normalizeInventory(expected)) === JSON.stringify(normalizeInventory(actual));
  } catch {
    return false;
  }
}

export function selectMigratorImage({ candidates, expectedInventory, requestedImage }) {
  const matching = [];
  for (const candidate of candidates) {
    if (requestedImage && candidate.tag !== requestedImage) continue;
    if (candidate.repository !== MIGRATOR_REPOSITORY || !candidate.id || !candidate.configValid) continue;
    if (inventoriesMatch(expectedInventory, candidate.inventory)) matching.push(candidate);
  }
  const unique = [...new Map(matching.map((candidate) => [candidate.id, candidate])).values()];
  if (unique.length === 0) {
    throw new Error(requestedImage
      ? `Selected migrator image is missing, invalid, or stale: ${requestedImage}`
      : 'No local migrator image matches the complete source migration inventory.');
  }
  if (!requestedImage && unique.length > 1) {
    throw new Error('Multiple complete migrator images are available; set ZEN_MIGRATOR_STATUS_IMAGE to an explicit local tag.');
  }
  return unique[0];
}

export function sourceInventory() {
  const entries = readdirSync(MIGRATIONS_PATH, { withFileTypes: true });
  const migrations = entries.filter((entry) => entry.isDirectory()).map(({ name }) => {
    if (!/^\d{14}_[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Invalid migration directory name: ${name}`);
    const directory = path.join(MIGRATIONS_PATH, name);
    const file = path.join(directory, 'migration.sql');
    if (lstatSync(directory).isSymbolicLink() || lstatSync(file).isSymbolicLink() || !lstatSync(file).isFile()) {
      throw new Error(`Migration SQL is missing or unsafe: ${name}`);
    }
    return { name, sha256: sha256(readFileSync(file)) };
  }).sort((left, right) => left.name.localeCompare(right.name));
  const lockPath = path.join(MIGRATIONS_PATH, 'migration_lock.toml');
  if (lstatSync(lockPath).isSymbolicLink() || !lstatSync(lockPath).isFile()) {
    throw new Error('Prisma migration lock file is missing or unsafe.');
  }
  return normalizeInventory({ lockSha256: sha256(readFileSync(lockPath)), migrations });
}

function runPodman(args) {
  try {
    return execFileSync('podman', args, { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    throw new Error('Could not inspect a local migrator image safely.');
  }
}

function inspectCandidate(tag) {
  const id = runPodman(['image', 'inspect', '--format', '{{.Id}}', tag]);
  const configRaw = runPodman(['image', 'inspect', '--format', '{{json .Config}}', id]);
  let config;
  try { config = JSON.parse(configRaw); } catch { throw new Error('Migrator image configuration could not be parsed.'); }
  const configValid = config.WorkingDir === '/workspace' &&
    JSON.stringify(config.Entrypoint) === JSON.stringify(['/usr/local/bin/zen-entrypoint']);
  let inventory = null;
  if (configValid) {
    const output = runPodman([
      'run', '--rm', '--pull=never', '--network=none', '--entrypoint=node', '--workdir=/workspace', id,
      '-e', IMAGE_INVENTORY_PROGRAM,
    ]);
    try { inventory = normalizeInventory(output); } catch { inventory = null; }
  }
  return { tag, repository: MIGRATOR_REPOSITORY, id, configValid, inventory };
}

export function resolveMigratorImage({ requestedImage = process.env.ZEN_MIGRATOR_STATUS_IMAGE } = {}) {
  const expectedInventory = sourceInventory();
  let tags;
  if (requestedImage) {
    if (!requestedImage.startsWith(`${MIGRATOR_REPOSITORY}:`)) {
      throw new Error(`ZEN_MIGRATOR_STATUS_IMAGE must be a local ${MIGRATOR_REPOSITORY}:tag.`);
    }
    tags = [requestedImage];
  } else {
    tags = runPodman(['images', '--format', '{{.Repository}}:{{.Tag}}'])
      .split('\n').filter((tag) => tag.startsWith(`${MIGRATOR_REPOSITORY}:`) && !tag.endsWith(':<none>'));
  }
  const candidates = [...new Set(tags)].map(inspectCandidate);
  for (const candidate of candidates) {
    if (candidate.inventory && !inventoriesMatch(expectedInventory, candidate.inventory)) {
      process.stderr.write(`Rejected stale migrator image ${candidate.tag}; migration inventory differs from source.\n`);
    }
  }
  const selected = selectMigratorImage({ candidates, expectedInventory, requestedImage });
  process.stderr.write(`Verified migrator image ${selected.tag} (${selected.id.slice(0, 19)}…) against ${expectedInventory.migrations.length} source migrations.\n`);
  return selected;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] !== 'select') throw new Error('Usage: node scripts/migration-status.mjs select');
    const selected = resolveMigratorImage();
    process.stdout.write(`${selected.id}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Migrator image validation failed.'}\n`);
    process.exitCode = 78;
  }
}
