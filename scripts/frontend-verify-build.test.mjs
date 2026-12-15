import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveVerificationOutput, runFrontendVerificationBuild } from './frontend-verify-build.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zen-frontend-build-guard-'));
  const projectRoot = path.join(root, 'project');
  const production = path.join(projectRoot, 'frontend', 'dist');
  fs.mkdirSync(production, { recursive: true });
  fs.writeFileSync(path.join(production, 'index.html'), 'protected release');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, projectRoot, production };
}

test('verification build accepts an explicit isolated absolute output directory', (t) => {
  const { root, projectRoot } = fixture(t);
  const output = path.join(root, 'staging');
  assert.equal(resolveVerificationOutput({ projectRoot, outputDir: output }), output);
});

test('relative output paths resolve from project root and remain outside the workspace', (t) => {
  const { root, projectRoot } = fixture(t);
  assert.equal(resolveVerificationOutput({ projectRoot, outputDir: '../relative-staging' }), path.join(root, 'relative-staging'));
});

test('missing, blank and invalid output configuration is rejected', (t) => {
  const { projectRoot } = fixture(t);
  for (const outputDir of [undefined, null, '', '   ', '\0']) {
    assert.throws(() => resolveVerificationOutput({ projectRoot, outputDir }), /explicit isolated output directory/);
  }
});

test('production directory, its descendants and destructive ancestors are rejected', (t) => {
  const { projectRoot, production } = fixture(t);
  for (const outputDir of [production, path.join(production, 'assets'), path.join(projectRoot, 'frontend'), projectRoot]) {
    assert.throws(() => resolveVerificationOutput({ projectRoot, outputDir }), /outside the project tree|overlaps the served frontend/);
  }
});

test('symlink aliases to the served production release are rejected', (t) => {
  const { root, projectRoot, production } = fixture(t);
  const alias = path.join(root, 'release-alias');
  fs.symlinkSync(production, alias, 'dir');
  assert.throws(() => resolveVerificationOutput({ projectRoot, outputDir: alias }), /overlaps the served frontend/);
});

test('existing non-directory output paths are rejected', (t) => {
  const { root, projectRoot } = fixture(t);
  const output = path.join(root, 'not-a-directory');
  fs.writeFileSync(output, 'sentinel');
  assert.throws(() => resolveVerificationOutput({ projectRoot, outputDir: output }), /not a directory/);
});

test('rejected verification build cannot alter a synthetic protected release', async (t) => {
  const { projectRoot, production } = fixture(t);
  const sentinel = path.join(production, 'index.html');
  let buildStarted = false;
  await assert.rejects(runFrontendVerificationBuild({
    projectRoot,
    outputDir: production,
    build: async () => { buildStarted = true; fs.writeFileSync(sentinel, 'overwritten'); },
  }), /overlaps the served frontend/);
  assert.equal(buildStarted, false);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'protected release');
});

test('approved external release staging remains available to the build procedure', async (t) => {
  const { root, projectRoot } = fixture(t);
  const staging = path.join(root, 'release-staging');
  const output = await runFrontendVerificationBuild({
    projectRoot,
    outputDir: staging,
    build: async (outDir) => {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'index.html'), 'staged candidate');
    },
  });
  assert.equal(output, staging);
  assert.equal(fs.readFileSync(path.join(staging, 'index.html'), 'utf8'), 'staged candidate');
});
