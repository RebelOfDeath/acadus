// The built page in a headless Chromium under the Content Security Policy the extension sends. No window opens
// and nothing is read from the network: every request is answered from the built media folder. The page has
// another origin than its files, as in a webview. Run `npm run build` first; without it the test is skipped.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type Browser, chromium } from 'playwright-core';
import { afterAll, describe, expect, it } from 'vitest';
import { tikzHtml } from '../../src/tikz/html';

const media = path.resolve(import.meta.dirname, '../../media/webview/tikz');
const PAGE = 'https://page.test';
const ASSETS = 'https://assets.test';

const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};

const SOURCE = `\\begin{tikzpicture}
\\node[draw, rounded corners, fill=blue!10] (a) at (0,0) {Encoder $x^2$};
\\node[draw] (b) at (4,0) {Decoder};
\\draw[->] (a) -- (b);
\\end{tikzpicture}
`;

/** An editor API that opens `source` and answers every request. CSP violations become console errors. */
function fakeHost(source: string): string {
  const open = {
    source,
    version: 1,
    title: 'figure.tikz',
    figureIndex: 0,
    context: '',
    editable: true,
    settings: { snap: true, grid: true, autoPreview: false },
    paperWidths: [],
  };
  return `(() => {
  document.addEventListener('securitypolicyviolation', (event) => {
    console.error('CSP ' + event.violatedDirective + ' ' + event.blockedURI);
  });
  const reply = (data) => setTimeout(() => window.postMessage(data, '*'), 0);
  let state;
  window.acquireVsCodeApi = () => ({
    postMessage(message) {
      if (message.name === 'ready') reply({ type: 'event', name: 'open', payload: ${JSON.stringify(open)} });
      if (message.type !== 'request') return;
      const result = message.method === 'loadGraphics' ? {} : false;
      reply({ type: 'response', id: message.id, ok: true, result });
    },
    getState: () => state,
    setState: (value) => { state = value; window.savedState = value; },
  });
})();`;
}

const available =
  existsSync(path.join(media, 'editor.js')) && existsSync(chromium.executablePath());

describe.skipIf(!available)('the diagram editor page under its CSP', () => {
  let browser: Browser | undefined;
  afterAll(() => browser?.close());

  it('loads the engine as modules and draws the picture without a violation', async () => {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const problems: string[] = [];
    const loaded: string[] = [];
    page.on('pageerror', (error) => problems.push(String(error.stack ?? error)));
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text());
    });
    // Scripts as text: the extension is compiled without the DOM library.
    await page.addInitScript({ content: fakeHost(SOURCE) });
    const html = tikzHtml({
      cspSource: ASSETS,
      assetBase: ASSETS,
      nonce: 'bm9uY2Utb2YtdGhlLXRlc3Q',
      title: 'figure.tikz',
      state: { uri: 'file:///figure.tikz', figureIndex: 0 },
    });
    await page.route(`${PAGE}/**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: html }),
    );
    await page.route(`${ASSETS}/**`, (route) => {
      const name = path.normalize(new URL(route.request().url()).pathname).slice(1);
      const file = path.join(media, name);
      if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
      loaded.push(name);
      return route.fulfill({
        contentType: TYPES[path.extname(name)] ?? 'application/octet-stream',
        headers: { 'access-control-allow-origin': '*' },
        body: readFileSync(file),
      });
    });
    await page.goto(`${PAGE}/index.html`);
    // The words of a node on the screen mean that the engine, its text shaper and its fonts all loaded.
    // Not `waitForFunction`: it evaluates a string in the page, which the policy refuses.
    await page
      .locator('#root svg path')
      .nth(8)
      .waitFor({ state: 'attached', timeout: 45_000 })
      .catch((error: unknown) => problems.push(String(error)));
    await page.waitForTimeout(1500);
    const shot = process.env['ACADUS_TIKZ_SHOT'];
    if (shot) await page.screenshot({ path: shot });
    expect(problems).toEqual([]);
    expect(loaded).toContain('engine/engine.mjs');
    expect(loaded.some((name) => name.startsWith('engine/chunks/'))).toBe(true);
    // What a restored panel is given: the file and the picture.
    const state = await page.evaluate<unknown>('window.savedState');
    expect(state).toMatchObject({ uri: 'file:///figure.tikz', figureIndex: 0 });
  }, 90_000);
});
