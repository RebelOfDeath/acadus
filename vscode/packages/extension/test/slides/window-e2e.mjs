// Drives the slide editor in a real VS Code window with real keys and clicks: undo beside a source and in the
// editor of the file, keys that VS Code uses too, saving while typing, an export through the file dialog, and a
// window reload. ACADUS_SLIDES_SHOTS names a folder for screenshots.
//
//   npm run test:integration:docker        runs it after the suites
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { inWindow, mod, until } from '../support/window.mjs';

const deck = 'talk.tex';
const DECK = `\\documentclass[aspectratio=169]{beamer}
\\usetheme{Madrid}
\\title{Reading code with a second pair of eyes}
\\author{A. Researcher}
\\begin{document}
\\begin{frame}
  \\titlepage
\\end{frame}
\\begin{frame}{What we measured}
  \\begin{itemize}
    \\item Time to the first correct answer
    \\item Accuracy on 24 tasks: $p < 0.01$
  \\end{itemize}
\\end{frame}
\\begin{frame}{Results}
  \\begin{tabular}{lrr}
    Condition & Time & Accuracy \\\\
    Alone & 41 min & 71\\% \\\\
    Paired & 33 min & 84\\% \\\\
  \\end{tabular}
\\end{frame}
\\end{document}
`;

await inWindow(
  {
    title: 'the slide editor in a window',
    shots: process.env.ACADUS_SLIDES_SHOTS,
    settings: { 'files.simpleDialog.enable': true },
    files: { [deck]: DECK },
  },
  async ({ page, file, text, row, frame, command, open, shows, step }) => {
    /** The page once it has drawn its slides. */
    const editor = () => frame('.sl-list canvas, .sl-list img');
    const field = '[contenteditable=true]';

    /** Adds a text box to the slide shown and starts typing in it. */
    const textBox = async (slides) => {
      // Beside a source there is no room for all buttons: they are in a menu.
      const button = slides.locator('button[aria-label="Text"]');
      if (await button.isVisible()) await button.click();
      else {
        await slides.locator('button', { hasText: 'Insert' }).click();
        await slides.getByRole('menuitem', { name: 'Text', exact: true }).click();
      }
      await slides.locator(field).waitFor();
    };
    const write = async (slides, words) => {
      await textBox(slides);
      await page.keyboard.type(words);
      await page.keyboard.press('Escape');
    };
    const sideBar = () => page.locator('.part.sidebar').isVisible();
    const undo = async (slides, times) => {
      await slides.locator('.sl-canvas').focus();
      for (let i = 0; i < times; i++) {
        await page.keyboard.press(`${mod}+z`);
        await sleep(700);
      }
    };
    /** One undo and one redo for each key press. A text box takes two steps: the box, and what is typed in it. */
    const history = async (slides, words) => {
      const before = await text(deck);
      await write(slides, words);
      await shows(deck, words);
      const typed = await text(deck);
      await undo(slides, 1);
      await until('the box without the words', async () => !(await text(deck)).includes(words));
      assert.notEqual(await text(deck), before, 'one key press undid one step');
      await page.keyboard.press(`${mod}+Shift+z`);
      await until('the words again', async () => (await text(deck)) === typed);
      // The source has the focus while VS Code undoes there, and gives it back.
      await sleep(700);
      await undo(slides, 2);
      await until('the deck as before', async () => (await text(deck)) === before);
    };

    await command('View: Close All Editors');
    await open(deck);
    await page.locator('.monaco-editor .view-lines').first().waitFor();
    // The caret in the second slide, so that the panel shows that one.
    await page.keyboard.press('Control+g');
    await page.keyboard.type('10');
    await page.keyboard.press('Enter');
    await command('Acadus: Edit Slides');

    await step('beside the source: opens on the slide of the caret', async () => {
      const slides = await editor();
      await slides.getByText('Slide 2 of 3').waitFor();
      await sleep(3000);
    });
    await step('beside the source: one undo and one redo per key press', async () => {
      await history(await editor(), 'First box');
    });
    await step('the keys of the editor do not reach VS Code', async () => {
      const slides = await editor();
      const shown = await sideBar();
      await textBox(slides);
      await page.keyboard.press(`${mod}+b`);
      await page.keyboard.type('Strong');
      await page.keyboard.press('Escape');
      await shows(deck, '\\textbf{Strong}');
      assert.equal(await sideBar(), shown, 'Ctrl+B in a text box is bold');
      await undo(slides, 3);
      await until('the deck as before', async () => (await text(deck)) === DECK);
      await page.keyboard.press(`${mod}+b`);
      await until('the side bar to change', async () => (await sideBar()) !== shown);
      await page.keyboard.press(`${mod}+b`);
      await until('the side bar to change back', async () => (await sideBar()) === shown);
    });

    await command('View: Close All Editors');
    await open(deck);
    await command('View: Reopen Editor With...');
    await row('Acadus Slide Editor').click();
    await step('the editor of the file: one undo and one redo per key press', async () => {
      const slides = await editor();
      await slides.getByText('of 3').waitFor();
      await history(slides, 'Third box');
    });
    await step('the editor of the file: saves what is being typed', async () => {
      await command('File: Toggle Auto Save');
      const slides = await editor();
      await textBox(slides);
      await page.keyboard.type('Half a sentence');
      await sleep(500);
      assert.ok(!(await text(deck)).includes('Half a'), 'nothing is saved yet');
      await page.keyboard.press(`${mod}+s`);
      await shows(deck, 'Half a sentence');
      await until(
        'a saved tab',
        async () => (await page.locator('.tab.dirty', { hasText: deck }).count()) === 0,
      );
      await page.keyboard.press('Escape');
      await command('File: Toggle Auto Save');
    });
    await step('the PowerPoint command exports through the file dialog', async () => {
      await command('Acadus: Export Slides to PowerPoint');
      const slides = await editor();
      const dialog = slides.locator('dialog[open]');
      await dialog.waitFor();
      await dialog
        .getByRole('button', { name: /^Export/ })
        .last()
        .click();
      const name = page.locator('.quick-input-widget input').first();
      await name.waitFor({ timeout: 90_000 });
      await sleep(500);
      await name.fill(file('exported.pptx'));
      await page.keyboard.press('Enter');
      const { size } = await until('the file', () => stat(file('exported.pptx')));
      assert.ok(size > 5000, `${size} bytes`);
    });

    await command('View: Close All Editors');
    await open(deck);
    // Quick Open takes the editor the file had last.
    await editor();
    await command('View: Reopen Editor With...');
    await row('Text Editor').click();
    await page.locator('.monaco-editor .view-lines').first().waitFor();
    await page.keyboard.press('Control+g');
    await page.keyboard.type('19');
    await page.keyboard.press('Enter');
    await command('Acadus: Edit Slides');
    await step('a window reload restores the panel on its slide', async () => {
      await (await editor()).getByText('Slide 3 of 3').waitFor();
      await command('Developer: Reload Window');
      await sleep(3000);
      const slides = await editor();
      await slides.getByText('Slide 3 of 3').waitFor();
      await write(slides, 'Restored');
      await shows(deck, 'Restored');
    });
  },
);
