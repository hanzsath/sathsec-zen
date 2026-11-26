import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--approved') {
  throw new Error('This creates isolated integration-test credentials. Re-run with --approved only after approval.');
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const secretDir = resolve(root, 'infra/secrets/auth-it');
const names = ['admin-password', 'app-password', 'migrator-password'];
function setContainerGroup(path) {
  execFileSync('podman', ['unshare', 'chgrp', '70', path], { stdio: 'ignore' });
}
let existing = 0;
for (const name of names) {
  try {
    const path = resolve(secretDir, name);
    const fileStat = await stat(path);
    if (!fileStat.isFile() || (fileStat.mode & 0o777) !== 0o640) {
      throw new Error(`Existing isolated credential has unsafe type or permissions: ${name}`);
    }
    const containerGroup = execFileSync('podman', ['unshare', 'stat', '-c', '%g', path], { encoding: 'utf8' }).trim();
    if (containerGroup !== '70') throw new Error(`Existing isolated credential has unexpected container group: ${name}`);
    existing += 1;
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}
if (existing === names.length) {
  const directoryStat = await stat(secretDir);
  if (!directoryStat.isDirectory() || (directoryStat.mode & 0o777) !== 0o700) {
    throw new Error('Existing isolated credential directory has unsafe type or permissions.');
  }
  process.stdout.write('Existing isolated auth test credentials have mode 0640 and container group 70; values were not printed.\n');
  process.exit(0);
}
if (existing !== 0) throw new Error('Refusing to complete a partial isolated credential set; review and remove only the isolated test credentials first.');
await mkdir(secretDir, { recursive: true, mode: 0o700 });
await chmod(secretDir, 0o700);
for (const name of names) {
  const path = resolve(secretDir, name);
  const file = await open(path, 'wx', 0o640);
  try { await file.writeFile(`${randomBytes(32).toString('hex')}\n`); }
  finally { await file.close(); }
  await chmod(path, 0o640);
  setContainerGroup(path);
}
process.stdout.write('Isolated auth test credentials generated with mode 0640 and container group 70. Values were not printed.\n');
