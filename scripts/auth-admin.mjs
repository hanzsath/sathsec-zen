import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const PROJECT_ROOT = '/var/www/sathsec/sathsec-zen';
export const DATABASE_CONTAINER = 'sathsec-zen-db';
export const API_CONTAINER = 'sathsec-zen-api';
export const PRIVATE_NETWORK = 'sathsec-zen-net';
export const DATABASE_VOLUME = 'sathsec-zen-pgdata';
export const APP_SECRET = path.join(PROJECT_ROOT, 'infra/secrets/app-password');
const VALID_ACTIONS = new Set(['bootstrap', 'recover']);
const IMAGE_ID_PATTERN = /^(?:sha256:)?[a-f0-9]{64}$/;

export function imageIdFromInspect(container) {
  const imageId = container?.Image;
  if (typeof imageId !== 'string' || !IMAGE_ID_PATTERN.test(imageId)) {
    throw new Error('The running API image identity is unavailable.');
  }
  // Podman 4.9 reports .Image as 64 lowercase hex characters, without Docker's
  // optional sha256: prefix. Pass Podman's exact immutable ID to `podman run`.
  return imageId;
}

export function parseAction(action) {
  if (!VALID_ACTIONS.has(action)) {
    const error = new Error('Expected bootstrap or recover.');
    error.exitCode = 64;
    throw error;
  }
  return action;
}

export function assertInteractiveTerminal(stdinIsTTY, stdoutIsTTY) {
  if (!stdinIsTTY || !stdoutIsTTY) {
    const error = new Error('Owner administration requires an interactive terminal.');
    error.exitCode = 64;
    throw error;
  }
}

export function buildPodmanArgs(action, imageId, appSecret = APP_SECRET) {
  const verifyCli = action === 'verify-cli';
  if (!verifyCli) parseAction(action);
  if (typeof imageId !== 'string' || !IMAGE_ID_PATTERN.test(imageId)) {
    const error = new Error('The running API image identity is invalid.');
    error.exitCode = 78;
    throw error;
  }
  return [
    'run', '--rm', ...(verifyCli ? [] : ['--interactive', '--tty']),
    '--user', '1000:70',
    '--network', PRIVATE_NETWORK,
    '--volume', `${appSecret}:/run/secrets/app_password:ro,rprivate,rbind`,
    '--env', 'ZEN_DB_ROLE=app',
    '--env', 'DATABASE_NAME=sathsec_zen',
    '--env', 'NODE_ENV=development',
    '--env', 'TRUSTED_ORIGINS=http://localhost:5174',
    imageId,
    'node', 'dist/cli/admin.js', ...(verifyCli ? [] : [action]),
  ];
}

export function childExitCode(result) {
  if (result.error) return 70;
  if (Number.isInteger(result.status)) return result.status;
  if (result.signal) return 128 + (result.signal === 'SIGINT' ? 2 : result.signal === 'SIGTERM' ? 15 : 1);
  return 70;
}

function podman(args, { stdio = 'pipe' } = {}) {
  const result = spawnSync('podman', args, { encoding: 'utf8', stdio });
  if (result.error || result.status !== 0) throw new Error('A required Podman verification command failed.');
  return typeof result.stdout === 'string' ? result.stdout.trim() : '';
}

function inspectContainer(name) {
  const output = podman(['inspect', '--format', '{{json .}}', name]);
  try { return JSON.parse(output); }
  catch { throw new Error(`Could not inspect the expected ${name} container.`); }
}

function ensureInfrastructure() {
  if (process.cwd() !== PROJECT_ROOT) throw new Error(`Run this command from ${PROJECT_ROOT}.`);
  if (podman(['info', '--format', '{{.Host.Security.Rootless}}']) !== 'true') {
    throw new Error('Owner administration requires rootless Podman.');
  }
  accessSync(APP_SECRET, constants.R_OK);

  const networkOutput = podman(['network', 'inspect', '--format', '{{.Id}}|{{.Internal}}', PRIVATE_NETWORK]);
  const [networkId, internal] = networkOutput.split('|');
  if (!networkId || internal !== 'true') throw new Error('The expected private application network is unavailable.');

  const volumeOutput = podman(['volume', 'inspect', '--format', '{{.Name}}|{{.Driver}}|{{.Mountpoint}}', DATABASE_VOLUME]);
  const [volumeName, volumeDriver, volumeMountpoint] = volumeOutput.split('|');
  if (volumeName !== DATABASE_VOLUME || volumeDriver !== 'local' || !volumeMountpoint) {
    throw new Error('The expected persistent database volume is unavailable.');
  }

  const database = inspectContainer(DATABASE_CONTAINER);
  const api = inspectContainer(API_CONTAINER);
  const databaseNetworks = Object.keys(database.NetworkSettings?.Networks ?? {});
  const apiNetworks = Object.keys(api.NetworkSettings?.Networks ?? {});
  const databaseVolume = database.Mounts?.find((mount) => mount.Destination === '/var/lib/postgresql/data');
  const databasePorts = database.HostConfig?.PortBindings;
  const apiMounts = api.Mounts?.map((mount) => mount.Destination) ?? [];
  const apiPorts = api.HostConfig?.PortBindings?.['4000/tcp'] ?? [];

  if (database.State?.Status !== 'running' || database.State?.Health?.Status !== 'healthy') {
    throw new Error('PostgreSQL must be healthy before owner administration.');
  }
  if (!databaseNetworks.includes(PRIVATE_NETWORK) || databaseVolume?.Name !== DATABASE_VOLUME ||
      (databasePorts && Object.keys(databasePorts).length > 0)) {
    throw new Error('PostgreSQL isolation or persistent storage does not match the expected configuration.');
  }
  if (api.State?.Status !== 'running' || api.State?.Health?.Status !== 'healthy' ||
      !apiNetworks.includes(PRIVATE_NETWORK) || apiMounts.length !== 1 || apiMounts[0] !== '/run/secrets/app_password' ||
      apiPorts.length !== 1 || apiPorts[0]?.HostIp !== '127.0.0.1' || apiPorts[0]?.HostPort !== '4310') {
    throw new Error('The healthy API runtime configuration does not match the expected isolated setup.');
  }

  const imageId = imageIdFromInspect(api);
  const actualImageId = podman(['image', 'inspect', '--format', '{{.Id}}', imageId]);
  if (actualImageId !== imageId && actualImageId !== `sha256:${imageId}`) {
    throw new Error('The API container image does not resolve to the expected immutable image.');
  }
  const entrypoint = podman(['image', 'inspect', '--format', '{{json .Config.Entrypoint}}', imageId]);
  if (entrypoint !== '["/usr/local/bin/zen-entrypoint"]') {
    throw new Error('The running API image does not have the expected database entrypoint.');
  }

  return {
    databaseId: database.Id,
    apiId: api.Id,
    imageId,
    networkId,
    volumeIdentity: `${volumeName}|${volumeDriver}|${volumeMountpoint}`,
  };
}

function sameInfrastructure(left, right) {
  return left.databaseId === right.databaseId && left.apiId === right.apiId &&
    left.imageId === right.imageId && left.networkId === right.networkId &&
    left.volumeIdentity === right.volumeIdentity;
}

export function main(argv = process.argv.slice(2), dependencies = {}) {
  const write = dependencies.write ?? ((message) => process.stdout.write(message));
  const writeError = dependencies.writeError ?? ((message) => process.stderr.write(message));
  if (argv[0] === '--help' || argv[0] === 'help') {
    write('Usage: npm run auth:check | npm run auth:bootstrap | npm run auth:recover\n');
    return 0;
  }

  if (argv.length === 1 && argv[0] === 'check') {
    let snapshot;
    try {
      snapshot = (dependencies.verifyInfrastructure ?? ensureInfrastructure)();
      const bootstrapArgs = buildPodmanArgs('bootstrap', snapshot.imageId);
      const recoveryArgs = buildPodmanArgs('recover', snapshot.imageId);
      const cliCheckArgs = buildPodmanArgs('verify-cli', snapshot.imageId);
      if (bootstrapArgs.at(-2) !== 'dist/cli/admin.js' || recoveryArgs.at(-2) !== 'dist/cli/admin.js') {
        throw new Error('The administration CLI execution path is invalid.');
      }
      const run = dependencies.spawn ?? spawnSync;
      const cliResult = run('podman', cliCheckArgs, { encoding: 'utf8', stdio: dependencies.spawn ? 'inherit' : 'pipe' });
      const cliOutput = cliResult.stdout ?? '';
      if (childExitCode(cliResult) !== 64 || !cliOutput.includes('Usage: auth-admin <bootstrap|recover>')) {
        throw new Error('The packaged administration CLI usage check failed.');
      }
      const after = (dependencies.verifyInfrastructure ?? ensureInfrastructure)();
      if (!sameInfrastructure(snapshot, after)) throw new Error('SatHSec-Zen infrastructure identity changed during preflight.');
      write(`Owner administration preflight passed.\nAPI image: ${snapshot.imageId}\nNetwork: ${snapshot.networkId}\nCredential: readable (value not displayed)\nCLI: packaged usage path verified (no action executed)\nTTY: ${dependencies.stdinIsTTY ?? process.stdin.isTTY ? 'available' : 'not attached; bootstrap/recovery require an interactive terminal'}\n`);
      return 0;
    } catch (error) {
      writeError(`${error instanceof Error ? error.message : 'Owner administration preflight failed.'}\n`);
      return Number.isInteger(error?.exitCode) ? error.exitCode : 78;
    }
  }

  let action;
  try {
    action = parseAction(argv[0]);
    if (argv.length !== 1) throw Object.assign(new Error('Unexpected extra arguments.'), { exitCode: 64 });
    assertInteractiveTerminal(dependencies.stdinIsTTY ?? process.stdin.isTTY, dependencies.stdoutIsTTY ?? process.stdout.isTTY);
  } catch (error) {
    writeError(`${error instanceof Error ? error.message : 'Invalid command.'}\n`);
    writeError('Usage: npm run auth:check | npm run auth:bootstrap | npm run auth:recover\n');
    return Number.isInteger(error?.exitCode) ? error.exitCode : 64;
  }

  let before;
  try { before = (dependencies.verifyInfrastructure ?? ensureInfrastructure)(); }
  catch (error) {
    writeError(`${error instanceof Error ? error.message : 'Owner administration preflight failed.'}\n`);
    return Number.isInteger(error?.exitCode) ? error.exitCode : 78;
  }

  const args = buildPodmanArgs(action, before.imageId);
  const result = (dependencies.spawn ?? spawnSync)('podman', args, { stdio: 'inherit' });
  const exitCode = childExitCode(result);
  let after;
  try { after = (dependencies.verifyInfrastructure ?? ensureInfrastructure)(); }
  catch {
    writeError('Owner administration ended, but infrastructure could not be re-verified. Inspect SatHSec-Zen services.\n');
    return 70;
  }
  if (!sameInfrastructure(before, after)) {
    writeError('SatHSec-Zen container, image, network or volume identity changed unexpectedly.\n');
    return 70;
  }
  return exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
