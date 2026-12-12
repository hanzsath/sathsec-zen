import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const rootPackage = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const wrapper = await readFile(new URL('./db-backup.sh', import.meta.url), 'utf8');

test('db:backup enters the lifecycle wrapper through Bash', () => {
  assert.equal(rootPackage.scripts['db:backup'], 'bash scripts/db-backup.sh');
});

test('backup lifecycle wrapper runs the implementation through Bash and forwards arguments', () => {
  assert.match(wrapper, /exec bash "\$ZEN_ROOT\/scripts\/backup-db\.sh" "\$@"/);
});
