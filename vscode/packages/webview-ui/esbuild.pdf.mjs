// The PDF viewer bundle (E3): media/webview/pdf/viewer.js and viewer.css, plus the pdf.js worker and the wasm
// image decoders that the viewer loads at run time, and the codicon font that its stylesheet loads. Called by esbuild.mjs.
import { build, context } from 'esbuild';
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

/** @param {{ production: boolean, watch: boolean }} flags */
export async function buildPdfViewer({ production, watch }) {
  const out = path.resolve('..', 'extension', 'media', 'webview', 'pdf');
  const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  /** @type {import('esbuild').BuildOptions} */
  const options = {
    entryPoints: { viewer: 'src/pdf/main.tsx' },
    outdir: out,
    bundle: true,
    platform: 'browser',
    // pdf.js is an ES module with top-level await, and the page loads the bundle as a module.
    format: 'esm',
    target: 'chrome120',
    // The legacy build: the modern one needs `Uint8Array.prototype.toHex` and other features of Chromium 140, and VS Code 1.101
    // (the minimum) runs Chromium 134. The minified build is smaller than what esbuild makes of the unminified one.
    alias: { 'pdfjs-dist': 'pdfjs-dist/legacy/build/pdf.min.mjs' },
    // The kit stylesheet imports the codicon font; esbuild copies it next to viewer.css.
    loader: { '.ttf': 'file' },
    jsx: 'automatic',
    jsxImportSource: 'preact',
    minify: production,
    sourcemap: production ? false : 'linked',
    sourcesContent: false,
    legalComments: 'none',
    logLevel: 'info',
  };

  // The worker is a separate file: it is 1.3 MB and loads in parallel with the PDF. It is named .js so the
  // extension's .vscodeignore allow list ships it; the viewer starts it as a module worker from a blob.
  await cp(
    path.join(pdfjs, 'legacy', 'build', 'pdf.worker.min.mjs'),
    path.join(out, 'pdf.worker.js'),
  );
  // JBIG2, JPEG 2000 and ICC profile decoders, fetched on demand. cmaps/ and standard_fonts/ are left out (decision L18).
  await cp(path.join(pdfjs, 'wasm'), path.join(out, 'wasm'), {
    recursive: true,
    filter: (src) => !/LICENSE|nowasm|quickjs/.test(src),
  });
  await cp(path.join(pdfjs, 'LICENSE'), path.join(out, 'LICENSE-pdfjs.md'));

  if (watch) {
    const ctx = await context(options);
    await ctx.watch();
    return;
  }
  await build(options);
  const size = async (f) => (await stat(path.join(out, f))).size;
  console.log(
    `pdf viewer: viewer.js ${await size('viewer.js')} bytes, viewer.css ${await size('viewer.css')} bytes, pdf.worker.js ${await size('pdf.worker.js')} bytes`,
  );
}
