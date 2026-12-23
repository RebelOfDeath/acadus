// Screenshots of the diagram editor in light, dark and high contrast, for looking at it.
//   node test/tikz/shots.mjs <output dir>
/* global window -- functions passed to the page run in the browser */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { openEditor } from './harness/page.mjs';

const out = path.resolve(process.argv[2] ?? 'shots');
mkdirSync(out, { recursive: true });

const FIGURE = String.raw`\begin{tikzpicture}[>=Stealth, block/.style={draw=black!70, rounded corners=3pt, minimum width=2.4cm, minimum height=1cm}, data/.style={block, fill=blue!10}, model/.style={block, fill=orange!18}]
  \node[data] (x) at (0,0) {Tokens $x$};
  \node[model] (enc) at (3.6,0) {Encoder $f_\theta$};
  \node[model] (dec) at (7.2,0) {Decoder $g_\phi$};
  \node[data] (y) at (10.8,0) {Output $\hat{y}$};
  \node[draw, circle, fill=green!12, minimum size=8mm] (sum) at (3.6,-2.2) {$+$};
  \draw[->] (x) -- (enc);
  \draw[->] (enc) -- node[above] {$z$} (dec);
  \draw[->] (dec) -- (y);
  \draw[->] (enc) -- (sum);
  \draw[->, dashed] (sum) -| (dec);
  \begin{scope}
    \draw[fill=black!4] (0.2,-3.6) rectangle (2.2,-2.6);
    \draw[->] (1.2,-2.6) .. controls (1.6,-2.2) and (2.6,-2.2) .. (sum);
  \end{scope}
\end{tikzpicture}
`;

async function settle(page) {
  await page.waitForTimeout(150);
  await page.waitForFunction(
    () =>
      window.__tikz.store.state.snapshot?.source === window.fakeHost.source &&
      !window.__tikz.store.busy,
  );
  await page.waitForTimeout(150);
}

async function on(page, name, fx = 0, fy = 0) {
  return page.evaluate(
    ([name, fx, fy]) => {
      const item = [...window.__tikz.store.index.items.values()].find((i) => i.name === name);
      const b = item.bounds;
      return window.__tikz.canvas.clientOf({
        x: (b.minX + b.maxX) / 2 + fx * (b.maxX - b.minX),
        y: (b.minY + b.maxY) / 2 + fy * (b.maxY - b.minY),
      });
    },
    [name, fx, fy],
  );
}

for (const theme of ['light', 'dark']) {
  const { browser, page, errors } = await openEditor({ theme });
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${theme}.png`) });
  await page.evaluate((s) => window.fakeHost.open(s), FIGURE);
  await settle(page);
  await page.evaluate(() => window.__tikz.canvas.fit());
  await settle(page);
  await shot('overview');
  const enc = await on(page, 'enc', -0.3, 0);
  await page.mouse.click(enc.x, enc.y);
  await page.waitForTimeout(200);
  await shot('selected-design');
  await page.click('#tz-tab-layers');
  await page.waitForTimeout(150);
  await shot('layers');
  await page.click('#tz-tab-blocks');
  await page.waitForTimeout(600);
  await shot('blocks');
  await page.click('#tz-tab-design');
  await page.keyboard.press('c');
  const from = await on(page, 'x', 0, -0.2);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const to = await on(page, 'sum', -0.45, 0);
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await shot('connecting');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.setViewportSize({ width: 620, height: 640 });
  await page.evaluate(() => window.__tikz.canvas.fit());
  await page.waitForTimeout(300);
  await shot('narrow');
  if (errors.length) console.log(theme, errors);
  await browser.close();
}
