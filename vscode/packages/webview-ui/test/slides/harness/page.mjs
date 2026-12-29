// Serves the built slide editor to a headless Chromium through request interception (no server, no window), with the
// host of host.ts, which runs real TeX. Used by e2e.mjs, shots.mjs and perf.mjs.
/* global window -- functions passed to the page run in the browser */
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { THEMES } from './themes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const built = path.resolve(here, '../../../../extension/media/webview/slides');
const resources = path.resolve(here, '../../../../core/resources');
const ORIGIN = 'http://slides.test';

const TYPES = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

function html(theme) {
  const t = THEMES[theme];
  const vars = Object.entries(t.vars)
    .map(([k, v]) => `--vscode-${k}:${v};`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8">
<style>:root{${vars}--vscode-font-family:-apple-system,BlinkMacSystemFont,sans-serif;--vscode-font-size:13px;--vscode-editor-font-family:Menlo,monospace}</style>
<link rel="stylesheet" href="/editor.css"></head>
<body class="${t.class}"><div id="root"></div>
<script>window.acadusHost={onmessage:null,postMessage:(m)=>window.toHost(JSON.parse(JSON.stringify(m)))}</script>
<script type="module" src="/editor.js"></script></body></html>`;
}

/** Bundles host.ts for Node, once for each run. */
let bundled;
async function hostModule(dir) {
  if (bundled) return bundled;
  const outfile = path.join(dir, 'host.mjs');
  await build({
    entryPoints: [path.join(here, 'host.ts')],
    bundle: true,
    outfile,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
    banner: {
      js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
    },
  });
  return (bundled = await import(pathToFileURL(outfile).href));
}

export async function openSlides({
  source,
  values,
  tex = true,
  editable = true,
  icons,
  theme = 'light',
  width = 1360,
  height = 820,
}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'acadus-slides-e2e-'));
  const { createHost } = await hostModule(mkdtempSync(path.join(tmpdir(), 'acadus-slides-host-')));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.stack ?? error)));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
  });
  const host = createHost({
    dir,
    resources,
    source,
    values,
    icons,
    tex,
    editable,
    send: (message) =>
      page.evaluate((m) => window.acadusHost.onmessage?.(m), message).catch(() => undefined),
  });
  await page.exposeFunction('toHost', (message) => host.receive(message));
  await page.route(`${ORIGIN}/**`, (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (name === '') return route.fulfill({ contentType: 'text/html', body: html(theme) });
    try {
      return route.fulfill({
        contentType: TYPES[path.extname(name)] ?? 'application/octet-stream',
        body: readFileSync(path.join(built, path.normalize(name))),
      });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  await page.addInitScript(() => {
    window.__slidesDebug = true;
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForSelector('.sl-list, .sl-cover, .sl-page');
  return {
    browser,
    page,
    host,
    errors,
    dir,
    /** Until every change is in the document and TeX has drawn the slide. */
    async settle({ deck = false } = {}) {
      await page.waitForTimeout(60);
      await page.waitForFunction(
        (all) => {
          const { store, canvas } = window.__slides;
          const { slide, views } = store.state;
          return (
            !store.busy &&
            !canvas.busy &&
            (views.noTex ||
              views.problems.length > 0 ||
              store.deck.slides.length === 0 ||
              (store.views.isCurrent(slide) && canvas.bitmap)) &&
            (!all || !store.views.busy)
          );
        },
        deck,
        { timeout: 90_000 },
      );
      await page.waitForTimeout(120);
    },
    async close() {
      await browser.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
