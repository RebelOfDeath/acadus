// Bundles the webview apps into the extension's media folder (media/webview/).
//
// Entry points: `src/main.ts` (the shell page) and every `src/**/*.entry.ts` or `*.entry.tsx`, so a workstream
// adds a webview by adding a file and never edits this list. `src/views/runs.entry.tsx` becomes
// `media/webview/views/runs.entry.js` with its stylesheet next to it. The codicon font is bundled once by the
// kit stylesheet (`src/kit/kit.css`), so pages use `<span class="codicon codicon-...">` and no icon element.
//
//   node esbuild.mjs               development build
//   node esbuild.mjs --production  minified build, prints the size of every bundle
//   node esbuild.mjs --watch       rebuild on change
import { build, context } from 'esbuild';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { buildPdfViewer } from './esbuild.pdf.mjs';
import { buildSlideEditor } from './esbuild.slides.mjs';
import { buildTikzEditor } from './esbuild.tikz.mjs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const outdir = path.resolve('..', 'extension', 'media', 'webview');

/** All `*.entry.ts(x)` files under `dir`, keyed by their path relative to `src` without the extension. */
function discoverEntries(dir, base = dir) {
  const found = {};
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) Object.assign(found, discoverEntries(full, base));
    else if (/\.entry\.tsx?$/.test(item.name)) {
      found[path.relative(base, full).replace(/\.tsx?$/, '')] = full;
    }
  }
  return found;
}

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: { main: 'src/main.ts', ...discoverEntries('src') },
  outdir,
  bundle: true,
  platform: 'browser',
  format: 'iife',
  // The webview runs in VS Code's Chromium.
  target: 'chrome120',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  sourcemap: true,
  sourcesContent: false,
  minify: production,
  logLevel: 'info',
  loader: { '.ttf': 'file' },
  metafile: true,
};

function report(metafile) {
  const rows = Object.entries(metafile.outputs)
    .filter(([file]) => /\.(js|css)$/.test(file))
    .map(([file]) => {
      const full = path.resolve(file);
      const bytes = statSync(full).size;
      const gz = gzipSync(readFileSync(full)).length;
      return { file: path.relative(outdir, full), bytes, gz };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
  for (const row of rows) {
    console.log(
      `  ${row.file.padEnd(40)} ${(row.bytes / 1024).toFixed(1).padStart(8)} KB  ${(row.gz / 1024).toFixed(1).padStart(7)} KB gzip`,
    );
  }
}

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  const result = await build(options);
  if (production) report(result.metafile);
}

// The PDF viewer is its own bundle (an ES module with a worker); see esbuild.pdf.mjs.
await buildPdfViewer({ production, watch });

// The diagram editor is an ES module that loads the TikZ engine at run time; see esbuild.tikz.mjs.
await buildTikzEditor({ production, watch });

// The slide editor is an ES module that draws the compiled pages with pdf.js; see esbuild.slides.mjs.
await buildSlideEditor({ production, watch });
