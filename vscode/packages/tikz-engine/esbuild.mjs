// Builds the engine once as an ES module with lazily loaded font chunks: dist/engine.mjs and dist/chunks/*.mjs.
// The webview, the extension host and the CLI all load this one build, so no bundle carries its own copy. The
// builds of the extension and the CLI copy dist/ (see packages/webview-ui/esbuild.tikz.mjs and packages/cli/esbuild.mjs).
import { build } from 'esbuild';
import { cpSync, rmSync } from 'node:fs';
import path from 'node:path';

const production = process.argv.includes('--production');
const vendor = path.resolve('vendor');

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: { engine: 'src/index.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  chunkNames: 'chunks/[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  // Runs in a webview and in Node, so it may use neither the DOM nor Node modules.
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: ['chrome120', 'node20'],
  alias: {
    '@tikz-editor/core': path.join(vendor, 'core', 'src'),
    '@tikz-editor/lezer-tex': path.join(vendor, 'lezer-tex', 'src'),
    '@tikz-editor/lezer-tikz': path.join(vendor, 'lezer-tikz', 'src'),
  },
  tsconfig: 'tsconfig.json',
  // Font data is the bulk of the build and unreadable either way; always minified, so development builds stay quick to load.
  minify: true,
  keepNames: !production,
  legalComments: 'none',
  // Bundling drops the headers of the source files, so each output file says where the notices are.
  banner: {
    js: '/* Includes TikZ Editor (MIT, Dominik Peters), code derived from PGF (LPPL 1.3c, modified) and fonts. See notices/README.md. */',
  },
  logLevel: 'warning',
});

// The notices travel with the engine: whoever copies dist/ ships them too.
cpSync('notices', path.join('dist', 'notices'), { recursive: true });
cpSync(path.join('vendor', 'LICENSE'), path.join('dist', 'notices', 'tikz-editor-MIT.txt'));
