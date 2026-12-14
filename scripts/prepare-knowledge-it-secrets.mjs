import { chmod, mkdir, open } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const directory = new URL('../infra/secrets/knowledge-it/', import.meta.url);
await mkdir(directory, { recursive: false, mode: 0o700 });
await chmod(directory, 0o700);
for (const name of ['bootstrap-password', 'migrator-password', 'runtime-password']) {
  const file = new URL(name, directory);
  const handle = await open(file, 'wx', 0o640);
  try { await handle.writeFile(`${randomBytes(32).toString('base64url')}\n`); await handle.sync(); }
  finally { await handle.close(); }
  await chmod(file, 0o640);
  execFileSync('podman', ['unshare', 'chgrp', '70', file.pathname], { stdio: 'ignore' });
}
process.stdout.write('Generated isolated Knowledge test credentials with mode 0640 and container group 70; values were not printed.\n');
