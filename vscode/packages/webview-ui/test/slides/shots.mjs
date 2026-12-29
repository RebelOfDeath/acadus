// Takes screenshots of the built slide editor on a deck like that of a research talk, with real TeX and no window:
// node test/slides/shots.mjs <folder>. Needs a build (node esbuild.slides.mjs).
/* global window, document -- functions passed to the page run in the browser */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openSlides } from './harness/page.mjs';
import { TALK, TALK_VALUES } from './harness/talk.mjs';

const folder = process.argv[2];
if (!folder) throw new Error('Name a folder for the screenshots.');
mkdirSync(folder, { recursive: true });

const session = await openSlides({ source: TALK, values: TALK_VALUES, width: 1440, height: 860 });
const { page, host, settle, errors } = session;
page.setDefaultTimeout(20_000);
const shoot = (name, of = page) => of.screenshot({ path: path.join(folder, `${name}.png`) });
const show = async (slide) => {
  await page.evaluate((i) => window.__slides.store.setSlide(i), slide);
  await settle();
};
const select = (ids) => page.evaluate((ids) => window.__slides.store.select(ids), ids);
/** A point on the canvas, from a share of the box of an element. */
const point = (id, x, y) =>
  page.evaluate(
    ([id, x, y]) => {
      const { store, canvas } = window.__slides;
      const box = store.scene().boxes.get(id);
      return canvas.clientOf({ x: box.x + box.width * x, y: box.y + box.height * y });
    },
    [id, x, y],
  );
const mac = process.platform === 'darwin';
const END = mac ? 'Meta+ArrowRight' : 'End';
const SELECT_LINE = mac ? 'Shift+Meta+ArrowLeft' : 'Shift+Home';
const tab = (name) => page.click(`role=tab[name=${name}]`);

await settle({ deck: true });
await show(1);
await shoot('01-overview');

await page.click('button[aria-label="Components"]');
await page.waitForTimeout(300);
await shoot('01-components');
await page.keyboard.press('Escape');

let at = await point('1/0', 0.3, 0.92);
await page.mouse.dblclick(at.x, at.y);
await page.waitForSelector('[contenteditable=true]');
await page.keyboard.press(END);
await page.keyboard.press('Enter');
await page.keyboard.type('The answer depends on how well they know the file');
await page.keyboard.press(SELECT_LINE);
await shoot('02-edit-text-in-place');
await page.keyboard.press('Escape');
await settle();

await show(2);
at = await point('2/2', 0.2, 0.5);
await page.mouse.move(at.x, at.y);
await page.mouse.down();
const other = await point('2/1', 0.2, 0.5);
await page.mouse.move(at.x - 20, other.y + 14, { steps: 5 });
await page.mouse.move(at.x + 14, other.y + 3, { steps: 5 });
await page.waitForTimeout(150);
await shoot('03-drag-with-guides');
await page.mouse.up();
await settle();

await show(3);
await select(['3/0.1.0']);
await tab('Animation');
await page.locator('.sl-steps input[type=range]').fill('2');
await settle();
await shoot('04-animation');
await tab('Design');

at = await point('3/0.0.0', 0.12, 0.6);
await page.mouse.dblclick(at.x, at.y);
await page.waitForSelector('[contenteditable=true]');
await shoot('05-table');
await page.keyboard.press('Escape');
await settle();

await show(2);
at = await point('2/1', 0.1, 0.9);
await page.mouse.dblclick(at.x, at.y);
await page.waitForSelector('[contenteditable=true]');
await page.keyboard.press(END);
await page.click('button[aria-label*="value"]');
await page.waitForTimeout(250);
await shoot('06-insert-value');
await page.keyboard.press('Escape');
await page.keyboard.press('Escape');
await settle();

await page.click('button[aria-label^="Choose a template"]');
await page.waitForTimeout(3000);
await shoot('07-templates');
await page.keyboard.press('Escape');

const [outlook, study] = [
  await page.locator('.sl-list__section', { hasText: 'Outlook' }).boundingBox(),
  await page.locator('.sl-list__section', { hasText: 'Study' }).boundingBox(),
];
await page.mouse.move(outlook.x + 40, outlook.y + 10);
await page.mouse.down();
await page.mouse.move(study.x + 40, study.y + 30, { steps: 6 });
await page.waitForTimeout(150);
await shoot('17-move-a-section');
await page.mouse.move(outlook.x + 40, outlook.y + 10, { steps: 6 });
await page.mouse.up();
await settle();

await show(4);
await page.click('button[aria-label=Formula]');
await page.locator('dialog textarea').fill('\\bar{t} = \\frac{1}{n} \\sum_{i=1}^{n} t_i');
await page.waitForTimeout(2500);
await shoot('08-formula');
await page.keyboard.press('Escape');

await page.click('button[aria-label^="Export"]');
await shoot('09-export');
await page.click('dialog .sl-primary');
await page.waitForSelector('.sl-dialog h2:has-text("is saved")', { timeout: 60_000 });
await shoot('10-export-report');
await page.click('dialog .sl-primary');

await page.click('button:has-text("Source")');
await page.waitForTimeout(400);
await shoot('11-source');
await page.click('button:has-text("Source")');

await show(3);
await page.click('button[aria-label="Present"]');
await page.click('dialog .sl-primary');
for (let i = 0; i < 300 && host.presented.length === 0; i++) await page.waitForTimeout(100);
const scratch = mkdtempSync(path.join(tmpdir(), 'acadus-present-'));
const file = path.join(scratch, 'talk.html');
writeFileSync(file, host.presented[0]);
const context = await session.browser.newContext({
  viewport: { width: 1440, height: 810 },
  deviceScaleFactor: 2,
});
const talk = await context.newPage();
talk.on('pageerror', (error) => errors.push(String(error)));
await talk.goto(pathToFileURL(file).href);
await talk.waitForTimeout(600);
for (let i = 0; i < 6; i++) {
  await talk.keyboard.press('ArrowRight');
  await talk.waitForTimeout(500);
}
await talk.waitForTimeout(400);
await shoot('12-audience', talk);
const [presenter] = await Promise.all([context.waitForEvent('page'), talk.keyboard.press('s')]);
await presenter.waitForTimeout(900);
await shoot('13-presenter', presenter);
for (const [name, width, height] of [
  ['16x10', 1440, 900],
  ['4x3', 1024, 768],
  ['small', 1024, 600],
  ['wide', 2100, 900],
]) {
  await presenter.setViewportSize({ width, height });
  await presenter.waitForTimeout(200);
  await shoot(`13-presenter-${name}`, presenter);
}
await presenter.setViewportSize({ width: 1440, height: 900 });
await presenter.keyboard.press('2');
await presenter.keyboard.press('Enter');
await presenter.keyboard.press('ArrowLeft');
await presenter.waitForTimeout(300);
await shoot('13-presenter-section-page', presenter);
await presenter.evaluate(() => {
  document.getElementById('notes').classList.remove('empty');
  document.getElementById('notes').textContent =
    'Say who took part and how they were asked. Then explain what the log holds and what it leaves out.\n\n'.repeat(
      14,
    );
});
await shoot('13-presenter-long-notes', presenter);
await talk.keyboard.press('o');
await talk.waitForTimeout(500);
await shoot('14-slide-overview', talk);
// The same talk without any notes.
await presenter.close();
const silent = path.join(scratch, 'silent.html');
writeFileSync(silent, host.presented[0].replace(/"notes":"(?:[^"\\\\]|\\\\.)*"/g, '"notes":""'));
await talk.goto(pathToFileURL(silent).href);
const [plain] = await Promise.all([context.waitForEvent('page'), talk.keyboard.press('s')]);
await plain.setViewportSize({ width: 1440, height: 900 });
await plain.waitForTimeout(600);
await shoot('13-presenter-no-notes', plain);
rmSync(scratch, { recursive: true, force: true });
await session.close();

for (const [theme, width] of [
  ['dark', 1440],
  ['high-contrast', 1440],
  ['light', 720],
]) {
  const look = await openSlides({ source: TALK, values: TALK_VALUES, theme, width, height: 860 });
  await look.settle({ deck: true });
  await look.page.evaluate(() => window.__slides.store.setSlide(3));
  await look.settle();
  await look.page.evaluate(() => window.__slides.store.select(['3/0.1.0']));
  await look.page.waitForTimeout(200);
  await shoot(width < 1000 ? '16-narrow' : `15-${theme}`, look.page);
  errors.push(...look.errors);
  await look.close();
}
if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
process.exit();
