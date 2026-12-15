import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--approved') throw new Error('This creates temporary reminders integration credentials; explicit approval is required.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const secretDir = resolve(root, 'infra/secrets/reminders-it');
const names = ['admin-password', 'bootstrap-password', 'migrator-password', 'runtime-password', 'app-password', 'app-runtime-password'];
const appPassword = randomBytes(32).toString('hex');
function setContainerGroup(path, group = '70') { execFileSync('podman', ['unshare', 'chgrp', group, path], { stdio: 'ignore' }); }
let present = 0;
for (const name of names) {
  try {
    const path = resolve(secretDir, name);
    const fileStat = await stat(path);
    if (!fileStat.isFile() || (fileStat.mode & 0o777) !== 0o640) throw new Error(`Existing temporary credential has unsafe permissions: ${name}`);
    const group = execFileSync('podman', ['unshare', 'stat', '-c', '%g', path], { encoding: 'utf8' }).trim();
    const expectedGroup = name === 'app-runtime-password' ? '1000' : '70';
    if (group !== expectedGroup) throw new Error(`Existing temporary credential has unexpected container group: ${name}`);
    present += 1;
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}
if (present !== 0) throw new Error('Refusing a pre-existing or partial temporary reminders credential set; inspect it before continuing.');
await mkdir(secretDir, { recursive: true, mode: 0o700 });
await chmod(secretDir, 0o700);
for (const name of names) {
  const path = resolve(secretDir, name);
  const file = await open(path, 'wx', 0o640);
  try { await file.writeFile(`${name.startsWith('app-') ? appPassword : randomBytes(32).toString('hex')}\n`); }
  finally { await file.close(); }
  await chmod(path, 0o640);
  setContainerGroup(path, name === 'app-runtime-password' ? '1000' : '70');
}
process.stdout.write('Temporary reminders integration credentials generated with mode 0640 and container group 70; values were not printed.\n');
