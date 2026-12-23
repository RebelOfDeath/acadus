#!/usr/bin/env node
// Packs the two npm packages of the CLI: `@acadus-io/cli`, and `@acadus-io/tikz`, the diagram engine that
// people add when they want the acadus_tikz_* tools.
//
//   node packages/cli/scripts/pack-npm.mjs <destination folder>       (from the vscode folder)
//
// In this repository they are the workspaces `@acadus/cli` and `@acadus/tikz-engine`. The npm scope `@acadus`
// belongs to someone else, and npm refuses the unscoped `acadus` as too close to an existing package name, so both
// are published in the scope of the npm organisation `acadus-io`. The command is still `acadus`. This script builds
// the bundles, copies what each package ships into a staging folder with a package.json of its own, and runs
// `npm pack` there. Neither package has runtime dependencies or install scripts. The CLI names the engine as an
// optional peer, so npm never installs it unasked.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PUBLISHED_NAME = '@acadus-io/cli';
export const TIKZ_NAME = '@acadus-io/tikz';
/** The CLI tarball stays below this, so the engine or another large part cannot slip back in. */
export const MAX_CLI_BYTES = 1.5 * 1024 * 1024;

/** Files the engine package cannot go without, relative to it: the engine and the notices its licences ask for. */
export const TIKZ_REQUIRED_FILES = ['engine.mjs', 'notices/README.md', 'README.md'];

/** The required files that `folder` does not have. */
export function missingFiles(folder, required = TIKZ_REQUIRED_FILES) {
  return required.filter((file) => !existsSync(path.join(folder, file)));
}

/** The engine versions this CLI works with: the same major and minor version. */
export function peerRange(version) {
  const [major, minor] = version.split('.');
  return version.includes('-') ? version : `~${major}.${minor}.0`;
}

/** The package.json that is published: the workspace's, renamed, without scripts and development dependencies. */
export function publishedManifest(manifest) {
  const published = {
    ...manifest,
    name: PUBLISHED_NAME,
    peerDependencies: { [TIKZ_NAME]: peerRange(manifest.version) },
    peerDependenciesMeta: { [TIKZ_NAME]: { optional: true } },
  };
  delete published.scripts;
  delete published.devDependencies;
  return published;
}

/** The package.json of the engine package, with the version and project links of the CLI. */
export function tikzManifest(cli) {
  return {
    name: TIKZ_NAME,
    version: cli.version,
    description:
      'The diagram engine of Acadus: add it next to @acadus-io/cli for the tools that read and edit TikZ pictures.',
    license: 'SEE LICENSE IN notices/README.md',
    repository: { ...cli.repository, directory: 'vscode/packages/tikz-engine' },
    homepage: cli.homepage,
    bugs: cli.bugs,
    type: 'module',
    files: ['engine.mjs', 'chunks', 'notices', 'README.md'],
    engines: cli.engines,
  };
}

const TIKZ_README = `# @acadus-io/tikz

The diagram engine of [Acadus](https://acadus.io). Install it next to the CLI, in the same version:

    npm install -g @acadus-io/cli @acadus-io/tikz

or, without installing:

    npx -p @acadus-io/cli -p @acadus-io/tikz acadus mcp

The CLI then offers the tools that list, read, edit and render the TikZ pictures of a paper. The package has no
command of its own. It contains TikZ Editor by Dominik Peters (MIT), code derived from PGF (LPPL 1.3c, modified)
and fonts: see notices/README.md.
`;

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/** Runs `npm pack` on a staging folder that `fill` wrote, and returns the size of the tarball. */
function pack(manifest, destination, required, fill) {
  const staging = mkdtempSync(path.join(tmpdir(), 'acadus-npm-'));
  try {
    fill(staging);
    writeFileSync(path.join(staging, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const missing = missingFiles(staging, required);
    if (missing.length > 0) throw new Error(`${manifest.name} is missing ${missing.join(', ')}.`);
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    run(npm, ['pack', '--pack-destination', destination], staging);
    const name = manifest.name.replace('@', '').replace('/', '-');
    return statSync(path.join(destination, `${name}-${manifest.version}.tgz`)).size;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const destination = path.resolve(process.argv[2] ?? '.');
  const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  // Builds both production bundles and copies the repository's LICENSE into the package folder.
  run('node', [path.join('scripts', 'prepack.mjs')], packageDir);
  mkdirSync(destination, { recursive: true });

  const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  const size = pack(publishedManifest(manifest), destination, ['dist/acadus.cjs'], (staging) => {
    for (const entry of manifest.files) {
      cpSync(path.join(packageDir, entry), path.join(staging, entry), { recursive: true });
    }
  });
  if (size > MAX_CLI_BYTES) {
    throw new Error(`${PUBLISHED_NAME} is ${size} bytes, more than the ${MAX_CLI_BYTES} allowed.`);
  }
  const engine = path.resolve(packageDir, '..', 'tikz-engine', 'dist');
  pack(tikzManifest(manifest), destination, TIKZ_REQUIRED_FILES, (staging) => {
    cpSync(engine, staging, { recursive: true });
    writeFileSync(path.join(staging, 'README.md'), TIKZ_README);
  });
}
