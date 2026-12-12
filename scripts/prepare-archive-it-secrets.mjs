import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--approved') throw new Error('Explicit M5.4B approval is required to create temporary archive test credentials.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const secretDir = resolve(root, 'infra/secrets/archive-it');
const names = ['admin-password', 'bootstrap-password', 'migrator-password', 'runtime-password', 'm4-password'];
function setContainerGroup(path) { execFileSync('podman', ['unshare', 'chgrp', '70', path], { stdio: 'ignore' }); }
let present = 0;
for (const name of names) {
  try {
    const path = resolve(secretDir, name);
    const fileStat = await stat(path);
    if (!fileStat.isFile() || (fileStat.mode & 0o777) !== 0o640) throw new Error(`Existing archive test credential has unsafe permissions: ${name}`);
    if (execFileSync('podman', ['unshare', 'stat', '-c', '%g', path], { encoding: 'utf8' }).trim() !== '70') throw new Error(`Existing archive test credential has unexpected container group: ${name}`);
    present += 1;
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}
if (present !== 0) throw new Error('Refusing pre-existing or partial M5.4B credential files.');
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
process.stdout.write('Five independent temporary archive-test credentials created with restricted permissions; values were not displayed.\n');
