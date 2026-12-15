import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

function resolveThroughExistingParents(value, baseDir) {
  const absolute = path.resolve(baseDir, value);
  let existing = absolute;
  const suffix = [];
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) throw new Error(`Cannot resolve build output path: ${value}`);
    suffix.unshift(path.basename(existing));
    existing = parent;
  }
  return path.normalize(path.join(fs.realpathSync(existing), ...suffix));
}

function containsPath(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export function resolveVerificationOutput({ projectRoot, outputDir }) {
  if (typeof outputDir !== 'string' || outputDir.trim() === '' || outputDir.includes('\0')) {
    throw new Error('Set ZEN_FRONTEND_BUILD_OUTDIR to an explicit isolated output directory.');
  }

  const project = fs.realpathSync(projectRoot);
  const frontend = path.join(project, 'frontend');
  const protectedRelease = resolveThroughExistingParents(path.join(frontend, 'dist'), project);
  const output = resolveThroughExistingParents(outputDir, project);

  // Vite is invoked with --emptyOutDir. Keep its destructive cleanup entirely
  // outside the workspace, including symlink aliases and ancestors of the repo.
  if (containsPath(protectedRelease, output) || containsPath(output, protectedRelease)) {
    throw new Error(`Verification output overlaps the served frontend release: ${output}`);
  }
  if (containsPath(project, output) || containsPath(output, project)) {
    throw new Error(`Verification output must be outside the project tree: ${output}`);
  }

  if (fs.existsSync(output) && !fs.statSync(output).isDirectory()) {
    throw new Error(`Verification output exists and is not a directory: ${output}`);
  }
  return output;
}

export async function runFrontendVerificationBuild({
  projectRoot,
  outputDir,
  build = async () => {},
}) {
  const output = resolveVerificationOutput({ projectRoot, outputDir });
  await build(output);
  return output;
}

async function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = fs.realpathSync(path.resolve(scriptDir, '..'));
  const outputDir = process.env.ZEN_FRONTEND_BUILD_OUTDIR;

  await runFrontendVerificationBuild({
    projectRoot,
    outputDir,
    build: async (outDir) => {
      const frontendDir = path.join(projectRoot, 'frontend');
      const typecheck = spawnSync('npm', ['run', 'typecheck', '--workspace', '@sathsec-zen/frontend'], {
        cwd: projectRoot,
        stdio: 'inherit',
      });
      if (typecheck.error) throw typecheck.error;
      if (typecheck.status !== 0) process.exit(typecheck.status ?? 1);

      const viteCli = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
      const viteBuild = spawnSync(process.execPath, [viteCli, 'build', '--outDir', outDir, '--emptyOutDir'], {
        cwd: frontendDir,
        stdio: 'inherit',
        env: process.env,
      });
      if (viteBuild.error) throw viteBuild.error;
      if (viteBuild.status !== 0) process.exit(viteBuild.status ?? 1);
    },
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Frontend verification build failed.');
    process.exitCode = 1;
  });
}
