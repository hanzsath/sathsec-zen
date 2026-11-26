import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--approved') throw new Error('This creates temporary task integration credentials; explicit approval is required.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const secretDir = resolve(root, 'infra/secrets/tasks-it');
const names = ['admin-password', 'app-password', 'migrator-password'];
function setContainerGroup(path) { execFileSync('podman', ['unshare', 'chgrp', '70', path], { stdio: 'ignore' }); }
let present = 0;
for (const name of names) {
  try {
    const path = resolve(secretDir, name);
    const fileStat = await stat(path);
    if (!fileStat.isFile() || (fileStat.mode & 0o777) !== 0o640) throw new Error(`Existing temporary credential has unsafe permissions: ${name}`);
    const group = execFileSync('podman', ['unshare', 'stat', '-c', '%g', path], { encoding: 'utf8' }).trim();
    if (group !== '70') throw new Error(`Existing temporary credential has unexpected container group: ${name}`);
    present += 1;
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}
if (present === names.length) {
  const directory = await stat(secretDir);
  if (!directory.isDirectory() || (directory.mode & 0o777) !== 0o700) throw new Error('Temporary credential directory has unsafe permissions.');
  process.stdout.write('Temporary task integration credentials already exist with restrictive permissions; values were not printed.\n');
  process.exit(0);
}
if (present !== 0) throw new Error('Refusing a partial temporary credential set; inspect it before continuing.');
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
process.stdout.write('Temporary task integration credentials generated with mode 0640 and container group 70; values were not printed.\n');
