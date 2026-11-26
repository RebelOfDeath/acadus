// Bundles the webview app into the extension's media folder: media/webview/main.js and main.css.
import { build, context } from 'esbuild';
import path from 'node:path';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: {
    main: 'src/main.ts',
    review: 'src/review/main.tsx',
    forms: 'src/forms/main.tsx',
  },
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
  jsx: 'automatic',
  jsxImportSource: 'preact',
  assetNames: 'assets/[name]-[hash]',
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
