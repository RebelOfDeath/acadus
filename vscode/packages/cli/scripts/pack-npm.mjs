#!/usr/bin/env node
// Packs the CLI for npm under the package name `@acadus-io/cli`.
//
//   node packages/cli/scripts/pack-npm.mjs <destination folder>       (from the vscode folder)
//
// In this repository the package is the workspace `@acadus/cli`. The npm scope `@acadus` belongs to someone else, and
// npm refuses the unscoped `acadus` as too close to an existing package name, so the CLI is published in the scope of
// the npm organisation `acadus-io`. Its command is still `acadus`. This script builds the bundle, copies what the
// package ships into a staging folder with a package.json that has the published name and no development fields, and
// runs `npm pack` there. The bundle has no runtime dependencies, so the published package.json lists none.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PUBLISHED_NAME = '@acadus-io/cli';

/** Files the package cannot go without, relative to it: the diagram engine and the notices its licences ask for. */
export const REQUIRED_FILES = [
  'dist/acadus.cjs',
  'dist/tikz-engine/engine.mjs',
  'dist/tikz-engine/notices/README.md',
];

/** The required files that `folder` does not have. */
export function missingFiles(folder) {
  return REQUIRED_FILES.filter((file) => !existsSync(path.join(folder, file)));
}

/** The package.json that is published: the workspace's, renamed, without scripts and development dependencies. */
export function publishedManifest(manifest) {
  const published = { ...manifest, name: PUBLISHED_NAME };
  delete published.scripts;
  delete published.devDependencies;
  return published;
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const destination = path.resolve(process.argv[2] ?? '.');
  const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  // Builds the production bundle and copies the repository's LICENSE into the package folder.
  run('node', [path.join('scripts', 'prepack.mjs')], packageDir);

  const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  const staging = mkdtempSync(path.join(tmpdir(), 'acadus-npm-'));
  try {
    for (const entry of manifest.files) {
      cpSync(path.join(packageDir, entry), path.join(staging, entry), { recursive: true });
    }
    writeFileSync(
      path.join(staging, 'package.json'),
      `${JSON.stringify(publishedManifest(manifest), null, 2)}\n`,
    );
    const missing = missingFiles(staging);
    if (missing.length > 0) {
      console.error(`The package is missing ${missing.join(', ')}.`);
      process.exitCode = 1;
    } else {
      mkdirSync(destination, { recursive: true });
      run(
        process.platform === 'win32' ? 'npm.cmd' : 'npm',
        ['pack', '--pack-destination', destination],
        staging,
      );
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
