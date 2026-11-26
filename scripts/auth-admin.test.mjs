import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPodmanArgs, childExitCode, imageIdFromInspect, main, parseAction, assertInteractiveTerminal } from './auth-admin.mjs';

const imageId = `sha256:${'a'.repeat(64)}`;
const secretPath = '/project/infra/secrets/app-password';
// Sanitized fields captured from `podman inspect --format '{{json .}}' sathsec-zen-api`
// on the deployed rootless Podman 4.9.3 host. Podman emits .Image without `sha256:`.
const podman493ApiInspect = {
  Id: 'af93655cbbfca814f92bf915c49c7931598a4885feeb043747bb688595817b7f',
  Image: 'db0f3e791957a23e059707fd1aed71a1a59738220b68333fc236ccfffe594647',
  ImageName: 'localhost/sathsec-zen-backend:dev',
  State: { Status: 'running', Health: { Status: 'healthy' } },
  NetworkSettings: { Networks: { 'sathsec-zen-net': {} } },
  Mounts: [{ Type: 'bind', Destination: '/run/secrets/app_password' }],
  HostConfig: { PortBindings: { '4000/tcp': [{ HostIp: '127.0.0.1', HostPort: '4310' }] } },
};

test('Podman 4.9.3 inspection fixture yields its raw immutable Image ID', () => {
  assert.equal(imageIdFromInspect(podman493ApiInspect), podman493ApiInspect.Image);
  assert.throws(() => imageIdFromInspect({ ...podman493ApiInspect, Image: 'localhost/sathsec-zen-backend:dev' }), /identity is unavailable/);
});

test('one-shot command dispatches through the image entrypoint to the compiled CLI', () => {
  for (const action of ['bootstrap', 'recover']) {
    const args = buildPodmanArgs(action, imageId, secretPath);
    const imageIndex = args.indexOf(imageId);
    assert.deepEqual(args.slice(imageIndex + 1), ['node', 'dist/cli/admin.js', action]);
    assert.ok(args.includes('--rm'));
  }
});

test('non-mutating packaged CLI verification uses the same image, network, credential and entrypoint path', () => {
  const args = buildPodmanArgs('verify-cli', imageId, secretPath);
  assert.ok(args.includes('--rm'));
  assert.ok(args.includes('--network') && args.includes('sathsec-zen-net'));
  assert.ok(args.includes(`${secretPath}:/run/secrets/app_password:ro,rprivate,rbind`));
  assert.ok(!args.includes('--tty'));
  assert.deepEqual(args.slice(args.indexOf(imageId) + 1), ['node', 'dist/cli/admin.js']);
});

test('auth check runs a usage-only CLI check and verifies infrastructure again', () => {
  const infrastructure = { databaseId: 'db-id', apiId: 'api-id', imageId, networkId: 'net-id', volumeIdentity: 'volume|local|mountpoint' };
  const output = [];
  let inspections = 0;
  let podmanArgs;
  const status = main(['check'], {
    stdinIsTTY: false,
    verifyInfrastructure: () => { inspections += 1; return infrastructure; },
    spawn: (command, args) => {
      assert.equal(command, 'podman');
      podmanArgs = args;
      return { status: 64, stdout: 'Usage: auth-admin <bootstrap|recover>\\n' };
    },
    write: (message) => output.push(message),
    writeError: (message) => assert.fail(message),
  });
  assert.equal(status, 0);
  assert.equal(inspections, 2);
  assert.deepEqual(podmanArgs.slice(podmanArgs.indexOf(imageId) + 1), ['node', 'dist/cli/admin.js']);
  assert.match(output.join(''), /packaged usage path verified/);
  assert.match(output.join(''), /TTY: not attached/);
});

test('bootstrap and recovery subcommands are passed as CLI arguments, not executables', () => {
  const bootstrap = buildPodmanArgs('bootstrap', imageId, secretPath);
  const recovery = buildPodmanArgs('recover', imageId, secretPath);
  assert.equal(bootstrap.at(-1), 'bootstrap');
  assert.equal(recovery.at(-1), 'recover');
  assert.notEqual(bootstrap.at(-1), bootstrap.at(-2));
});

test('bootstrap and recovery one-shot execution pass the chosen action and propagate its status', () => {
  for (const [action, expectedStatus] of [['bootstrap', 0], ['recover', 2]]) {
    const calls = [];
    let inspections = 0;
    const infrastructure = { databaseId: 'db-id', apiId: 'api-id', imageId, networkId: 'net-id', volumeIdentity: 'volume|local|mountpoint' };
    const status = main([action], {
      stdinIsTTY: true, stdoutIsTTY: true,
      verifyInfrastructure: () => { inspections += 1; return infrastructure; },
      spawn: (...args) => { calls.push(args); return { status: expectedStatus, signal: null }; },
      writeError: () => assert.fail('valid command should not report an error'),
    });
    assert.equal(status, expectedStatus);
    assert.equal(inspections, 2, 'infrastructure is checked before and after the one-shot command');
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'podman');
    const imageIndex = calls[0][1].indexOf(imageId);
    assert.deepEqual(calls[0][1].slice(imageIndex + 1), ['node', 'dist/cli/admin.js', action]);
    assert.deepEqual(calls[0][2], { stdio: 'inherit' });
  }
});

test('interactive commands require a terminal and allocate an interactive TTY', () => {
  assert.doesNotThrow(() => assertInteractiveTerminal(true, true));
  assert.throws(() => assertInteractiveTerminal(false, true), { exitCode: 64 });
  assert.throws(() => assertInteractiveTerminal(true, false), { exitCode: 64 });
  const args = buildPodmanArgs('bootstrap', imageId, secretPath);
  assert.ok(args.includes('--interactive'));
  assert.ok(args.includes('--tty'));
  assert.ok(args.includes('--user') && args.includes('1000:70'));
});

test('invalid subcommands fail before execution', () => {
  assert.throws(() => parseAction('not-an-action'), { exitCode: 64 });
  const errors = [];
  const status = main(['not-an-action'], {
    stdinIsTTY: true, stdoutIsTTY: true,
    writeError: (message) => errors.push(message),
    verifyInfrastructure: () => assert.fail('invalid command must not inspect or start containers'),
    spawn: () => assert.fail('invalid command must not spawn Podman'),
  });
  assert.equal(status, 64);
  assert.match(errors.join(''), /Usage:/);
});

test('Podman exit codes and signals propagate safely', () => {
  assert.equal(childExitCode({ status: 0 }), 0);
  assert.equal(childExitCode({ status: 23 }), 23);
  assert.equal(childExitCode({ signal: 'SIGINT', status: null }), 130);
  assert.equal(childExitCode({ error: new Error('spawn failed'), status: null }), 70);
});

test('only the runtime credential is mounted and no secret value is passed in arguments', () => {
  const args = buildPodmanArgs('recover', imageId, secretPath);
  assert.ok(args.includes(`--volume`) && args.includes(`${secretPath}:/run/secrets/app_password:ro,rprivate,rbind`));
  assert.ok(args.includes('ZEN_DB_ROLE=app'));
  assert.ok(args.includes('DATABASE_NAME=sathsec_zen'));
  assert.ok(args.includes('NODE_ENV=development'));
  assert.ok(args.includes('TRUSTED_ORIGINS=http://localhost:5174'));
  assert.ok(args.includes('--network') && args.includes('sathsec-zen-net'));
  assert.ok(!args.some((arg) => /bootstrap-password|migrator-password|bootstrap_password|migrator_password|--publish|--env.*PASSWORD/i.test(arg)));
  assert.ok(!args.some((arg) => arg.includes('plain-text-secret')));
});

test('help does not inspect infrastructure or start a container', () => {
  const output = [];
  const status = main(['--help'], {
    write: (message) => output.push(message),
    verifyInfrastructure: () => assert.fail('help must not inspect infrastructure'),
    spawn: () => assert.fail('help must not start a container'),
  });
  assert.equal(status, 0);
  assert.match(output.join(''), /auth:bootstrap.*auth:recover/);
});
