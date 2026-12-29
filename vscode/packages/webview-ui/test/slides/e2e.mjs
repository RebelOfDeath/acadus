// Drives the built slide editor with real pointer and keyboard input in headless Chromium and checks the LaTeX it
// writes, with real TeX and the real services behind it. Opens no window.
//
//   node esbuild.slides.mjs
//   node test/slides/e2e.mjs [--theme Madrid] [--shots <dir>]
/* global window, document, DataTransfer, ClipboardEvent, File -- functions passed to the page run in the browser */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DECK, VALUES } from './harness/deck.mjs';
import { openSlides } from './harness/page.mjs';

const argv = process.argv.slice(2);
const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const shots = arg('--shots');
if (shots) mkdirSync(shots, { recursive: true });
const themes = arg('--theme') ? [arg('--theme')] : ['metropolis', 'Madrid'];

const close = (a, b, by = 0.06) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

async function run(theme) {
  const session = await openSlides({ source: DECK(theme), values: VALUES });
  const { page, host, settle, errors } = session;
  page.setDefaultTimeout(10_000);
  const box = (id) => page.evaluate((id) => window.__slides.store.scene().boxes.get(id), id);
  const boxes = () =>
    page.evaluate(() => Object.fromEntries(window.__slides.store.scene().boxes.entries()));
  const selection = () => page.evaluate(() => window.__slides.store.state.selection);
  const at = (x, y) => page.evaluate(([x, y]) => window.__slides.canvas.clientOf({ x, y }), [x, y]);
  const show = async (slide) => {
    await page.evaluate((i) => window.__slides.store.setSlide(i), slide);
    await settle();
  };
  const drag = async (from, to, modifier) => {
    const a = await at(...from);
    const b = await at(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    if (modifier) await page.keyboard.up(modifier);
    await settle();
  };
  const middle = (b) => [b.x + b.width / 2, b.y + b.height / 2];
  const undo = async () => {
    await page.keyboard.press('ControlOrMeta+z');
    await settle();
  };
  const check = async (name, body) => {
    const before = host.source;
    try {
      await body(before);
      assert.deepEqual(errors, [], 'errors in the console');
      console.log(`ok    ${theme}: ${name}`);
    } catch (error) {
      process.exitCode = 1;
      errors.length = 0;
      const state = await page.evaluate(() => {
        const { store, canvas } = window.__slides;
        const { slide, selection, message, views } = store.state;
        const current = store.views.isCurrent(slide);
        return { busy: [store.busy, canvas.busy], slide, current, selection, message, views };
      });
      console.log(`FAIL  ${theme}: ${name}\n${error.stack}\n${JSON.stringify(state)}`);
      await page.screenshot({ path: path.join(tmpdir(), 'acadus-slides-e2e-failure.png') });
    }
    if (shots)
      await page.screenshot({
        path: path.join(shots, `${theme}-${name.replace(/\W+/g, '-')}.png`),
      });
  };
  await settle({ deck: true });

  await check('drags free elements to where the pointer goes, as one undo step', async (before) => {
    await show(3);
    const b = await box('3/0');
    const [x, y] = middle(b);
    // Alt turns snapping off.
    await drag([b.x + 0.5, y], [b.x + 1.8, y + 0.9], 'Alt');
    const after = await box('3/0');
    close(after.x, b.x + 1.3, 0.1);
    close(after.y, b.y + 0.9, 0.1);
    assert.equal(host.labels.length, 1);
    await undo();
    assert.equal(host.source, before);
    assert.ok(x > 0);
  });

  await check('places what TeX arranged without moving the rest', async (before) => {
    await show(2);
    const old = await boxes();
    const b = old['2/0.0.0'];
    await drag(middle(b), [middle(b)[0] + 1, middle(b)[1] + 2.6], 'Alt');
    const now = Object.values(await boxes());
    for (const [id, by] of [
      ['2/0.1.0', 0.1],
      ['2/1', 0.03],
    ]) {
      const same = now.some(
        (other) =>
          Math.abs(other.x - old[id].x) < 0.1 &&
          Math.abs(other.y - old[id].y) < by &&
          Math.abs(other.height - old[id].height) < 0.1,
      );
      assert.ok(same, `${id} moved from ${JSON.stringify(old[id])} in ${JSON.stringify(now)}`);
    }
    assert.ok(!host.source.slice(host.source.indexOf('Diagram and table')).includes('{columns}'));
    await undo();
    assert.equal(host.source, before);
  });

  await check('selects with a marquee, aligns and nudges', async (before) => {
    await show(3);
    await drag([0.3, 2.2], [15.7, 8]);
    assert.deepEqual((await selection()).sort(), ['3/0', '3/1']);
    await page.click('button[aria-label="Align left edges"]');
    await settle();
    close((await box('3/0')).x, (await box('3/1')).x, 0.12);
    const b = await box('3/0');
    await page.evaluate(() => window.__slides.canvas.root.focus());
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(700);
    await settle();
    assert.ok((await box('3/0')).y > b.y + 0.1);
    assert.equal(host.labels.length - host.labels.lastIndexOf('Move elements'), 1);
    await undo();
    await undo();
    assert.equal(host.source, before);
  });

  await check('resizes a picture', async (before) => {
    await show(3);
    await page.evaluate(() => {
      const data = new DataTransfer();
      const png = Uint8Array.from(
        window.atob(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        ),
        (c) => c.charCodeAt(0),
      );
      data.items.add(new File([png], 'dot.png', { type: 'image/png' }));
      document
        .querySelector('.sl-canvas')
        .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    });
    await page.waitForFunction(() => window.__slides.store.slide.elements.length === 3);
    await settle();
    assert.match(host.source, /\\includegraphics\[width=\d+(\.\d+)?cm\]\{figures\/dot\.png\}/);
    const [id] = await selection();
    const b = await box(id);
    await drag([b.x + b.width, b.y + b.height], [b.x + b.width - 2, b.y + b.height - 2], 'Alt');
    const after = await box(id);
    close(after.x, b.x, 0.1);
    assert.ok(after.width < b.width - 1);
    await undo();
    await undo();
    assert.equal(host.source, before);
  });

  await check('edits text in place and escapes what is typed', async (before) => {
    await show(1);
    const b = await box('1/0');
    const p = await at(b.x + 2, b.y + 0.2);
    await page.mouse.dblclick(p.x, p.y);
    await page.waitForSelector('[contenteditable=true]');
    // Nothing typed, nothing written.
    await page.keyboard.press('Escape');
    await settle();
    assert.equal(host.source, before);
    await page.mouse.dblclick(p.x, p.y);
    await page.waitForSelector('[contenteditable=true]');
    // The next key comes before the browser tells that the caret moved.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
    await page.keyboard.type(' at 50%');
    await page.keyboard.press('Enter');
    await page.keyboard.type('New & last');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await settle();
    assert.match(host.source, /First point with \\textbf\{bold\} text at 50\\%\n/);
    assert.match(host.source, /\\begin\{itemize\}\s+\\item[^\n]*New \\& last/);
    assert.match(host.source, /\\acadusvalue\{acc\} on \$x\^2\$/);
  });

  await check('shows items one by one and follows the step slider', async () => {
    await page.evaluate(() => window.__slides.store.select(['1/0']));
    await page.click('role=tab[name=Animation]');
    await page.getByLabel('One by one').click();
    await settle();
    assert.match(host.source, /\\begin\{itemize\}\[<\+->\]/);
    const steps = await page.evaluate(() => window.__slides.store.slide.stepCount);
    assert.ok(steps >= 4);
    await page.locator('.sl-steps input[type=range]').fill('1');
    await settle();
    assert.equal(await page.evaluate(() => window.__slides.store.state.step), 1);
    await page.click('role=tab[name=Design]');
  });

  await check('inserts text, a table and a shape', async () => {
    await page.keyboard.press('Escape');
    await page.click('button[aria-label="New slide"] >> nth=0');
    await page.locator('dialog button', { hasText: 'Blank' }).first().click();
    await settle();
    const slide = await page.evaluate(() => window.__slides.store.state.slide);
    assert.equal(slide, 2);
    await page.click('button[aria-label=Text]');
    await page.waitForSelector('[contenteditable=true]');
    await page.keyboard.type('Hello {world}');
    await page.keyboard.press('Escape');
    await settle();
    assert.match(host.source, /Hello \\\{world\\\}/);
    await page.click('button[aria-label=Shapes]');
    await page.locator('role=menuitem').filter({ hasText: 'Arrow' }).first().click();
    await drag([9, 5], [13, 7]);
    assert.match(host.source, /\\begin\{textblock\*\}\{[\d.]+cm\}\(9cm,5cm\)/);
    const kinds = await page.evaluate(() =>
      window.__slides.store.slide.elements.map((e) => e.kind),
    );
    assert.deepEqual(kinds, ['text', 'tikz']);
  });

  await check(
    'keeps typing in the source while TeX runs, and shows an error with its line',
    async () => {
      await page.evaluate(() => window.__slides.store.select([]));
      await page.click('button:has-text("Source")');
      const area = page.locator('.sl-source textarea, .sl-drawer textarea').first();
      await area.focus();
      const good = await area.inputValue();
      await area.fill(good.replace('Hello', '\\notacommand Hello'));
      await page.waitForFunction(() => window.__slides.store.state.views.problems.length > 0);
      const [problem] = await page.evaluate(() => window.__slides.store.state.views.problems);
      const after = host.source;
      await area.fill(good);
      assert.match(problem.message, /\\notacommand/);
      // TeX reads a frame as a whole, so it can name the end of the slide.
      const lines = after.split('\n');
      const typed = lines.findIndex((l) => l.includes('notacommand'));
      const end = lines.findIndex((l, i) => i > typed && l.includes('\\end{frame}'));
      assert.ok(problem.line - 1 >= typed && problem.line - 1 <= end, `line ${problem.line}`);
      await page.waitForFunction(() => window.__slides.store.state.views.problems.length === 0);
      await settle({ deck: true });
      await page.click('button:has-text("Source")');
    },
  );

  await check('moves a section with its slides, by drag and by keyboard', async () => {
    const before = host.source;
    const names = () => page.locator('.sl-list__section').allTextContents();
    const slides = () =>
      page.evaluate(() => window.__slides.store.deck.slides.map((s) => s.title?.text ?? ''));
    const [namesBefore, slidesBefore] = [await names(), await slides()];
    const [first, last] = [
      await page.locator('.sl-list__section').first().boundingBox(),
      await page.locator('.sl-list__section').last().boundingBox(),
    ];
    await page.mouse.move(last.x + 30, last.y + 8);
    await page.mouse.down();
    await page.mouse.move(first.x + 30, first.y + 40, { steps: 6 });
    await page.mouse.move(first.x + 30, first.y + 4, { steps: 3 });
    await page.mouse.up();
    await settle();
    assert.deepEqual(await names(), [...namesBefore].reverse());
    assert.notDeepEqual(await slides(), slidesBefore);

    // The keys move the section of the current slide back.
    await page.evaluate(() => window.__slides.store.setSlide(1));
    await page.locator('.sl-list__scroll').focus();
    await page.keyboard.press('Alt+Shift+ArrowDown');
    await settle();
    assert.deepEqual(await slides(), slidesBefore);
    assert.equal(host.source, before);
  });

  await check('exports to PowerPoint and PDF', async () => {
    for (const [choice, magic] of [
      [/PowerPoint, editable/, 'PK'],
      [/PowerPoint, pictures/, 'PK'],
      [/^PDF/, '%PDF'],
    ]) {
      await page.click('button[aria-label^="Export"]');
      await page.locator('dialog label').filter({ hasText: choice }).first().click();
      host.saved.length = 0;
      await page.click('dialog .sl-primary');
      await page.waitForSelector(':text("is saved"), .sl-job--failed', {
        timeout: 60_000,
      });
      assert.equal(await page.locator('.sl-job--failed').count(), 0);
      const [file] = host.saved;
      assert.equal(file.data.subarray(0, magic.length).toString('latin1'), magic);
      if (shots)
        writeFileSync(
          path.join(shots, `${theme}-${magic}-${host.notices.length}-${file.name}`),
          file.data,
        );
      console.log(`      ${file.name}: ${Math.round(file.data.length / 1024)} KB`);
      if (magic === 'PK') await page.click('dialog .sl-primary');
    }
  });

  await check('presents from one file that needs no network', async () => {
    await page.click('button[aria-label="Present"]');
    await page.click('dialog .sl-primary');
    for (let i = 0; i < 300 && host.presented.length === 0; i++) await page.waitForTimeout(100);
    const dir = mkdtempSync(path.join(tmpdir(), 'acadus-present-'));
    const file = path.join(dir, 'talk.html');
    writeFileSync(file, host.presented[0]);
    const context = await session.browser.newContext({ viewport: { width: 1280, height: 720 } });
    try {
      const talk = await context.newPage();
      const requests = [];
      const failures = [];
      talk.on('request', (request) => requests.push(request.url()));
      talk.on('pageerror', (error) => failures.push(String(error)));
      await talk.goto(pathToFileURL(file).href);
      await talk.waitForTimeout(400);
      const first = await talk.screenshot();
      await talk.keyboard.press('PageDown');
      await talk.waitForTimeout(900);
      assert.ok(!first.equals(await talk.screenshot()), 'the next slide shows');

      // The presenter window counts the slides as the editor does, and uses the room it has.
      const [presenter] = await Promise.all([
        context.waitForEvent('page'),
        talk.keyboard.press('s'),
      ]);
      presenter.on('pageerror', (error) => failures.push(String(error)));
      await presenter.waitForTimeout(500);
      const share = await presenter.evaluate(
        () => document.getElementById('stage').getBoundingClientRect().width / window.innerWidth,
      );
      assert.ok(share > 0.45, 'the slide is large when the window opens');
      const position = () => presenter.locator('#position').textContent();
      const total = await page.evaluate(() => window.__slides.store.deck.slides.length);
      await presenter.keyboard.press('2');
      await presenter.keyboard.press('Enter');
      assert.match(await position(), new RegExp(`^Slide 2 of ${total}, step 1 of \\d$`));
      await presenter.keyboard.press('ArrowLeft');
      assert.match(await position(), theme === 'metropolis' ? /^Section: Results$/ : /^Slide 1 of/);
      for (const [width, height] of [
        [1440, 900],
        [1440, 810],
        [1024, 768],
        [1024, 600],
        [2100, 900],
        [600, 900],
      ]) {
        await presenter.setViewportSize({ width, height });
        await presenter.waitForTimeout(100);
        const boxes = await presenter.evaluate(() =>
          ['#stage', '#next', '#time', '.notes', '.foot'].map((selector) => {
            const { left, top, right, bottom } = document
              .querySelector(selector)
              .getBoundingClientRect();
            return { selector, left, top, right, bottom };
          }),
        );
        const size = `${width}x${height}`;
        for (const [i, a] of boxes.entries()) {
          assert.ok(a.left >= 0 && a.top >= 0, `${a.selector} starts in the window at ${size}`);
          assert.ok(
            a.right <= width && a.bottom <= height,
            `${a.selector} ends in the window at ${size}`,
          );
          for (const b of boxes.slice(i + 1))
            assert.ok(
              a.right <= b.left + 1 ||
                b.right <= a.left + 1 ||
                a.bottom <= b.top + 1 ||
                b.bottom <= a.top + 1,
              `${a.selector} and ${b.selector} do not overlap at ${size}`,
            );
        }
        const notes = boxes[3];
        assert.ok(notes.bottom - notes.top > 100, `the notes have room at ${size}`);
      }
      assert.deepEqual(failures, []);
      assert.deepEqual(
        requests.filter((url) => /^(https?|wss?):/.test(url)),
        [],
      );
    } finally {
      await context.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await session.close();
}

for (const theme of themes) await run(theme);
process.exit();
