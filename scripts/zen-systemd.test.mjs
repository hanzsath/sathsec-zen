import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import test from 'node:test';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const supervisor = path.join(root, 'scripts/zen-container-supervisor.sh');
const stop = path.join(root, 'scripts/zen-container-stop.sh');
const apiStop = path.join(root, 'scripts/api-stop.sh');
const dbReadyPost = path.join(root, 'scripts/zen-db-ready-post.sh');
const apiCondition = path.join(root, 'scripts/zen-api-start-condition.sh');
const apiDeploy = path.join(root, 'scripts/api-deploy.sh');
const helper = path.join(root, 'scripts/lib/zen-systemd.sh');
const apiUnit = await readFile(path.join(root, 'infra/systemd/sathsec-zen-api.service'), 'utf8');
const dbUnit = await readFile(path.join(root, 'infra/systemd/sathsec-zen-db.service'), 'utf8');
const deployScript = await readFile(path.join(root, 'scripts/api-deploy.sh'), 'utf8');

const fakePodman = `#!/usr/bin/env bash
set -eu
printf '%s\\n' "$*" >> "$ZEN_TEST_PODMAN_LOG"
cmd="\${1:-}"
if [[ "$cmd" == info ]]; then echo true; exit 0; fi
if [[ "$cmd" == container && "\${2:-}" == exists ]]; then
  [[ "\${3:-}" == sathsec-zen-db && "\${ZEN_TEST_DB_EXISTS:-yes}" == yes ]] || [[ "\${3:-}" == sathsec-zen-api && "\${ZEN_TEST_API_EXISTS:-yes}" == yes ]]
  exit $?
fi
if [[ "$cmd" == network && "\${2:-}" == exists ]]; then exit 0; fi
if [[ "$cmd" == volume && "\${2:-}" == exists ]]; then exit 0; fi
if [[ "$cmd" == volume && "\${2:-}" == inspect ]]; then
  case "\${5:-}" in
    *Driver*) echo local ;;
    *Labels*) echo knowledge-attachments ;;
    *Mountpoint*) echo /tmp/zen-systemd-test-volume ;;
    *) echo "unexpected volume inspect template: \${5:-}" >&2; exit 90 ;;
  esac
  exit 0
fi
if [[ "$cmd" == unshare && "\${2:-}" == stat ]]; then echo 1000:70:700; exit 0; fi
if [[ "$cmd" == network && "\${2:-}" == inspect ]]; then echo true; exit 0; fi
if [[ "$cmd" == inspect ]]; then
  fmt="$3"; name="$4"
  if [[ "$name" == sathsec-zen-db ]]; then
    case "$fmt" in
      *State.Status*) echo "\${ZEN_TEST_DB_STATE:-exited}" ;;
      *State.Health.Status*) echo "\${ZEN_TEST_DB_HEALTH:-healthy}" ;;
      *RestartPolicy.Name*) echo "\${ZEN_TEST_DB_POLICY:-unless-stopped}" ;;
      *.Config.Image*) echo docker.io/library/postgres:16-alpine ;;
      *NetworkSettings.Networks*) echo 'sathsec-zen-net ' ;;
      *var/lib/postgresql/data*) echo "\${ZEN_TEST_DB_MOUNT:-volume:sathsec-zen-pgdata:/var/lib/postgresql/data}" ;;
      *HostConfig.PortBindings*) echo '{}' ;;
      *) echo "unexpected DB inspect template: $fmt" >&2; exit 91 ;;
    esac
  elif [[ "$name" == sathsec-zen-api ]]; then
    case "$fmt" in
      *State.Status*) echo "\${ZEN_TEST_API_STATE:-exited}" ;;
      *RestartPolicy.Name*) echo "\${ZEN_TEST_API_POLICY:-unless-stopped}" ;;
      *NetworkSettings.Networks*) echo 'sathsec-zen-net ' ;;
      *HostConfig.PortBindings*) echo '{"4000/tcp":[{"HostIp":"127.0.0.1","HostPort":"4310"}]}' ;;
      *Config.Env*) printf '%s\\n' 'NODE_ENV=production' 'API_PORT=4000' 'LOG_LEVEL=info' 'APP_ORIGIN=https://zen.sath-holdings.com' 'FRONTEND_ORIGIN=https://zen.sath-holdings.com' "TRUSTED_ORIGINS=\${ZEN_TEST_API_ORIGIN:-https://zen.sath-holdings.com}" 'COOKIE_SECURE=true' 'ZEN_DB_ROLE=app' 'DATABASE_NAME=sathsec_zen' ;;
      *.Mounts*) echo "\${ZEN_TEST_API_MOUNTS:-/run/secrets/app_password }" ;;
      *) echo "unexpected API inspect template: $fmt" >&2; exit 92 ;;
    esac
  else
    echo "unexpected container: $name" >&2; exit 93
  fi
  exit 0
fi
if [[ "$cmd" == start || "$cmd" == attach ]]; then
  if [[ "\${ZEN_TEST_ATTACH_MODE:-}" == wait ]]; then
    echo "$$" > "$ZEN_TEST_ATTACH_PID"
    exec sleep 30
  fi
  if [[ "\${ZEN_TEST_START_FAIL:-}" == yes && "\${*: -1}" == sathsec-zen-api ]]; then exit 42; fi
  if [[ "\${ZEN_TEST_ATTACH_FAIL:-}" == yes && "$cmd" == attach && "\${*: -1}" == sathsec-zen-api ]]; then exit 43; fi
  exit 0
fi
if [[ "$cmd" == healthcheck && "\${2:-}" == run ]]; then exit 0; fi
if [[ "$cmd" == stop ]]; then
  if [[ -s "\${ZEN_TEST_ATTACH_PID:-}" ]]; then kill "$(cat "$ZEN_TEST_ATTACH_PID")" 2>/dev/null || true; fi
  exit 0
fi
echo "unexpected podman invocation: $*" >&2
exit 94
`;

const fakeSystemctl = `#!/usr/bin/env bash
set -eu
printf '%s\\n' "$*" >> "$ZEN_TEST_SYSTEMCTL_LOG"
if [[ "\${2:-}" == is-active || "\${2:-}" == is-enabled ]]; then
  [[ "\${ZEN_TEST_UNIT_MANAGED:-yes}" == yes ]]
  exit $?
fi
exit "\${ZEN_TEST_SYSTEMCTL_EXIT:-0}"
`;

const fakeCurl = `#!/usr/bin/env bash
set -eu
printf '%s\\n' "$*" >> "$ZEN_TEST_CURL_LOG"
status="\${ZEN_TEST_LIVENESS_STATUS:-200}"
printf '%s' "$status"
[[ "$status" == 200 ]]
`;

async function fixture(t, options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zen-systemd-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(bin));
  const podman = path.join(bin, 'podman');
  const systemctl = path.join(bin, 'systemctl');
  const curl = path.join(bin, 'curl');
  const log = path.join(dir, 'podman.log');
  const systemctlLog = path.join(dir, 'systemctl.log');
  const curlLog = path.join(dir, 'curl.log');
  const runtime = path.join(dir, 'runtime');
  const attachPid = path.join(dir, 'attach.pid');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(runtime));
  await writeFile(podman, fakePodman, { mode: 0o700 });
  await writeFile(systemctl, fakeSystemctl, { mode: 0o700 });
  await writeFile(curl, fakeCurl, { mode: 0o700 });
  await chmod(podman, 0o700);
  await chmod(systemctl, 0o700);
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    ZEN_TEST_PODMAN_LOG: log,
    ZEN_TEST_SYSTEMCTL_LOG: systemctlLog,
    ZEN_TEST_CURL_LOG: curlLog,
    ZEN_TEST_ATTACH_PID: attachPid,
    ZEN_TEST_MAINTENANCE_FILE: path.join(runtime, 'maintenance'),
    XDG_RUNTIME_DIR: runtime,
    ZEN_TEST_DB_STATE: 'exited',
    ZEN_TEST_API_STATE: 'exited',
    ...options,
  };
  return {
    env,
    log: async () => {
      try { return await readFile(log, 'utf8'); } catch { return ''; }
    },
    systemctlLog: async () => {
      try { return await readFile(systemctlLog, 'utf8'); } catch { return ''; }
    },
    curlLog: async () => {
      try { return await readFile(curlLog, 'utf8'); } catch { return ''; }
    },
    inhibitFile: path.join(runtime, 'sathsec-zen-api.inhibit'),
    run: (script, args = []) => spawnSync('/bin/bash', [script, ...args], { cwd: root, env, encoding: 'utf8', timeout: 10_000 }),
  };
}

test('supervisor attaches to an already-running container instead of starting it twice', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running' });
  const result = f.run(supervisor, ['db']);
  assert.equal(result.status, 0, result.stderr);
  const calls = await f.log();
  assert.match(calls, /attach --no-stdin --sig-proxy=false sathsec-zen-db/);
  assert.doesNotMatch(calls, /start --attach/);
});

test('supervisor starts an existing stopped container by stable name', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'exited' });
  const result = f.run(supervisor, ['db']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(await f.log(), /start --attach --sig-proxy=false sathsec-zen-db/);
});

test('API startup reuses the existing stopped container after DB readiness', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy', ZEN_TEST_API_STATE: 'exited' });
  const result = f.run(supervisor, ['api']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(await f.log(), /start --attach --sig-proxy=false sathsec-zen-api/);
});

test('running unhealthy API is stopped after bounded liveness failures for systemd to recover', async (t) => {
  const f = await fixture(t, {
    ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy', ZEN_TEST_API_STATE: 'running',
    ZEN_TEST_ATTACH_MODE: 'wait', ZEN_TEST_LIVENESS_STATUS: '503',
    ZEN_API_HEALTH_STARTUP_GRACE_SECONDS: '0', ZEN_API_HEALTH_CHECK_INTERVAL_SECONDS: '1', ZEN_API_HEALTH_FAILURE_LIMIT: '2',
  });
  const result = f.run(supervisor, ['api']);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /2 consecutive checks/);
  assert.equal((await f.curlLog()).trim().split('\n').length, 2);
  assert.match(await f.log(), /attach --no-stdin --sig-proxy=false sathsec-zen-api/);
  assert.match(await f.log(), /stop --time 20 sathsec-zen-api/);
  assert.doesNotMatch(await f.log(), /run .*sathsec-zen-api|create .*sathsec-zen-api/);
});

test('database supervisor treats a deliberate TERM as a clean shutdown', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_ATTACH_MODE: 'wait' });
  const child = spawn('/bin/bash', [supervisor, 'db'], { cwd: root, env: f.env, stdio: 'ignore' });
  t.after(() => { if (!child.killed) child.kill('SIGKILL'); });
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    try { await stat(f.env.ZEN_TEST_ATTACH_PID); break; } catch { await new Promise((resolve) => setTimeout(resolve, 25)); }
  }
  await stat(f.env.ZEN_TEST_ATTACH_PID);
  child.kill('SIGTERM');
  f.run(stop, ['db']);
  const exit = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('supervisor did not exit after deliberate stop')), 7_000);
    child.once('exit', (code, signal) => { clearTimeout(timeout); resolve({ code, signal }); });
  });
  assert.deepEqual(exit, { code: 0, signal: null });
});

test('missing containers and unexpected mounts fail closed', async (t) => {
  const missing = await fixture(t, { ZEN_TEST_DB_EXISTS: 'no' });
  assert.notEqual(missing.run(supervisor, ['db']).status, 0);
  assert.doesNotMatch(await missing.log(), /start --attach/);

  const wrongMount = await fixture(t, { ZEN_TEST_DB_MOUNT: 'volume:other:/var/lib/postgresql/data' });
  assert.notEqual(wrongMount.run(supervisor, ['db']).status, 0);
  assert.doesNotMatch(await wrongMount.log(), /start --attach/);

  const missingApi = await fixture(t, { ZEN_TEST_API_EXISTS: 'no', ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy' });
  assert.notEqual(missingApi.run(supervisor, ['api']).status, 0);
  assert.doesNotMatch(await missingApi.log(), /start --attach.*sathsec-zen-api/);

  const badApiOrigin = await fixture(t, { ZEN_TEST_API_ORIGIN: 'https://untrusted.invalid', ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy' });
  assert.notEqual(badApiOrigin.run(supervisor, ['api']).status, 0);
  assert.doesNotMatch(await badApiOrigin.log(), /start --attach.*sathsec-zen-api/);
});

test('API does not start before PostgreSQL readiness and times out boundedly', async (t) => {
  const f = await fixture(t, {
    ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'starting',
    ZEN_SYSTEMD_DB_READY_TIMEOUT_SECONDS: '1',
  });
  const result = f.run(supervisor, ['api']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /did not become healthy within 1s/);
  assert.doesNotMatch(await f.log(), /start --attach.*sathsec-zen-api/);
});

test('API startup failure propagates from Podman to systemd', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy', ZEN_TEST_START_FAIL: 'yes' });
  const result = f.run(supervisor, ['api']);
  assert.equal(result.status, 42);
});

test('unexpected API attach exit propagates for systemd restart handling', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy', ZEN_TEST_API_STATE: 'running', ZEN_TEST_ATTACH_FAIL: 'yes' });
  const result = f.run(supervisor, ['api']);
  assert.equal(result.status, 43);
  assert.match(await f.log(), /attach --no-stdin --sig-proxy=false sathsec-zen-api/);
});

test('systemd stop requests use the existing container and graceful Podman stop', async (t) => {
  const f = await fixture(t, { ZEN_TEST_API_STATE: 'running' });
  const result = f.run(stop, ['api']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(await f.log(), /stop --time 20 sathsec-zen-api/);
});

test('deliberate database stop targets only the existing DB container', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running' });
  const result = f.run(stop, ['db']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(await f.log(), /stop --time 20 sathsec-zen-db/);
  assert.doesNotMatch(await f.log(), /stop .*sathsec-zen-api/);
});

test('database recovery waits for PostgreSQL health and queues an API start', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy' });
  const result = f.run(dbReadyPost);
  assert.equal(result.status, 0, result.stderr);
  assert.match(await f.systemctlLog(), /--user start --no-block sathsec-zen-api\.service/);
});

test('DB startup does not start an API unit that is not enabled or active', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy', ZEN_TEST_UNIT_MANAGED: 'no' });
  const result = f.run(dbReadyPost);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(await f.systemctlLog(), /start --no-block/);
});

test('failure to queue API recovery does not restart an otherwise healthy DB unit', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy', ZEN_TEST_SYSTEMCTL_EXIT: '1' });
  const result = f.run(dbReadyPost);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /systemd rejected the API recovery request/);
});

test('explicit API inhibition prevents DB recovery from restarting it', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy' });
  await writeFile(f.inhibitFile, '', { mode: 0o600 });
  assert.equal(f.run(dbReadyPost).status, 0);
  assert.equal(await f.systemctlLog(), '');
  assert.equal(f.run(apiCondition).status, 1);
});

test('supported API stop records inhibition before stopping the unit and container', async (t) => {
  const f = await fixture(t, { ZEN_TEST_API_STATE: 'running' });
  const result = f.run(apiStop);
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await readFile(f.inhibitFile)).length, 0);
  assert.equal((await stat(f.inhibitFile)).mode & 0o777, 0o600);
  assert.equal((await readFile(path.join(path.dirname(f.inhibitFile), 'maintenance'), 'utf8')), 'maintenance\n');
  assert.equal((await stat(path.join(path.dirname(f.inhibitFile), 'maintenance'))).mode & 0o777, 0o644);
  assert.match(await f.systemctlLog(), /--user stop sathsec-zen-api\.service/);
  assert.match(await f.log(), /stop --time 10 sathsec-zen-api/);
});

test('unhealthy PostgreSQL is stopped and fails one bounded systemd attempt', async (t) => {
  const f = await fixture(t, {
    ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'unhealthy', ZEN_TEST_ATTACH_MODE: 'wait',
    ZEN_SYSTEMD_DB_READY_TIMEOUT_SECONDS: '1',
  });
  const result = f.run(supervisor, ['db']);
  assert.equal(result.status, 1, result.stderr);
  assert.match(await f.log(), /stop --time 20 sathsec-zen-db/);
});

test('permanently unready PostgreSQL does not queue API recovery', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'starting', ZEN_SYSTEMD_DB_READY_TIMEOUT_SECONDS: '1' });
  const result = f.run(dbReadyPost);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /did not become healthy within 1s/);
  assert.equal(await f.systemctlLog(), '');
});

test('unit files bound restart loops and sequence API after database readiness supervision', () => {
  assert.match(dbUnit, /StartLimitIntervalSec=5min/);
  assert.match(dbUnit, /StartLimitBurst=3/);
  assert.match(dbUnit, /Restart=always/);
  assert.match(dbUnit, /RestartSec=10s/);
  assert.match(dbUnit, /ExecStartPost=.*zen-db-ready-post\.sh/);
  assert.doesNotMatch(dbUnit, /Upholds=|Wants=sathsec-zen-api\.service/);
  assert.match(apiUnit, /BindsTo=sathsec-zen-db\.service/);
  assert.match(apiUnit, /After=sathsec-zen-db\.service/);
  assert.match(apiUnit, /StartLimitBurst=3/);
  assert.match(apiUnit, /Restart=always/);
  assert.match(apiUnit, /ExecCondition=.*zen-api-start-condition\.sh/);
  assert.match(apiUnit, /zen-container-supervisor\.sh api/);
});

test('API deployment stops managed supervision before container removal and reattaches after replacement', () => {
  const maintenanceGuard = deployScript.indexOf('zen_api_recovery_inhibited');
  const imageTag = deployScript.indexOf('podman tag "$old_image" "$rollback_tag"');
  assert.ok(maintenanceGuard >= 0 && maintenanceGuard < imageTag);
  assert.match(deployScript, /An existing API recovery inhibition is present; refusing deployment/);
  const stop = deployScript.indexOf('systemctl --user stop "$ZEN_API_UNIT"');
  const remove = deployScript.indexOf('podman rm "$ZEN_API"');
  const start = deployScript.lastIndexOf('systemctl --user start "$ZEN_API_UNIT"');
  const inhibit = deployScript.indexOf('zen_api_recovery_inhibit');
  assert.ok(stop >= 0 && stop < remove);
  assert.ok(inhibit >= 0 && inhibit < stop);
  assert.ok(start > remove);
  assert.match(deployScript, /zen_api_recovery_allow/);
  assert.match(deployScript, /api_supervisor=podman-cli/);
  assert.match(deployScript, /api_supervisor=systemd-user/);
  const failedCandidate = deployScript.indexOf("New API failed liveness/readiness");
  const rollbackAllow = deployScript.indexOf('zen_api_recovery_allow', failedCandidate);
  const rollbackStart = deployScript.indexOf('systemctl --user start "$ZEN_API_UNIT"', failedCandidate);
  assert.ok(failedCandidate >= 0 && rollbackAllow > failedCandidate && rollbackStart > rollbackAllow);
  const failedSupervisor = deployScript.indexOf('Candidate API is healthy but the systemd user supervisor failed');
  assert.ok(failedSupervisor >= 0);
  const rollbackInhibit = deployScript.indexOf('zen_api_recovery_inhibit', failedSupervisor);
  const rollbackRemove = deployScript.indexOf('podman rm "$ZEN_API"', rollbackInhibit);
  const rollbackSupervisorStart = deployScript.indexOf('systemctl --user start "$ZEN_API_UNIT"', rollbackRemove);
  assert.ok(rollbackInhibit > failedSupervisor && rollbackRemove > rollbackInhibit);
  assert.ok(deployScript.indexOf('zen_api_recovery_allow', rollbackRemove) < rollbackSupervisorStart);
});

test('API deployment preserves an existing maintenance inhibition without image or container mutations', async (t) => {
  const f = await fixture(t, { ZEN_TEST_DB_STATE: 'running', ZEN_TEST_DB_HEALTH: 'healthy', ZEN_TEST_API_STATE: 'running' });
  await writeFile(f.inhibitFile, '', { mode: 0o600 });
  const result = f.run(apiDeploy, ['--apply']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing API recovery inhibition.*refusing deployment/);
  const calls = await f.log();
  assert.doesNotMatch(calls, /image exists|image inspect|tag | stop | rm /);
  assert.equal(await import('node:fs/promises').then(({ access }) => access(f.inhibitFile).then(() => true, () => false)), true);
});

test('systemd integration remains opt-in when no service is installed/enabled', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zen-systemd-probe-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(bin));
  const systemctl = path.join(bin, 'systemctl');
  await writeFile(systemctl, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const result = spawnSync('/bin/bash', ['-c', `source '${helper}'; ZEN_DB_UNIT=sathsec-zen-db.service; ZEN_API_UNIT=sathsec-zen-api.service; zen_systemd_service_managed "$ZEN_API_UNIT"`], {
    cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
});
