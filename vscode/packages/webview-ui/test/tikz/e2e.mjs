// Drives the built diagram editor with real pointer and keyboard input in headless Chromium and checks the TikZ it
// writes. Also measures frame times and takes screenshots. Opens no window.
//
//   node packages/webview-ui/esbuild.tikz.mjs   (run it in packages/webview-ui)
//   node packages/webview-ui/test/tikz/e2e.mjs [--shots <dir>] [--only <substring>]
/* global window, document, DataTransfer, ClipboardEvent, File, DragEvent, atob -- functions passed to the page run in the browser */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { openEditor } from './harness/page.mjs';

const argv = process.argv.slice(2);
const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const shots = arg('--shots');
const only = arg('--only');
if (shots) mkdirSync(shots, { recursive: true });

const PT = 28.4527559055;
const FIGURE = String.raw`% keep   this comment
\begin{tikzpicture}[>=Stealth, box/.style={draw, fill=blue!12, rounded corners=3pt, minimum width=2.2cm, minimum height=1cm}]
  \node[box] (enc) at (0,0) {Encoder $f_\theta$};
  \node[box] (dec) at (5,1) {Decoder};   % trailing note
  \draw[fill=orange!25] (0,-3) rectangle (2,-2);
  \draw (4,-2.5) circle (0.6);
\end{tikzpicture}
`;

let session;
let page;

const helpers = {
  async settle() {
    // Let a change that was just asked for reach the queue.
    await page.waitForTimeout(80);
    await page.waitForFunction(
      () => {
        const { store, canvas } = window.__tikz;
        return (
          !canvas.busy &&
          !store.busy &&
          store.version === window.fakeHost.version &&
          store.state.snapshot?.source === window.fakeHost.source
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(60);
  },
  async open(source, extra = {}) {
    await page.evaluate(([s, e]) => window.fakeHost.open(s, e), [source, extra]);
    await this.settle();
    await page.evaluate(() => {
      window.__tikz.canvas.entered = undefined;
      window.__tikz.store.setTool('select');
      window.__tikz.canvas.fit();
      window.__tikz.canvas.zoomTo(100);
      window.__tikz.canvas.root.focus();
    });
    await page.waitForTimeout(60);
  },
  source: () => page.evaluate(() => window.fakeHost.source),
  client: (x, y) =>
    page.evaluate(([px, py]) => window.__tikz.canvas.clientOf({ x: px, y: py }), [x * PT, y * PT]),
  /** A point of the element with this node name or id: its center, moved by fractions of its size. */
  async on(key, fx = 0, fy = 0) {
    return page.evaluate(
      ([key, fx, fy]) => {
        const index = window.__tikz.store.index;
        const item = index.items.get(key) ?? [...index.items.values()].find((i) => i.name === key);
        const b = item.bounds;
        return window.__tikz.canvas.clientOf({
          x: (b.minX + b.maxX) / 2 + fx * (b.maxX - b.minX),
          y: (b.minY + b.maxY) / 2 + fy * (b.maxY - b.minY),
        });
      },
      [key, fx, fy],
    );
  },
  async drag(from, to, { steps = 8, modifiers = [], hold } = {}) {
    await page.mouse.move(from.x, from.y);
    for (const key of modifiers) await page.keyboard.down(key);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps });
    if (hold) await hold();
    await page.mouse.up();
    for (const key of modifiers) await page.keyboard.up(key);
  },
  snap: (on) => page.evaluate((on) => window.__tikz.store.setSettings({ snap: on }), on),
  edits: () => page.evaluate(() => window.fakeHost.edits.map((e) => e.label)),
  state: () =>
    page.evaluate(() => ({
      selection: window.__tikz.store.state.selection,
      message: window.__tikz.store.state.message,
    })),
  async shot(name) {
    if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
  },
};
const h = helpers;

const coords = (source, name) => {
  const m = new RegExp(`\\(${name}\\) at \\((-?[\\d.]+),\\s*(-?[\\d.]+)\\)`).exec(source);
  assert.ok(m, `no coordinates for ${name} in\n${source}`);
  return [Number(m[1]), Number(m[2])];
};
const near = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, expected ${expected}`);
const changedOnly = (before, after, allowed) => {
  const a = before.split('\n');
  const b = after.split('\n');
  assert.equal(b.length, a.length, `line count changed:\n${after}`);
  a.forEach((line, i) => {
    if (line !== b[i])
      assert.ok(allowed.test(line), `unexpected change of line: ${line} -> ${b[i]}`);
  });
};

const tests = {
  async 'move changes only the coordinate'() {
    await h.open(FIGURE);
    await h.snap(false);
    const from = await h.on('enc', -0.3, 0);
    const a = await h.client(0, 0);
    const b = await h.client(1, -1);
    await h.drag(from, { x: from.x + b.x - a.x, y: from.y + b.y - a.y });
    await h.settle();
    const source = await h.source();
    const [x, y] = coords(source, 'enc');
    near(x, 1, 0.05, 'x');
    near(y, -1, 0.05, 'y');
    changedOnly(FIGURE, source, /\(enc\)/);
    assert.deepEqual(await h.edits(), ['Move']);
  },

  async 'an open text box stays on its node when statements are added above it'() {
    const source = String.raw`\begin{tikzpicture}
  \node[draw] (a) at (0,0) {Layer};
  \node[draw] (b) at (4,0) {Layer};
\end{tikzpicture}
`;
    await h.open(source);
    const at = await h.on('b');
    await page.mouse.dblclick(at.x, at.y);
    await page.locator('.tz-text-editor').fill('Head');
    const typed = source.replace(
      '  \\node[draw] (a)',
      '  \\node at (2,2) {Layer};\n  \\node[draw] (a)',
    );
    await page.evaluate((s) => window.fakeHost.type(s), typed);
    await h.settle();
    await page.locator('.tz-text-editor').press('Enter');
    await h.settle();
    assert.equal(await h.source(), typed.replace('(b) at (4,0) {Layer}', '(b) at (4,0) {Head}'));
  },

  async 'text typed in the inspector stays with its node when statements are added above it'() {
    const source = String.raw`\begin{tikzpicture}
  \node[draw] (a) at (0,0) {Layer};
  \node[draw] (b) at (4,0) {Layer};
\end{tikzpicture}
`;
    await h.open(source);
    const at = await h.on('b');
    await page.mouse.click(at.x, at.y);
    const box = page.getByLabel('Text in TeX');
    await box.fill('Head');
    const typed = source.replace(
      '  \\node[draw] (a)',
      '  \\node at (2,2) {Layer};\n  \\node[draw] (a)',
    );
    await page.evaluate((s) => window.fakeHost.type(s), typed);
    await h.settle();
    await page.evaluate(() => document.activeElement.blur());
    await h.settle();
    assert.equal(await h.source(), typed.replace('(b) at (4,0) {Layer}', '(b) at (4,0) {Head}'));
  },

  async 'a label on a line is dragged along it'() {
    await h.open(String.raw`\begin{tikzpicture}
  \draw[->] (0,0) -- node[above] {label} (6,0);
\end{tikzpicture}
`);
    await h.snap(false);
    const from = await h.on('node:0:3');
    const a = await h.client(0, 0);
    const b = await h.client(1.5, 0);
    await h.drag(from, { x: from.x + b.x - a.x, y: from.y }, { steps: 20 });
    await h.settle();
    assert.match(await h.source(), /node\[above, near end\] \{label\}/);
  },

  async 'a move that cannot be written says why and offers the source'() {
    const source = String.raw`\begin{tikzpicture}
  \node (a) at (0,0) {A};
  \draw (a) -- (3,1);
\end{tikzpicture}
`;
    await h.open(source);
    const at = await h.on('path:1');
    await h.drag(at, { x: at.x + 60, y: at.y + 40 });
    await h.settle();
    assert.equal(await h.source(), source);
    await page.getByRole('button', { name: 'Show in source' }).waitFor({ timeout: 3000 });
  },

  async 'multi-move moves both'() {
    await h.open(FIGURE);
    await h.snap(false);
    const enc = await h.on('enc', -0.3, 0);
    const dec = await h.on('dec', -0.3, 0);
    await page.mouse.click(enc.x, enc.y);
    await page.keyboard.down('Shift');
    await page.mouse.click(dec.x, dec.y);
    await page.keyboard.up('Shift');
    assert.equal((await h.state()).selection.length, 2);
    const a = await h.client(0, 0);
    const b = await h.client(0, -1);
    const start = await h.on('enc', -0.3, 0);
    await h.drag(start, { x: start.x, y: start.y + b.y - a.y });
    await h.settle();
    const source = await h.source();
    near(coords(source, 'enc')[1], -1, 0.05, 'enc y');
    near(coords(source, 'dec')[1], 0, 0.05, 'dec y');
    assert.equal((await h.edits()).length, 1);
  },

  async 'snapping aligns centers'() {
    await h.open(FIGURE);
    await h.snap(true);
    const start = await h.on('dec', -0.3, 0);
    const a = await h.client(0, 1);
    const b = await h.client(0, 0);
    // Stop 4 px short of the height of the encoder.
    await h.drag(
      start,
      { x: start.x + 3, y: start.y + (b.y - a.y) - 4 },
      { hold: () => h.shot('snap-guides') },
    );
    await h.settle();
    near(coords(await h.source(), 'dec')[1], 0, 0.001, 'dec y is exactly aligned');
  },

  async 'resize a box node from its corner'() {
    await h.open(FIGURE);
    await h.snap(false);
    const box = await h.on('enc', -0.3, 0);
    await page.mouse.click(box.x, box.y);
    const corner = await h.on('enc', 0.5, -0.5);
    await h.drag(corner, { x: corner.x + 60, y: corner.y + 40 });
    await h.settle();
    const source = await h.source();
    assert.match(
      source,
      /\\node\[box, minimum width=[\d.]+(cm|pt|mm), minimum height=[\d.]+(cm|pt|mm)\] \(enc\)/,
    );
    assert.deepEqual(await h.edits(), ['Resize']);
  },

  async 'resize a rectangle path'() {
    await h.open(FIGURE);
    await h.snap(false);
    const edge = await h.client(0.2, -2.5);
    await page.mouse.click(edge.x, edge.y);
    const corner = await h.client(2, -2);
    const target = await h.client(3, -1.5);
    await h.drag(corner, target);
    await h.settle();
    const source = await h.source();
    const m = /rectangle \((-?[\d.]+),(-?[\d.]+)\)/.exec(source);
    near(Number(m[1]), 3, 0.06, 'corner x');
    near(Number(m[2]), -1.5, 0.06, 'corner y');
  },

  async 'rotate a node'() {
    await h.open(FIGURE);
    const box = await h.on('enc', -0.3, 0);
    await page.mouse.click(box.x, box.y);
    const center = await h.on('enc');
    const top = await h.on('enc', 0, 0.5);
    await h.drag(
      { x: top.x, y: top.y - 22 },
      { x: center.x - (center.y - top.y + 22), y: center.y },
      { modifiers: ['Shift'] },
    );
    await h.settle();
    assert.match(await h.source(), /\\node\[box, rotate=90\] \(enc\)/);
  },

  async 'connect tool attaches an arrow to node names'() {
    await h.open(FIGURE);
    await page.keyboard.press('c');
    const from = await h.on('enc', -0.3, 0);
    const to = await h.on('dec', -0.3, 0);
    await h.drag(from, to, { hold: () => h.shot('connect') });
    await h.settle();
    assert.match(await h.source(), /\\draw\[->\] \(enc\) -- \(dec\);/);
  },

  async 'arrow to an anchor writes the anchor'() {
    await h.open(FIGURE);
    await page.keyboard.press('a');
    await h.drag(await h.on('enc', 0.5, 0), await h.on('dec', 0, -0.5));
    await h.settle();
    assert.match(await h.source(), /\\draw\[->\] \(enc\.east\) -- \(dec\.south\);/);
  },

  async 'connecting reaches a node under the arrows that already end on it'() {
    await h.open(
      FIGURE.replace(
        '\\end{tikzpicture}',
        '  \\draw (-3,0) -- (dec);\n  \\draw (8,1) -- (dec);\n\\end{tikzpicture}',
      ),
    );
    await page.keyboard.press('c');
    // Both ends are dropped on top of a line that runs into the node.
    await h.drag(await h.on('enc'), await h.client(5.4, 1));
    await h.settle();
    assert.match(await h.source(), /\\draw\[->\] \(enc\) -- \(dec\);/);
  },

  async 'an unnamed node is named when an arrow attaches to it'() {
    await h.open(
      '\\begin{tikzpicture}\n  \\node[draw] at (0,0) {A};\n  \\node[draw] at (3,0) {B};\n\\end{tikzpicture}\n',
    );
    await page.keyboard.press('c');
    await h.drag(await h.on('path:0'), await h.on('path:1'));
    await h.settle();
    const source = await h.source();
    assert.match(source, /\\node\[draw\] \(node1\) at \(0,0\) \{A\};/);
    assert.match(source, /\\node\[draw\] \(node2\) at \(3,0\) \{B\};/);
    assert.match(source, /\\draw\[->\] \(node1\) -- \(node2\);/);
    assert.equal((await h.edits()).length, 1);
  },

  async 'a path endpoint dropped on a node attaches to it'() {
    await h.open(
      FIGURE.replace(
        '\\end{tikzpicture}',
        '  \\draw[->] (0,-1.2) -- (2,-1.2);\n\\end{tikzpicture}',
      ),
    );
    const mid = await h.client(1, -1.2);
    await page.mouse.click(mid.x, mid.y);
    await h.drag(await h.client(2, -1.2), await h.on('dec', -0.2, 0));
    await h.settle();
    assert.match(await h.source(), /\\draw\[->\] \(0,-1\.2\) -- \(dec\);/);
  },

  async 'draw a box, an ellipse, a line and an arrow'() {
    await h.open(FIGURE);
    await h.snap(false);
    const draw = async (key, a, b) => {
      await page.keyboard.press(key);
      await h.drag(await h.client(...a), await h.client(...b));
      await h.settle();
      return h.source();
    };
    let s = await draw('r', [7, -1], [9, -2]);
    assert.match(
      s,
      /\\node\[draw, shape=rectangle, minimum width=2cm, minimum height=1cm\] \(box1\) at \(8,-1\.5\) \{\};/,
    );
    s = await draw('o', [7, -3], [9, -4]);
    assert.match(
      s,
      /shape=ellipse, minimum width=2cm, minimum height=1cm\] \(ellipse1\) at \(8,-3\.5\)/,
    );
    s = await draw('l', [0, -4], [2, -5]);
    assert.match(s, /\\draw \(0,-4\) -- \(2,-5\);/);
    s = await draw('a', [3, -4], [5, -5]);
    assert.match(s, /\\draw\[->\] \(3,-4\) -- \(5,-5\);/);
    assert.equal((await h.edits()).length, 4);
    // A shape tool without a drag places a shape of default size.
    await page.keyboard.press('r');
    const at = await h.client(2, 3);
    await page.mouse.click(at.x, at.y);
    await h.settle();
    assert.match(await h.source(), /\(box2\) at \(2,3\)/);
  },

  async 'place text and type it'() {
    await h.open(FIGURE);
    await h.snap(false);
    await page.keyboard.press('t');
    const at = await h.client(2.5, 2.5);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.tz-text-editor');
    await page.keyboard.type('Loss $\\mathcal{L}$');
    await h.shot('text-editor');
    await page.keyboard.press('Enter');
    await h.settle();
    assert.match(
      await h.source(),
      /\\node \(text1\) at \(2\.5,2\.5\) \{Loss \$\\mathcal\{L\}\$\};/,
    );
  },

  async 'draw a path and a freehand stroke'() {
    await h.open(FIGURE);
    await h.snap(false);
    await page.keyboard.press('p');
    for (const p of [
      [0, -4],
      [1, -5],
      [2, -4],
    ]) {
      const c = await h.client(...p);
      await page.mouse.click(c.x, c.y);
    }
    await page.keyboard.press('Enter');
    await h.settle();
    assert.match(await h.source(), /\\draw \(0,-4\) -- \(1,-5\) -- \(2,-4\);/);
    await page.keyboard.press('p');
    let c = await h.client(3, -4);
    await page.mouse.click(c.x, c.y);
    await h.drag(await h.client(5, -4), await h.client(5.5, -5));
    await page.keyboard.press('Enter');
    await h.settle();
    assert.match(await h.source(), /\\draw \(3,-4\) \.\. controls /);
    await page.keyboard.press('b');
    c = await h.client(6, -4);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    for (let i = 1; i <= 30; i++) {
      const p = await h.client(6 + i / 15, -4 + Math.sin(i / 5) / 2);
      await page.mouse.move(p.x, p.y);
    }
    await page.mouse.up();
    await h.settle();
    assert.equal((await h.source()).match(/\.\. controls/g).length > 2, true);
    assert.equal((await h.edits()).length, 3);
  },

  async 'double-click edits the raw TeX of a node'() {
    await h.open(FIGURE);
    const at = await h.on('enc', 0, 0);
    await page.mouse.dblclick(at.x, at.y);
    assert.equal(await page.inputValue('.tz-text-editor'), 'Encoder $f_\\theta$');
    // Shortcut letters go to the field.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('rotate v2');
    await page.keyboard.press('Enter');
    await h.settle();
    assert.equal(await h.source(), FIGURE.replace('Encoder $f_\\theta$', 'rotate v2'));
    await page.mouse.dblclick(at.x, at.y);
    await page.keyboard.type('zzz');
    await page.keyboard.press('Escape');
    await h.settle();
    assert.equal((await h.edits()).length, 1);
  },

  async 'delete and undo'() {
    await h.open(FIGURE);
    const at = await h.on('enc', -0.3, 0);
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press('Delete');
    await h.settle();
    assert.doesNotMatch(await h.source(), /\(enc\)/);
    await page.keyboard.press('ControlOrMeta+z');
    await h.settle();
    assert.equal(await h.source(), FIGURE);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await h.settle();
    assert.doesNotMatch(await h.source(), /\(enc\)/);
  },

  async 'arrow keys nudge in one undo step'() {
    await h.open(FIGURE);
    const at = await h.on('enc', -0.3, 0);
    await page.mouse.click(at.x, at.y);
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowUp');
    await page.waitForTimeout(600);
    await h.settle();
    const [x, y] = coords(await h.source(), 'enc');
    near(x, 0.3, 0.02, 'x');
    near(y, 1, 0.02, 'y');
    assert.equal((await h.edits()).length, 1);
  },

  async 'marquee, group, ungroup, duplicate, copy and paste'() {
    await h.open(FIGURE);
    await h.drag(await h.client(-1.5, 2), await h.client(6.5, -0.5), {
      hold: () => h.shot('marquee'),
    });
    assert.equal((await h.state()).selection.length, 2);
    await page.keyboard.press('ControlOrMeta+g');
    await h.settle();
    assert.match(await h.source(), /\\begin\{scope\}\n\s+\\node\[box\] \(enc\)/);
    assert.equal((await h.state()).selection.length, 1);
    // A click selects the group, a double-click goes into it.
    await page.keyboard.press('Escape');
    const at = await h.on('enc', -0.3, 0);
    await page.mouse.click(at.x, at.y);
    assert.match((await h.state()).selection[0], /^scope:/);
    await page.mouse.dblclick(at.x, at.y);
    assert.match((await h.state()).selection[0], /^path:/);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+Shift+g');
    await h.settle();
    assert.doesNotMatch(await h.source(), /scope/);
    await h.open(FIGURE);
    const box = await h.on('enc', -0.3, 0);
    await page.mouse.click(box.x, box.y);
    await page.keyboard.press('ControlOrMeta+d');
    await h.settle();
    assert.match(await h.source(), /\(enc2\)/);
    const copied = await page.evaluate(() => {
      const data = new DataTransfer();
      document.dispatchEvent(
        new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }),
      );
      return data.getData('text/plain');
    });
    assert.match(copied, /\(enc2\)/);
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      document.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, copied);
    await page.waitForTimeout(300);
    await h.settle();
    assert.match(await h.source(), /\(enc3\)/);
  },

  async 'align from the header'() {
    await h.open(FIGURE);
    await h.drag(await h.client(-1.5, 2), await h.client(6.5, -0.5));
    await page.click('button[aria-label="Align top"]');
    await h.settle();
    const source = await h.source();
    assert.equal(coords(source, 'enc')[1], coords(source, 'dec')[1]);
    await h.shot('two-selected');
  },

  async 'drop a PNG'() {
    await h.open(FIGURE);
    const at = await h.client(8, 0);
    await page.evaluate(
      async ([x, y]) => {
        const canvas = document.createElement('canvas');
        canvas.width = 90;
        canvas.height = 60;
        const g = canvas.getContext('2d');
        g.fillStyle = '#3a7bd5';
        g.fillRect(0, 0, 90, 60);
        g.fillStyle = '#ffd166';
        g.beginPath();
        g.arc(45, 30, 20, 0, 7);
        g.fill();
        const blob = await new Promise((r) => canvas.toBlob(r));
        const data = new DataTransfer();
        data.items.add(new File([blob], 'sample.png', { type: 'image/png' }));
        const target = document.querySelector('.tz-canvas');
        for (const type of ['dragover', 'drop']) {
          target.dispatchEvent(
            new DragEvent(type, {
              dataTransfer: data,
              clientX: x,
              clientY: y,
              bubbles: true,
              cancelable: true,
            }),
          );
        }
      },
      [at.x, at.y],
    );
    await page.waitForFunction(() => window.fakeHost.source.includes('includegraphics'));
    await h.settle();
    assert.match(
      await h.source(),
      /\\node\[inner sep=0pt\] \(image1\) at \([\d.,]+\) \{\\includegraphics\{figures\/sample\.png\}\};/,
    );
    near(coords(await h.source(), 'image1')[0], 8, 0.1, 'image x');
    await page.waitForSelector('.tz-content image');
    await h.shot('image');
    // Resizing an image changes its size in the source.
    const corner = await h.on('image1', 0.5, -0.5);
    await h.drag(corner, { x: corner.x + 80, y: corner.y + 50 });
    await h.settle();
    assert.match(await h.source(), /\\includegraphics\[(width|scale)=/);
  },

  async 'typing in the source during a drag cancels it when the element changed'() {
    await h.open(FIGURE);
    const start = await h.on('enc', -0.3, 0);
    const typed = FIGURE.replace('at (0,0)', 'at (0,0.5)');
    await h.drag(
      start,
      { x: start.x + 80, y: start.y },
      {
        hold: async () => {
          await page.evaluate((s) => window.fakeHost.type(s), typed);
          await page.waitForTimeout(300);
          await page.mouse.move(start.x + 120, start.y, { steps: 3 });
        },
      },
    );
    await h.settle();
    assert.equal(await h.source(), typed);
    assert.match((await h.state()).message ?? '', /cancelled/);
  },

  async 'typing elsewhere during a drag keeps both edits'() {
    await h.open(FIGURE);
    await h.snap(false);
    const start = await h.on('enc', -0.3, 0);
    const typed = FIGURE.replace('{Decoder}', '{Decoder $g_\\phi$}').replace(
      '\\begin{tikzpicture}',
      '% typed\n\\begin{tikzpicture}',
    );
    const a = await h.client(0, 0);
    const b = await h.client(0, 2);
    await h.drag(
      start,
      { x: start.x, y: start.y + (b.y - a.y) / 2 },
      {
        hold: async () => {
          await page.evaluate((s) => window.fakeHost.type(s), typed);
          await page.waitForTimeout(300);
          await page.mouse.move(start.x, start.y + (b.y - a.y), { steps: 4 });
        },
      },
    );
    await h.settle();
    const source = await h.source();
    assert.ok(source.includes('% typed') && source.includes('$g_\\phi$'), source);
    near(coords(source, 'enc')[1], 2, 0.05, 'enc y');
  },

  async 'a stale edit is computed again on the new document'() {
    await h.open(FIGURE);
    const at = await h.on('enc', -0.3, 0);
    await page.mouse.click(at.x, at.y);
    await page.evaluate(() => (window.fakeHost.applyDelayMs = 150));
    await page.keyboard.press('Delete');
    await page.waitForTimeout(30);
    await page.evaluate((s) => window.fakeHost.type(s), FIGURE.replace('{Decoder}', '{Head}'));
    await page.waitForFunction(() => !window.fakeHost.source.includes('(enc)'), undefined, {
      timeout: 5000,
    });
    await page.evaluate(() => (window.fakeHost.applyDelayMs = 0));
    await h.settle();
    assert.match(await h.source(), /\{Head\}/);
  },

  async 'zoom, pan and keyboard focus'() {
    await h.open(FIGURE);
    const camera = () => page.evaluate(() => ({ ...window.__tikz.canvas.camera }));
    const before = await camera();
    const at = await h.client(0, 0);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -40);
    await page.keyboard.up('Control');
    const zoomed = await camera();
    assert.ok(zoomed.scale > before.scale);
    const same = await h.client(0, 0);
    near(same.x, at.x, 0.5, 'zoom keeps the point under the pointer');
    await page.mouse.wheel(30, 20);
    await page.waitForTimeout(100);
    const scrolled = await camera();
    assert.ok(scrolled.tx < zoomed.tx && scrolled.ty < zoomed.ty, 'two finger scroll pans');
    await page.keyboard.down(' ');
    await h.drag(at, { x: at.x + 50, y: at.y });
    await page.keyboard.up(' ');
    near((await camera()).tx, scrolled.tx + 50, 0.5, 'space drag pans');
    assert.equal(await h.source(), FIGURE);
  },

  async 'preview, problems, libraries and the context menu'() {
    const figure = FIGURE.replace(
      '\\end{tikzpicture}',
      '  \\draw[->] (enc) -- (dec);\n\\end{tikzpicture}',
    );
    await h.open(figure);
    const at = await h.on('enc', -0.3, 0);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await page.waitForSelector('.tz-menu');
    await h.shot('context-menu');
    await page.keyboard.press('Escape');
    await page.click('button:has-text("Add to preamble")');
    await page.waitForSelector('.tz-notice', { state: 'detached' });
    await page.click('.tz-segments button:has-text("Both")');
    await page.waitForSelector('.tz-preview__image');
    await h.shot('split');
    await page.evaluate(() => (window.fakeHost.previewResult = 'failed'));
    await page.click('.tz-preview button:has-text("Update")');
    await page.waitForSelector('.tz-problems');
    await h.shot('problems');
    await page.click('.tz-problems button:has-text("Line 3")');
    await page.waitForFunction(() => window.fakeHost.notices.some((n) => n.name === 'openSource'));
    await page.evaluate(() => (window.fakeHost.previewResult = 'no-tex'));
    await page.click('.tz-preview button:has-text("Update")');
    await page.waitForSelector('text=TeX is not installed');
    await page.click('.tz-segments button:has-text("Canvas")');
    await page.evaluate(() => (window.fakeHost.previewResult = 'ok'));
  },

  async 'a block is dragged from the palette to a place on the canvas'() {
    await h.open(FIGURE);
    await page.click('#tz-tab-blocks');
    const to = await h.client(2, 3);
    const box = await page.locator('.tz-canvas').boundingBox();
    await page
      .locator('.tikz-block[title="Insert process box"]')
      .dragTo(page.locator('.tz-canvas'), {
        targetPosition: { x: to.x - box.x, y: to.y - box.y },
      });
    await h.settle();
    const source = await h.source();
    assert.match(source, /module\/\.style=/);
    const [x, y] = coords(source, 'step');
    near(x, 2, 0.15, 'x');
    near(y, 3, 0.15, 'y');
    assert.equal((await h.edits()).filter((label) => /Insert/.test(label)).length, 1);
  },

  async 'a block is inserted by a click and does not take over a style of the picture'() {
    await h.open(FIGURE.replace('box/.style', 'module/.style={fill=red}, box/.style'));
    await page.click('#tz-tab-blocks');
    await page.click('.tikz-block[title="Insert process box"]');
    await h.settle();
    const source = await h.source();
    assert.match(source, /module\/\.style=\{fill=red\}/);
    assert.match(source, /module2\/\.style=\{draw=\{rgb,255:/);
    assert.match(source, /\\node\[module2\] \(step\)/);
  },

  async 'a palette recolors the block styles only, and one undo restores them'() {
    await h.open('\\begin{tikzpicture}[mlp/.style={fill=red}]\n\\end{tikzpicture}\n');
    await page.click('#tz-tab-blocks');
    await page.click('.tikz-block[title="Insert encoder"]');
    await h.settle();
    await page.click('.tikz-block[title="Insert decoder"]');
    await h.settle();
    const before = await h.source();
    await page.click('#tz-tab-design');
    await page.evaluate(() => window.__tikz.store.select([]));
    await page.getByLabel('Palette').selectOption('two-groups');
    await h.settle();
    const after = await h.source();
    assert.match(after, /mlp\/\.style=\{fill=red\}/);
    // The fill of an encoder in that palette.
    assert.match(after, /encoder\/\.style=\{[^\n]*red,207;green,226;blue,243/);
    const colors = /\{rgb,255:[^}]*\}/g;
    assert.equal(after.replace(colors, 'C'), before.replace(colors, 'C'));
    await page.evaluate(() => window.__tikz.canvas.root.focus());
    await page.keyboard.press('ControlOrMeta+z');
    await h.settle();
    assert.equal(await h.source(), before);
  },

  async 'a starter inserted into an empty picture is wholly in view'() {
    for (const zoom of [100, 300]) {
      await h.open('\\begin{tikzpicture}\n\\end{tikzpicture}\n');
      await page.evaluate((percent) => window.__tikz.canvas.zoomTo(percent), zoom);
      await page.click('#tz-tab-blocks');
      await page.click('.tikz-block[title="Insert input, approach and output, two columns"]');
      await h.settle();
      const box = await page.locator('.tz-canvas').boundingBox();
      const [low, high] = await page.evaluate(() => {
        const b = window.__tikz.store.index.bounds;
        return [
          window.__tikz.canvas.clientOf({ x: b.minX, y: b.maxY }),
          window.__tikz.canvas.clientOf({ x: b.maxX, y: b.minY }),
        ];
      });
      assert.ok(low.x >= box.x && low.y >= box.y, `top left at ${zoom}%`);
      assert.ok(
        high.x <= box.x + box.width && high.y <= box.y + box.height,
        `bottom right at ${zoom}%`,
      );
    }
  },

  async 'layers reorder by dragging and group from the keyboard'() {
    await h.open(FIGURE);
    await page.click('#tz-tab-layers');
    const row = (text) => page.locator('[role=treeitem]', { hasText: text });
    await row('Encoder').dragTo(row('Decoder'), { targetPosition: { x: 40, y: 20 } });
    await h.settle();
    let source = await h.source();
    assert.ok(source.indexOf('(dec)') < source.indexOf('(enc)'), source);
    await row('Encoder').click();
    await row('Decoder').click({ modifiers: ['Shift'] });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+g' : 'Control+g');
    await h.settle();
    source = await h.source();
    assert.match(source, /\\begin\{scope\}[\s\S]*\(dec\)[\s\S]*\(enc\)[\s\S]*\\end\{scope\}/);
  },

  async 'a group has its own options and is entered by a double-click'() {
    await h.open(
      '\\begin{tikzpicture}\n\\begin{scope}\n  \\node[draw] (a) at (0,0) {A};\n  \\node[draw] (b) at (3,0) {B};\n\\end{scope}\n\\node[draw] (c) at (0,-2) {C};\n\\end{tikzpicture}\n',
    );
    const a = await h.on('a');
    await page.mouse.click(a.x, a.y);
    await page.waitForSelector('text=Double-click the group to edit what is inside it.');
    const options = page.locator('details', { hasText: 'Group options' });
    await options.getByRole('button', { name: 'Fill: none' }).click();
    await options.getByRole('button', { name: 'red', exact: true }).click();
    await h.settle();
    assert.match(await h.source(), /\\begin\{scope\}\[fill=red\]/);
    const c = await h.on('c');
    await page.keyboard.down('Shift');
    await page.mouse.click(c.x, c.y);
    await page.keyboard.up('Shift');
    await page.waitForSelector('text=The selection holds a group');
    await page.mouse.click(5 + a.x - 200, a.y - 150);
    const again = await h.on('a');
    await page.mouse.dblclick(again.x, again.y);
    await page.waitForSelector('textarea[aria-label="Text in TeX"]');
    assert.equal((await h.state()).selection.length, 1);
    assert.ok(!(await h.state()).selection[0].startsWith('scope:'));
  },

  async 'a color chosen in the inspector is written to the node'() {
    await h.open(FIGURE);
    const at = await h.on('enc', -0.3, 0);
    await page.mouse.click(at.x, at.y);
    await page.getByRole('button', { name: 'Fill color: blue!12' }).click();
    await page.getByLabel('Fill color in TikZ notation').fill('orange!30');
    await page.keyboard.press('Enter');
    await h.settle();
    assert.match(await h.source(), /\\node\[box, fill=orange!30\] \(enc\)/);
  },

  async 'scrubbing a number is one undo step'() {
    await h.open(FIGURE);
    const at = await h.on('enc', -0.3, 0);
    await page.mouse.click(at.x, at.y);
    const label = page.locator('.tikz-row__label--scrub', { hasText: /^X$/ }).first();
    const box = await label.boundingBox();
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await h.drag(from, { x: from.x + 40, y: from.y }, { steps: 20 });
    await h.settle();
    assert.equal((await h.edits()).length, 1);
    assert.ok(coords(await h.source(), 'enc')[0] > 0.2);
    await page.click('.tz-rail button[aria-label^="Undo"]');
    await h.settle();
    assert.equal(await h.source(), FIGURE);
  },

  async 'the width of an image is set in the inspector'() {
    await h.open(FIGURE);
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwQZYAwAR8oH+Rq28akAAAAASUVORK5CYII=';
    await page.evaluate((data) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'sample.png', {
          type: 'image/png',
        }),
      );
      const canvas = document.querySelector('.tz-canvas');
      const box = canvas.getBoundingClientRect();
      const event = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
        clientX: box.x + 100,
        clientY: box.y + 100,
      });
      canvas.dispatchEvent(event);
    }, png);
    await page.waitForFunction(() => window.fakeHost.source.includes('includegraphics'));
    await h.settle();
    const field = page.getByLabel('Image width');
    await field.fill('3');
    await field.press('Enter');
    await h.settle();
    assert.match(await h.source(), /\\includegraphics\[[^\]]*width=3cm/);
  },

  async 'states: empty, no picture, unreadable, read only'() {
    await h.open('\\begin{tikzpicture}\n\\end{tikzpicture}\n');
    await page.waitForSelector('text=The picture is empty');
    await h.open('\\section{Text only}\n');
    await page.waitForSelector('text=No picture in this file');
    await h.shot('no-picture');
    await h.open(FIGURE, { editable: false });
    await page.waitForSelector('text=This document cannot be edited');
    const at = await h.on('enc', -0.3, 0);
    await h.drag(at, { x: at.x + 60, y: at.y });
    await h.settle();
    assert.equal(await h.source(), FIGURE);
  },

  async 'the side panel is open from the start, also in a narrow column'() {
    await session.browser.close();
    session = await openEditor({ theme: 'light', width: 620, height: 800 });
    page = session.page;
    await h.open(FIGURE);
    const panel = page.getByRole('complementary', { name: 'Side panel' });
    assert.equal(await panel.isVisible(), true);
    const [side, stage] = [
      await panel.boundingBox(),
      await page.locator('.tz-stage').boundingBox(),
    ];
    assert.ok(stage.x + stage.width <= side.x + 1, 'the panel covers the canvas');
    const toggle = await page.getByRole('button', { name: 'Side panel' }).boundingBox();
    assert.ok(toggle.x + toggle.width <= 620, 'the panel button is cut off');
    await page.getByRole('tab', { name: 'Blocks' }).click();
    await page.getByRole('searchbox', { name: 'Search blocks' }).waitFor();
    await h.shot('narrow');
    // Closing it holds while the editor stays open.
    await page.getByRole('button', { name: 'Side panel' }).click();
    assert.equal(await panel.count(), 0);
    await h.open(FIGURE);
    assert.equal(await panel.count(), 0);
  },

  async 'icons: search, insert twice and drag as one'() {
    await h.open(FIGURE);
    await page.getByRole('tab', { name: 'Icons' }).click();
    await page.getByRole('button', { name: 'Turn on online search' }).waitFor();
    await h.shot('icons-off');
    await page.getByRole('button', { name: 'Turn on online search' }).click();
    await page.getByRole('searchbox', { name: 'Search icons' }).fill('mail');
    const mail = page.getByRole('button', { name: 'Insert lucide:mail' });
    await mail.click({ timeout: 5000 });
    await h.settle();
    const source = () => page.evaluate(() => window.fakeHost.source);
    const icons = async () => [
      ...(await source()).matchAll(
        /shift=\{\([^()]*\)\}[^\n]*% Icon lucide:mail \(Lucide, ISC license\)/g,
      ),
    ];
    assert.equal((await icons()).length, 1);
    await h.shot('icons');
    await mail.click({ timeout: 5000 });
    await h.settle();
    assert.equal((await icons()).length, 2);
    // The second one, still selected, is on top: a drag moves its scope and nothing else.
    const before = await source();
    const selected = await page.evaluate(() => [...window.__tikz.store.state.selection]);
    assert.equal(selected.length, 1);
    const from = await h.on(selected[0], 0, -0.5);
    await h.drag(from, { x: from.x + 40, y: from.y + 60 });
    await h.settle();
    const after = await source();
    await h.shot('icons-dragged');
    assert.equal((await icons()).length, 2);
    const strip = (text) => text.replace(/shift=\{[^}]*\}/g, '');
    assert.equal(strip(after), strip(before));
    assert.notEqual(after, before);
  },
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  if (only && !name.includes(only)) continue;
  session = await openEditor({ theme: 'light' });
  page = session.page;
  try {
    await test();
    assert.deepEqual(session.errors, [], 'errors in the page');
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n${error.stack}\n${session.errors.join('\n')}`);
    await h.shot(`failed-${name.replace(/\W+/g, '-')}`);
  }
  await session.browser.close();
}
// High contrast is looked at, not asserted beyond loading without errors.
if (shots && !only) {
  session = await openEditor({ theme: 'high-contrast' });
  page = session.page;
  await h.open(FIGURE);
  const at = await h.on('enc', -0.3, 0);
  await page.mouse.click(at.x, at.y);
  await h.shot('high-contrast');
  if (session.errors.length) failed++;
  await session.browser.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
