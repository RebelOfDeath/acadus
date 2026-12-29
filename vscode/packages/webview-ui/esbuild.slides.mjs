// The slide editor bundle: media/webview/slides/editor.js (an ES module) and editor.css, plus the pdf.js worker and the
// image decoders that the page loads at run time. The folder has everything the page needs, so that another host can
// ship it alone. Called by esbuild.mjs.
import { build, context } from 'esbuild';
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

/** @param {{ production: boolean, watch: boolean }} flags */
export async function buildSlideEditor({ production, watch }) {
  const out = path.resolve('..', 'extension', 'media', 'webview', 'slides');
  const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  // As in esbuild.pdf.mjs: named .js so that the allow list of the extension package ships it.
  await cp(
    path.join(pdfjs, 'legacy', 'build', 'pdf.worker.min.mjs'),
    path.join(out, 'pdf.worker.js'),
  );
  await cp(path.join(pdfjs, 'wasm'), path.join(out, 'wasm'), {
    recursive: true,
    filter: (src) => !/LICENSE|nowasm|quickjs/.test(src),
  });
  await cp(path.join(pdfjs, 'LICENSE'), path.join(out, 'LICENSE-pdfjs.md'));

  /** @type {import('esbuild').BuildOptions} */
  const options = {
    entryPoints: { editor: 'src/slides/main.tsx' },
    outdir: out,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'chrome120',
    // The legacy build, for the reason given in esbuild.pdf.mjs.
    alias: { 'pdfjs-dist': 'pdfjs-dist/legacy/build/pdf.min.mjs' },
    loader: { '.ttf': 'file', '.png': 'dataurl' },
    jsx: 'automatic',
    jsxImportSource: 'preact',
    minify: production,
    sourcemap: production ? false : 'linked',
    sourcesContent: false,
    legalComments: 'none',
    logLevel: 'info',
  };

  if (watch) {
    const ctx = await context(options);
    await ctx.watch();
    return;
  }
  await build(options);
  const size = async (file) => (await stat(path.join(out, file))).size;
  console.log(
    `slide editor: editor.js ${await size('editor.js')} bytes, editor.css ${await size('editor.css')} bytes`,
  );
}

// `node esbuild.slides.mjs` builds the editor alone.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildSlideEditor({
    production: process.argv.includes('--production'),
    watch: process.argv.includes('--watch'),
  });
}
