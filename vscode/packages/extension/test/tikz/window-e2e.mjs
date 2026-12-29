// Drives the diagram editor in a real VS Code window with real keys and clicks: undo in the .tikz editor and beside
// a source, undo inside a text field, focus after undo, and a window reload. ACADUS_TIKZ_SHOTS names a folder for
// screenshots.
//
//   npm run test:integration:docker        runs it after the suites
/* global document -- the functions given to `evaluate` run in the page */
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { inWindow, mod, until } from '../support/window.mjs';

const picture = (word) => `\\begin{tikzpicture}\n\\node[draw] {${word}};\n\\end{tikzpicture}\n`;
const figure = 'fig.tikz';
const paper = 'paper.tex';

await inWindow(
  {
    title: 'the diagram editor in a window',
    shots: process.env.ACADUS_TIKZ_SHOTS,
    settings: { 'workbench.editorAssociations': { '*.tikz': 'acadus.tikzEditor' } },
    files: {
      [figure]: picture('Alpha'),
      [paper]: `\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\n${picture('One')}\n${picture('Two')}\\end{document}\n`,
    },
  },
  async ({ page, text, row, frame, command, open, shows, step }) => {
    /** The page of the one diagram editor that is open, once it has drawn its picture. */
    const editor = () => frame('.tz-canvas svg path');

    async function openField(frame) {
      const box = await frame.locator('.tz-canvas').boundingBox();
      await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
      const field = frame.locator('.tz-text-editor');
      await field.waitFor({ timeout: 10_000 });
      return field;
    }

    async function rename(frame, word) {
      await openField(frame);
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.type(word);
      await page.keyboard.press('Enter');
    }

    const focused = (frame) =>
      frame.evaluate(() => ({
        window: document.hasFocus(),
        element: document.activeElement?.className ?? '',
      }));

    async function history(file, frame, words) {
      const [first, second, third] = words;
      await rename(frame, second);
      await shows(file, `{${second}}`);
      await rename(frame, third);
      await shows(file, `{${third}}`);
      await page.keyboard.press(`${mod}+z`);
      await shows(file, `{${second}}`);
      await page.keyboard.press(`${mod}+z`);
      await shows(file, `{${first}}`);
      await page.keyboard.press(`${mod}+Shift+z`);
      await shows(file, `{${second}}`);
    }

    async function fieldUndo(file, frame) {
      const before = await text(file);
      const field = await openField(frame);
      const value = await field.inputValue();
      await page.keyboard.type('xyz');
      assert.equal(await field.inputValue(), `${value}xyz`);
      await page.keyboard.press(`${mod}+z`);
      await sleep(1000);
      const undone = await field.inputValue();
      assert.ok(
        undone !== `${value}xyz` && undone.startsWith(value),
        `typing was undone: ${undone}`,
      );
      assert.equal(await text(file), before, 'the document did not change');
      await page.keyboard.press('Escape');
    }

    await command('View: Close All Editors');
    await open('fig.tikz');
    await command('View: Reopen Editor With...');
    await row('Acadus Diagram Editor').click();
    await step('.tikz editor: one undo and one redo per key press', async () => {
      await history(figure, await editor(), ['Alpha', 'Beta', 'Gamma']);
    });
    await step('.tikz editor: the keys of the editor do not reach VS Code', async () => {
      const frame = await editor();
      await page.keyboard.press(`${mod}+g`);
      await sleep(1000);
      assert.ok(
        !(await page.locator('.quick-input-widget').isVisible()),
        'Go to Line did not open',
      );
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.press('Delete');
      await until('an empty picture', async () => !(await text(figure)).includes('\\node'));
      await page.keyboard.press(`${mod}+z`);
      await until('the node again', async () => (await text(figure)).includes('\\node'));
      await frame.locator('.tz-canvas svg path').first().waitFor({ state: 'attached' });
    });
    await step('.tikz editor: undo in a text field undoes the typing there', async () => {
      await fieldUndo(figure, await editor());
    });

    await command('View: Close All Editors');
    await open('paper.tex');
    await page.locator('.monaco-editor .view-lines').first().waitFor();
    // The caret in the second picture, so that the panel shows that one.
    await page.keyboard.press('Control+g');
    await page.keyboard.type('9');
    await page.keyboard.press('Enter');
    await command('Acadus: Edit TikZ Diagram');

    await step('beside the source: one undo per key press', async () => {
      await history(paper, await editor(), ['Two', 'Three', 'Four']);
      assert.ok((await text(paper)).includes('{One}'));
    });
    await step('beside the source: the page has the focus again after undo', async () => {
      const state = await focused(await editor());
      assert.ok(state.window, JSON.stringify(state));
      // A key reaches the page without a click: the tool changes.
      await page.keyboard.press('r');
      const frame = await editor();
      await until(
        'the rectangle tool',
        async () => (await frame.locator('[aria-pressed="true"][aria-label^="Box"]').count()) > 0,
        5000,
      );
      await page.keyboard.press('v');
    });
    await step('beside the source: undo in a text field undoes the typing there', async () => {
      await fieldUndo(paper, await editor());
    });

    await step('a window reload restores the panel on its picture', async () => {
      await command('Developer: Reload Window');
      await sleep(3000);
      await until(
        'the restored tab',
        async () => (await page.locator('.tab', { hasText: 'Diagram: paper.tex' }).count()) > 0,
      );
      await rename(await editor(), 'Restored');
      await shows(paper, '{Restored}');
      assert.ok((await text(paper)).includes('{One}'), 'the other picture is as before');
    });
  },
);
