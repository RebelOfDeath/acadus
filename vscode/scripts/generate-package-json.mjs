// Writes the generated parts of packages/extension/package.json (contributes and the untrusted-workspace
// capability) from the data in packages/extension/src/contributes/, the settings registry in core, and the
// fragments of the other workstreams in packages/extension/contributions/<area>.json (same shape as
// `contributes`; they merge in name order and may not repeat a command, view or setting id).
//
//   node scripts/generate-package-json.mjs           rewrite package.json
//   node scripts/generate-package-json.mjs --check   fail when package.json is out of date
//
// The test packages/extension/test/unit/packageJson.test.ts runs the same check.
import { build } from 'esbuild';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as prettier from 'prettier';

const repoRoot = path.resolve(import.meta.dirname, '..');
const extensionDir = path.join(repoRoot, 'packages', 'extension');
const packagePath = path.join(extensionDir, 'package.json');
const check = process.argv.includes('--check');

const scratch = await mkdtemp(path.join(os.tmpdir(), 'acadus-generate-'));
try {
  const outfile = path.join(scratch, 'generate.mjs');
  const entry = path.join(scratch, 'entry.ts');
  await writeFile(
    entry,
    `export { applyGenerated } from ${JSON.stringify(path.join(extensionDir, 'src', 'contributes', 'generate.ts'))};\n` +
      `export { readFragments } from ${JSON.stringify(path.join(extensionDir, 'src', 'contributes', 'readFragments.ts'))};\n`,
  );
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
  });
  const { applyGenerated, readFragments } = await import(pathToFileURL(outfile).href);
  const current = await readFile(packagePath, 'utf8');
  const fragments = await readFragments(extensionDir);
  const next = applyGenerated(JSON.parse(current), fragments);
  const options = (await prettier.resolveConfig(packagePath)) ?? {};
  const formatted = await prettier.format(JSON.stringify(next, null, 2), {
    ...options,
    filepath: packagePath,
  });
  if (check) {
    if (formatted !== current) {
      console.error(
        'packages/extension/package.json is out of date. Run `npm run generate -w packages/extension`.',
      );
      process.exit(1);
    }
    console.log('packages/extension/package.json is up to date.');
  } else if (formatted === current) {
    console.log('packages/extension/package.json is up to date.');
  } else {
    await writeFile(packagePath, formatted);
    console.log('packages/extension/package.json updated.');
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
