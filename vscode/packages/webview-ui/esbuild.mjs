// Bundles the webview app into the extension's media folder: media/webview/main.js and main.css.
import { build, context } from 'esbuild';
import path from 'node:path';
import { buildPdfViewer } from './esbuild.pdf.mjs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: { main: 'src/main.ts' },
  outdir: path.resolve('..', 'extension', 'media', 'webview'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  // The webview runs in VS Code's Chromium.
  target: 'chrome120',
  sourcemap: true,
  sourcesContent: false,
  minify: production,
  logLevel: 'info',
  loader: { '.ttf': 'file' },
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}

// The PDF viewer is its own bundle (an ES module with a worker); see esbuild.pdf.mjs.
await buildPdfViewer({ production, watch });
