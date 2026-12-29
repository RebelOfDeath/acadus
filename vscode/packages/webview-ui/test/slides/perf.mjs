// Opens a deck of 100 slides in the built slide editor with real TeX and prints how long things take:
// node test/slides/perf.mjs. Needs a build (node esbuild.slides.mjs) and TeX.
/* global window, document, performance, requestAnimationFrame, setTimeout -- functions passed to the page run in the browser */
import { openSlides } from './harness/page.mjs';

const COUNT = 100;
const slides = Array.from(
  { length: COUNT },
  (_, i) => `\\begin{frame}{Slide ${i + 1}}
  \\begin{itemize}
    \\item<1-> First point of slide ${i + 1}
    \\item<2-> Second point with \\textbf{bold} text
  \\end{itemize}
  \\begin{block}{Note}
    Text in a block.
  \\end{block}
\\end{frame}
`,
);
const source = `\\documentclass[aspectratio=169]{beamer}
\\usetheme{Madrid}
\\begin{document}
${slides.join('\n')}\\end{document}
`;

const started = performance.now();
const { page, host, errors, settle, close } = await openSlides({ source });
const since = () => Math.round(performance.now() - started);
try {
  await settle();
  console.log(`slide on the canvas after ${since()} ms`);
  await settle({ deck: true });
  console.log(`whole deck after ${since()} ms`);

  // The longest pause of the page while the list scrolls from end to end.
  const scroll = await page.evaluate(async () => {
    const list = document.querySelector('.sl-list');
    const scroller = [list, ...list.querySelectorAll('*'), list.parentElement].find(
      (node) => node.scrollHeight > node.clientHeight + 50,
    );
    let longest = 0;
    let last = performance.now();
    for (let i = 0; i <= 60; i++) {
      scroller.scrollTop = (scroller.scrollHeight * i) / 60;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }
    return { longest: Math.round(longest), nodes: document.querySelectorAll('*').length };
  });
  console.log(`scrolling the list: longest frame ${scroll.longest} ms, ${scroll.nodes} nodes`);

  const before = host.compiles.length;
  const key = await page.evaluate(async () => {
    const { store } = window.__slides;
    store.setSlide(50);
    store.edit({ id: '50/title' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    let longest = 0;
    for (let i = 0; i < 20; i++) {
      const at = performance.now();
      document.execCommand('insertText', false, 'x');
      await new Promise((resolve) => requestAnimationFrame(resolve));
      longest = Math.max(longest, performance.now() - at);
    }
    return Math.round(longest);
  });
  console.log(
    `typing in a slide: slowest key ${key} ms, ${host.compiles.length - before} compiles`,
  );
  await page.keyboard.press('Escape');
  const edited = performance.now();
  await settle();
  console.log(`edited slide drawn after ${Math.round(performance.now() - edited)} ms`);
  const parse = await page.evaluate(() => {
    const { store } = window.__slides;
    const at = performance.now();
    for (let i = 0; i < 10; i++) store.engine.parseDeck(store.source);
    return (performance.now() - at) / 10;
  });
  console.log(`reading the deck: ${parse.toFixed(1)} ms`);
  const memory = await page.evaluate(() => performance.memory.usedJSHeapSize / 1e6);
  console.log(`heap ${Math.round(memory)} MB`);
  if (errors.length > 0) throw new Error(errors.join('\n'));
} finally {
  await close();
}
