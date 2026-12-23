// Frame time of dragging one node of a 150-node figure (with 60 arrows), in headless Chromium.
//   node test/tikz/perf.mjs
/* global window, performance, requestAnimationFrame, cancelAnimationFrame -- functions passed to the page run in the browser */
import { openEditor } from './harness/page.mjs';

let body = '';
for (let i = 0; i < 150; i++)
  body += `  \\node[draw, rounded corners, minimum width=1cm] (n${i}) at (${(i % 15) * 1.6},${-Math.floor(i / 15)}) {N ${i}};\n`;
for (let i = 0; i < 60; i++) body += `  \\draw[->] (n${i}) -- (n${i + 15});\n`;
const source = `\\begin{tikzpicture}\n${body}\\end{tikzpicture}\n`;

const { browser, page, errors } = await openEditor({ frames: true });
const stats = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const at = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return `median ${at(0.5).toFixed(1)} ms, p95 ${at(0.95).toFixed(1)} ms, max ${at(1).toFixed(1)} ms (${s.length} samples)`;
};
await page.evaluate((s) => window.fakeHost.open(s), source);
await page.waitForFunction(
  () =>
    window.__tikz.store.state.snapshot?.source === window.fakeHost.source &&
    !window.__tikz.store.busy,
);
await page.evaluate(() => window.__tikz.canvas.fit());
await page.waitForTimeout(300);
for (const [label, pause] of [
  ['continuous drag', 16],
  ['drag with rests', 140],
]) {
  const at = await page.evaluate(() => {
    const { canvas, store } = window.__tikz;
    const item = [...store.index.items.values()].find((i) => i.name === 'n22');
    const b = item.bounds;
    return canvas.clientOf({ x: b.minX + 3, y: (b.minY + b.maxY) / 2 });
  });
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 10, at.y + 10, { steps: 3 });
  await page.evaluate(() => {
    window.__tikzFrameLog.length = 0;
    window.__gaps = [];
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      window.__gaps.push(now - last);
      last = now;
      if (window.__gaps.length < 2000) window.__raf = requestAnimationFrame(tick);
    };
    window.__raf = requestAnimationFrame(tick);
  });
  const moves = pause > 100 ? 20 : 120;
  for (let i = 0; i < moves; i++) {
    await page.mouse.move(at.x + 10 + (i % 40), at.y + 10 + (i % 25));
    await page.waitForTimeout(pause);
  }
  const { work, gaps } = await page.evaluate(() => {
    cancelAnimationFrame(window.__raf);
    return { work: window.__tikzFrameLog.slice(), gaps: window.__gaps.slice(1) };
  });
  console.log(`${label}: work per event and paint ${stats(work)}`);
  console.log(`${label}: time between frames ${stats(gaps)}`);
  const live = await page.evaluate(() => ({
    dragging: window.__tikz.canvas.busy,
    temporary: window.__tikz.store.state.snapshot.source !== window.fakeHost.source,
    selected: window.__tikz.store.state.selection,
  }));
  console.log(`${label}: ${JSON.stringify(live)}`);
  await page.mouse.up();
  await page.waitForTimeout(500);
  console.log(
    'edits',
    await page.evaluate(() =>
      window.fakeHost.edits.map((e) => e.label + ' ' + e.text.slice(0, 30)),
    ),
  );
  await page.waitForFunction(() => !window.__tikz.store.busy);
  await page.waitForTimeout(400);
}
const render = await page.evaluate(() => window.__tikz.store.renderMs);
console.log(`full engine render of this figure: ${render.toFixed(0)} ms`);
if (errors.length) console.log(errors);
await browser.close();
