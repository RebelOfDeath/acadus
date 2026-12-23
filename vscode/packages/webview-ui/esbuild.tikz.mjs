// The diagram editor bundle: media/webview/tikz/editor.js (an ES module) and editor.css, plus the TikZ engine in
// tikz/engine/, copied from @acadus/tikz-engine. The page loads the engine at run time, so it is never bundled here.
// Called by esbuild.mjs.
import { build, context } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** @param {{ production: boolean, watch: boolean }} flags */
export async function buildTikzEditor({ production, watch }) {
  const out = path.resolve('..', 'extension', 'media', 'webview', 'tikz');
  const engine = path.resolve('..', 'tikz-engine');
  const dist = path.join(engine, 'dist');

  // The engine takes a few seconds, so a development build reuses the one that is there.
  if (production || !existsSync(path.join(dist, 'engine.mjs'))) {
    execFileSync(process.execPath, ['esbuild.mjs', ...(production ? ['--production'] : [])], {
      cwd: engine,
      stdio: 'inherit',
    });
  }
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await cp(dist, path.join(out, 'engine'), { recursive: true });
  await cp(path.join(engine, 'vendor', 'LICENSE'), path.join(out, 'LICENSE-tikz-editor.md'));

  /** @type {import('esbuild').BuildOptions} */
  const options = {
    entryPoints: { editor: 'src/tikz/main.tsx' },
    outdir: out,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'chrome120',
    loader: { '.ttf': 'file' },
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
    `diagram editor: editor.js ${await size('editor.js')} bytes, editor.css ${await size('editor.css')} bytes`,
  );
}

// `node esbuild.tikz.mjs` builds the editor alone.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildTikzEditor({
    production: process.argv.includes('--production'),
    watch: process.argv.includes('--watch'),
  });
}
