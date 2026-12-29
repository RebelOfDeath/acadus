// Bundles the extension into one file (dist/extension.js) and, for the integration tests, the
// test runner and suites into out/test/. Run with --production to minify, --watch to rebuild.
import { build, context } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { areasEsbuildPlugin } from '../../scripts/areas-module.mjs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const onlyExtension = process.argv.includes('--extension-only');

/**
 * Copies the resources that core reads at run time (templates, prompts, `.sty` files, skills) to
 * dist/resources, which the extension sets as the root of the Resources seam at activation. The README
 * files of the source folders stay behind.
 */
function copyResources() {
  const from = path.resolve('..', 'core', 'resources');
  const to = path.resolve('dist', 'resources');
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  if (!existsSync(from)) return;
  cpSync(from, to, {
    recursive: true,
    // Notes for maintainers stay behind.
    filter: (source) => path.basename(source) !== 'README.md',
  });
}
copyResources();

/**
 * esbuild picks the `import` condition of web-tree-sitter, whose ESM entry reads `import.meta.url`. That is
 * empty in a CommonJS bundle and `Parser.init` then throws, so the package is aliased to its CommonJS build.
 */
const require = createRequire(import.meta.url);
// `require` resolves the package with the `require` condition, which is the CommonJS build.
const webTreeSitter = require.resolve('web-tree-sitter');

/** @type {import('esbuild').BuildOptions} */
const common = {
  plugins: [areasEsbuildPlugin(path.resolve('src', 'areas'))],
  alias: { 'web-tree-sitter': webTreeSitter },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  // VS Code 1.101 runs on Node 22.
  target: 'node22',
  logLevel: 'info',
  sourcemap: true,
};

/** @type {import('esbuild').BuildOptions} */
const extension = {
  ...common,
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  // The editor provides this module at runtime.
  external: ['vscode'],
  minify: production,
  sourcesContent: false,
};

function testEntries(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'unit' ? [] : testEntries(full);
    // Vitest runs the integration tests by itself.
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.integration.test.ts') ? [full] : [];
  });
}

/** @type {import('esbuild').BuildOptions} */
const tests = {
  ...common,
  entryPoints: testEntries('test'),
  outdir: 'out/test',
  outbase: 'test',
  external: ['vscode', 'mocha', '@vscode/test-electron'],
};

const configs = onlyExtension || production ? [extension] : [extension, tests];

if (watch) {
  for (const config of configs) {
    const ctx = await context(config);
    await ctx.watch();
  }
} else {
  await Promise.all(configs.map((config) => build(config)));
}
