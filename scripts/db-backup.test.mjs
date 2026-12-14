import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const rootPackage = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const wrapper = await readFile(new URL('./db-backup.sh', import.meta.url), 'utf8');
const implementation = await readFile(new URL('./backup-db.sh', import.meta.url), 'utf8');

test('db:backup enters the lifecycle wrapper through Bash', () => {
  assert.equal(rootPackage.scripts['db:backup'], 'bash scripts/db-backup.sh');
});

test('backup lifecycle wrapper runs the implementation through Bash and forwards arguments', () => {
  assert.match(wrapper, /exec bash "\$ZEN_ROOT\/scripts\/backup-db\.sh" "\$@"/);
});

test('database backups require the write-blocking maintenance boundary and include private attachment storage', () => {
  assert.match(implementation, /zen_api_maintenance_active/);
  assert.match(implementation, /\(cd "\$backup_dir" && sha256sum --check/);
  assert.match(implementation, /zen_api_recovery_inhibited/);
  assert.match(implementation, /api_state.*running/);
  assert.match(implementation, /pg_dump --format=custom/);
  assert.match(implementation, /tar -C \/knowledge -czf/);
  assert.match(implementation, /knowledge_file_count=/);
  assert.match(implementation, /sha256sum --check/);
  assert.match(implementation, /pg_restore --list/);
});
