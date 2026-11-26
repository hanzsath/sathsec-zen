import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const secretDir = resolve(root, 'infra/secrets');
await mkdir(secretDir, { recursive: true, mode: 0o700 });

for (const name of ['bootstrap-password', 'app-password', 'migrator-password']) {
  const path = resolve(secretDir, name);
  try {
    const file = await open(path, 'wx', 0o640);
    try { await file.writeFile(`${randomBytes(32).toString('hex')}\n`); }
    finally { await file.close(); }
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  await chmod(path, 0o640);
  execFileSync('podman', ['unshare', 'chgrp', '70', path], { stdio: 'ignore' });
  const existing = await readFile(path, 'utf8');
  if (!/^[0-9a-f]{64}\n?$/.test(existing)) {
    throw new Error(`Credential file ${name} must contain a generated 256-bit lowercase hex value.`);
  }
}
console.log('Credential files are ready; existing files were preserved.');
