// The slide editor with real TeX: the host by itself, and with the built page in a headless Chromium under the
// Content Security Policy the extension sends. No window opens and nothing is read from the network: every request is
// answered from the built media folder. Run `npm run build` first; without it the page is skipped.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { plainSource } from '@acadus/core';
import { useTempProjects } from '@acadus/core/testing/vitest';
import { type Browser, chromium } from 'playwright-core';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { slidesHtml } from '../../src/slides/html';
import { fakeVscode } from '../unit/fakeVscode';

vi.mock('vscode', async () => (await import('../unit/fakeVscode')).fakeVscode.module);

const { DECK, openSlides } = await import('./support');

const media = path.resolve(import.meta.dirname, '../../media/webview');
const PAGE = 'https://page.test';
const ASSETS = 'https://assets.test';
const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

const hasTex = (() => {
  try {
    execFileSync('pdflatex', ['--version'], { stdio: 'ignore' });
    execFileSync('kpsewhich', ['beamer.cls', 'textpos.sty'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const hasPage =
  existsSync(path.join(media, 'slides', 'editor.js')) && existsSync(chromium.executablePath());

const temp = useTempProjects();
beforeEach(() => fakeVscode.reset());

describe.skipIf(!hasTex)('the slide editor with TeX', () => {
  it('compiles a deck, reports an error with its line, and lets two editors compile at once', async () => {
    const s = await openSlides(temp);
    await s.ready();
    const source = plainSource(DECK);
    const compile = async (editor: Pick<typeof s, 'page'>, params: object) =>
      (await editor.page.request('compile', params, 60_000))['result'] as Record<string, unknown>;
    const other = s.open('custom');
    await other.ready();
    const [first, second] = await Promise.all([
      compile(s, { source, scope: 'deck' }),
      compile(other, { source, scope: 'deck' }),
    ]);
    for (const result of [first, second]) {
      expect(result).toMatchObject({ ok: true });
      const pdf = Buffer.from(result['pdfBase64'] as string, 'base64');
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
    const bad = plainSource(DECK.replace('Two', '\\nosuchcommand'));
    await s.change([['Two', '\\nosuchcommand']]);
    const failed = await compile(s, { source: bad, scope: 'deck' });
    expect(failed).toMatchObject({ ok: false, kind: 'failed' });
    expect(failed['problems']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ line: DECK.slice(0, DECK.indexOf('Two')).split('\n').length }),
      ]),
    );
  }, 120_000);
});

describe.skipIf(!hasTex || !hasPage)('the slide editor page under its CSP', () => {
  let browser: Browser | undefined;
  afterAll(() => browser?.close());

  it('draws the slides, writes what is typed into the document, and exports and presents', async () => {
    const s = await openSlides(temp);
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(String(error.stack ?? error)));
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text());
    });
    // The page and the session speak as they do in a webview.
    await page.exposeFunction('toHost', (message: unknown) => s.page.send(message));
    const post = s.page.webview.postMessage.bind(s.page.webview);
    s.page.webview.postMessage = (message) => {
      const text = JSON.stringify(message);
      void page
        .evaluate(`window.postMessage(${text.replaceAll('<', '\\u003c')}, '*')`)
        .catch(() => undefined);
      return post(message);
    };
    // Scripts as text: the extension is compiled without the DOM library.
    await page.addInitScript({
      content: `(() => {
  document.addEventListener('securitypolicyviolation', (event) => {
    console.error('CSP ' + event.violatedDirective + ' ' + event.blockedURI);
  });
  let state;
  window.acquireVsCodeApi = () => ({
    postMessage: (message) => window.toHost(message),
    getState: () => state,
    setState: (value) => { state = value; window.savedState = value; },
  });
})();`,
    });
    const html = slidesHtml({
      cspSource: ASSETS,
      assetBase: `${ASSETS}/slides`,
      pdfBase: `${ASSETS}/pdf`,
      nonce: 'bm9uY2Utb2YtdGhlLXRlc3Q',
      title: 'talk.tex',
      state: { uri: 'file:///talk.tex', slide: 1 },
    });
    await page.route(`${PAGE}/**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: html }),
    );
    await page.route(`${ASSETS}/**`, (route) => {
      const file = path.join(media, path.normalize(new URL(route.request().url()).pathname));
      // The package has no worker in this folder, so the page may not ask for it.
      if (!existsSync(file) || file.includes('slides/pdf.worker') || file.includes('slides/wasm'))
        return route.fulfill({ status: 404, body: '' });
      return route.fulfill({
        contentType: TYPES[path.extname(file)] ?? 'application/octet-stream',
        headers: { 'access-control-allow-origin': '*' },
        body: readFileSync(file),
      });
    });
    await page.goto(`${PAGE}/index.html`);
    page.setDefaultTimeout(30_000);
    try {
      await page.locator('.sl-canvas').waitFor();
      await page.locator('.sl-list canvas, .sl-list img').nth(1).waitFor();
      const text = page.locator('button[aria-label="Text"]');
      await text.click();
      await page.locator('[contenteditable=true]').waitFor();
      // The host is told, so that Ctrl+B is bold there and the side bar elsewhere.
      await vi.waitFor(() => expect(s.calls).toContainEqual(['typing', true]));
      await page.keyboard.type('Typed at 50%');
      await page.keyboard.press('Escape');
      await vi.waitFor(() => expect(s.document.getText()).toContain('Typed at 50\\%'), {
        timeout: 10_000,
      });

      s.session.showDialog('present');
      await page.locator('dialog').waitFor();
      await page.locator('dialog button').last().click();
      await vi.waitFor(() => expect(s.calls.some(([kind]) => kind === 'present')).toBe(true), {
        timeout: 60_000,
      });
      const [, , presentation] = s.calls.find(([kind]) => kind === 'present') as string[];
      expect(presentation).toMatch(/<!doctype html/i);
      const shot = process.env['ACADUS_SLIDES_SHOT'];
      if (shot) {
        await mkdir(path.dirname(shot), { recursive: true });
        await writeFile(shot, await page.screenshot());
      }
    } catch (error) {
      const shot = process.env['ACADUS_SLIDES_SHOT'];
      if (shot) await writeFile(shot, await page.screenshot());
      throw new Error(`${String(error)}\n${problems.join('\n')}`, { cause: error });
    }
    expect(problems).toEqual([]);
    expect(s.session.problems).toEqual([]);
    const state = await page.evaluate<unknown>('window.savedState');
    expect(state).toMatchObject({ uri: expect.stringMatching(/talk\.tex$/) as string });
  }, 180_000);
});
