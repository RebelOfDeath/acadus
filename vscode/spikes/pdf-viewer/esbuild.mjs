import { build, context } from 'esbuild';
import { cpSync, mkdirSync, rmSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const watch = process.argv.includes('--watch');
const pdfjs = 'node_modules/pdfjs-dist';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/webview', { recursive: true });

const host = {
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  sourcemap: true,
  minify: false,
  logLevel: 'info',
};

const web = {
  entryPoints: ['webview/viewer.ts'],
  outfile: 'dist/webview/viewer.js',
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'chrome130',
  // The minified build of pdf.js is smaller than what minify applies to the unminified one.
  alias: { 'pdfjs-dist': 'pdfjs-dist/build/pdf.min.mjs' },
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
};

cpSync('webview/viewer.css', 'dist/webview/viewer.css');
// Worker, character maps, standard fonts and wasm are loaded at run time from the resource origin.
cpSync(join(pdfjs, 'build/pdf.worker.min.mjs'), 'dist/webview/pdf.worker.min.mjs');
cpSync(join(pdfjs, 'cmaps'), 'dist/webview/cmaps', { recursive: true });
cpSync(join(pdfjs, 'standard_fonts'), 'dist/webview/standard_fonts', { recursive: true });
cpSync(join(pdfjs, 'wasm'), 'dist/webview/wasm', { recursive: true, filter: (src) => !/LICENSE|nowasm|quickjs/.test(src) });
cpSync(join(pdfjs, 'LICENSE'), 'dist/webview/LICENSE-pdfjs');

if (watch) {
  const a = await context(host);
  const b = await context(web);
  await Promise.all([a.watch(), b.watch()]);
} else {
  await Promise.all([build(host), build(web)]);
  const size = (f) => statSync(f).size;
  const dirSize = (d) => readdirSync(d, { withFileTypes: true }).reduce((t, e) => t + (e.isDirectory() ? dirSize(join(d, e.name)) : size(join(d, e.name))), 0);
  console.log(JSON.stringify({
    'extension.js': size('dist/extension.js'),
    'webview/viewer.js': size('dist/webview/viewer.js'),
    'webview/pdf.worker.min.mjs': size('dist/webview/pdf.worker.min.mjs'),
    'webview/cmaps': dirSize('dist/webview/cmaps'),
    'webview/standard_fonts': dirSize('dist/webview/standard_fonts'),
    'webview/wasm': dirSize('dist/webview/wasm'),
    'dist total': dirSize('dist'),
  }, null, 2));
}
