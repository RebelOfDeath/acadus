// Bundles the CLI into one file (dist/acadus.cjs) with the resources that core reads at run time next to
// it (dist/resources). The package has no runtime dependencies. Run with --production to minify.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { buildCardAssets } from './scripts/build-cards.mjs';

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;

const production = process.argv.includes('--production');

function copyResources() {
  const from = path.resolve('..', 'core', 'resources');
  const to = path.resolve('dist', 'resources');
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  if (!existsSync(from)) return;
  cpSync(from, to, {
    recursive: true,
    filter: (source) => path.basename(source) !== 'README.md',
  });
}
copyResources();

// The diagram engine is a package of its own (@acadus-io/tikz) that the CLI loads at run time, so nothing of
// it is copied here. A checkout uses the build in packages/tikz-engine, which is made now if it is missing.
function buildTikzEngine() {
  const engine = path.resolve('..', 'tikz-engine');
  // A copy an earlier build left here would ship with the package.
  rmSync(path.resolve('dist', 'tikz-engine'), { recursive: true, force: true });
  // The engine takes a few seconds, so a development build reuses the one that is there.
  if (production || !existsSync(path.join(engine, 'dist', 'engine.mjs'))) {
    execFileSync(process.execPath, ['esbuild.mjs', ...(production ? ['--production'] : [])], {
      cwd: engine,
      stdio: 'inherit',
    });
  }
}
buildTikzEngine();

// web-tree-sitter's ESM entry reads import.meta.url, which is empty in a CommonJS bundle. Alias the package
// to its CommonJS build, as the extension does.
const require = createRequire(import.meta.url);
const webTreeSitter = require.resolve('web-tree-sitter');

const cards = buildCardAssets();

const outfile = 'dist/acadus.cjs';
await build({
  entryPoints: ['src/main.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  alias: { 'web-tree-sitter': webTreeSitter },
  define: {
    'import.meta.dirname': '__dirname',
    __ACADUS_CLI_VERSION__: JSON.stringify(version),
    // The MCP Apps cards, bundled for the browser (src/mcp/apps).
    __ACADUS_CARD_SCRIPT__: JSON.stringify(cards.script),
    __ACADUS_CARD_CSS__: JSON.stringify(cards.css),
  },
  banner: { js: '#!/usr/bin/env node' },
  minify: production,
  sourcemap: !production,
  logLevel: 'info',
});
chmodSync(outfile, 0o755);
// A map left by a development build would ship with the package.
if (production) rmSync(`${outfile}.map`, { force: true });
