import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inventoriesMatch,
  selectMigratorImage,
  sourceInventory,
} from './migration-status.mjs';

const digest = (value) => value.repeat(64).slice(0, 64);
const inventory = {
  lockSha256: digest('a'),
  migrations: [
    { name: '20261126100000_initial', sha256: digest('b') },
    { name: '20261126110000_restrict_prisma_metadata', sha256: digest('c') },
  ],
};
const candidate = (tag, id, actualInventory = inventory) => ({
  tag: `localhost/sathsec-zen-migrator:${tag}`,
  repository: 'localhost/sathsec-zen-migrator',
  id,
  configValid: true,
  inventory: actualInventory,
});

test('source migration inventory contains the complete current chain and SQL checksums', () => {
  const actual = sourceInventory();
  assert.equal(actual.migrations.length, 6);
  assert.equal(actual.migrations.at(-1).name, '20261214100000_task_history_timetable_execution');
  assert.ok(actual.migrations.every((migration) => /^[a-f0-9]{64}$/.test(migration.sha256)));
  assert.ok(/^[a-f0-9]{64}$/.test(actual.lockSha256));
});

test('inventory comparison accepts exact content and rejects stale or altered migrations', () => {
  assert.equal(inventoriesMatch(inventory, inventory), true);
  assert.equal(inventoriesMatch(inventory, { ...inventory, migrations: inventory.migrations.slice(0, 1) }), false);
  assert.equal(inventoriesMatch(inventory, {
    ...inventory,
    migrations: [{ ...inventory.migrations[0], sha256: digest('f') }, inventory.migrations[1]],
  }), false);
  assert.equal(inventoriesMatch(inventory, { ...inventory, lockSha256: digest('e') }), false);
  assert.equal(inventoriesMatch(inventory, { ...inventory, migrations: [{ name: '../escape', sha256: digest('a') }] }), false);
});

test('image selector rejects stale and invalid images rather than falling back to a tag', () => {
  assert.throws(() => selectMigratorImage({
    candidates: [candidate('dev', 'sha256:stale', { ...inventory, migrations: inventory.migrations.slice(0, 1) })],
    expectedInventory: inventory,
  }), /No local migrator image matches/);
  assert.throws(() => selectMigratorImage({
    candidates: [candidate('archive-prod-candidate', 'sha256:complete')],
    expectedInventory: inventory,
    requestedImage: 'localhost/sathsec-zen-migrator:dev',
  }), /Selected migrator image is missing, invalid, or stale/);
  assert.throws(() => selectMigratorImage({
    candidates: [{ ...candidate('dev', 'sha256:wrong-repo'), repository: 'docker.io/other/migrator' }],
    expectedInventory: inventory,
  }), /No local migrator image matches/);
});

test('ambiguous complete image IDs require an explicit local image tag', () => {
  const candidates = [candidate('one', 'sha256:one'), candidate('two', 'sha256:two')];
  assert.throws(() => selectMigratorImage({ candidates, expectedInventory: inventory }), /Multiple complete migrator images/);
  assert.equal(selectMigratorImage({
    candidates,
    expectedInventory: inventory,
    requestedImage: candidates[1].tag,
  }).id, 'sha256:two');
});
