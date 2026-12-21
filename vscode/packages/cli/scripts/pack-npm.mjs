#!/usr/bin/env node
// Packs the CLI for npm under the package name `acadus`.
//
//   node packages/cli/scripts/pack-npm.mjs <destination folder>       (from the vscode folder)
//
// In this repository the package is the workspace `@acadus/cli`, since the VS Code extension's package is already
// named `acadus` and npm workspaces need distinct names. The npm scope `@acadus` belongs to someone else, so the
// published package is the unscoped `acadus`. This script builds the bundle, copies what the package ships into a
// staging folder with a package.json that has the published name and no development fields, and runs `npm pack`
// there. The bundle has no runtime dependencies, so the published package.json lists none.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PUBLISHED_NAME = 'acadus';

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
    mkdirSync(destination, { recursive: true });
    run(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['pack', '--pack-destination', destination],
      staging,
    );
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
