import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markSource, parseDeck, type Measurements } from '../../src/slides/engine';
import type { DeckPdf } from '../../src/slides/pdf';
import type { CompiledPages, CompileResult } from '../../src/slides/protocol';
import { type DeckText, Views } from '../../src/slides/views';

const text = (titles: string[], version = 1): DeckText => {
  const frames = titles.map((t) => `\\begin{frame}{${t}}\nBody\n\\end{frame}`).join('\n');
  const source = `\\documentclass{beamer}\n\\begin{document}\n${frames}\n\\end{document}\n`;
  const deck = parseDeck(source);
  return { source, version, deck, preamble: source.slice(0, deck.documentStart) };
};

const good = (pages: number[]): CompileResult => ({
  ok: true,
  pdfBase64: '',
  marks: JSON.stringify(pages),
  durationMs: 1,
});
const bad: CompileResult = { ok: false, kind: 'failed', problems: [{ message: 'No', line: 4 }] };

let compiles: ('slide' | 'deck')[];
let changes = 0;
let answer: (scope: 'slide' | 'deck') => CompileResult;
let destroyed: number;
let views: Views;

beforeEach(() => {
  vi.useFakeTimers();
  compiles = [];
  destroyed = 0;
  answer = (scope) => good(scope === 'slide' ? [0] : [0, 1, 2]);
  views = new Views({
    compile: (_, scope) => {
      compiles.push(scope);
      return Promise.resolve(answer(scope));
    },
    open: () =>
      Promise.resolve({
        id: 1,
        pageCount: 9,
        draw: () => Promise.reject(new Error('not drawn here')),
        links: () => Promise.resolve([]),
        destroy: () => void destroyed++,
      } satisfies DeckPdf),
    engine: {
      markSource,
      parseMarks: (marks): Measurements => ({
        widthCm: 16,
        heightCm: 9,
        pages: (JSON.parse(marks) as number[]).map((slide, page) => ({
          page,
          slide,
          step: 1,
          boxes: {},
          texts: [],
        })),
      }),
    },
    bitmaps: { forget: () => undefined },
    changed: () => void changes++,
  });
});
afterEach(() => {
  views.dispose();
  vi.useRealTimers();
});

describe('the pages of a deck', () => {
  it('compiles the slide first and then the deck', async () => {
    views.setText(text(['A', 'B', 'C']), 0);
    await vi.runAllTimersAsync();
    expect(compiles).toEqual(['slide', 'deck']);
    expect([0, 1, 2].map((i) => views.isCurrent(i))).toEqual([true, true, true]);
  });

  it('does not compile for every change in a row', async () => {
    views.setText(text(['A', 'B', 'C']), 0);
    await vi.runAllTimersAsync();
    compiles = [];
    for (const title of ['Ab', 'Abc', 'Abcd', 'Abcde']) {
      views.setText(text([title, 'B', 'C']));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(compiles).toEqual([]);
    await vi.runAllTimersAsync();
    expect(compiles).toEqual(['slide', 'deck']);
  });

  it('keeps the last page of a slide that no longer compiles, and says why', async () => {
    views.setText(text(['A', 'B', 'C']), 0);
    await vi.runAllTimersAsync();
    answer = () => bad;
    views.setText(text(['A\\x', 'B', 'C']));
    await vi.runAllTimersAsync();
    expect(views.view(0)).toBeDefined();
    expect(views.isCurrent(0)).toBe(false);
    expect(views.state.problems).toEqual([{ message: 'No', line: 4 }]);
  });

  it('says nothing about a broken slide while another one that is fine is on screen', async () => {
    views.setText(text(['A', 'B', 'C']), 0);
    await vi.runAllTimersAsync();
    answer = () => bad;
    views.setText(text(['A\\x', 'B', 'C']));
    await vi.runAllTimersAsync();
    views.setCurrent(1);
    expect(views.state.problems).toEqual([]);
    views.setCurrent(0);
    expect(views.state.problems).toHaveLength(1);
  });

  it('shows the errors of a slide although TeX made pages for it', async () => {
    const failed = (scope: string): CompileResult => {
      const { pdfBase64, marks } = good(scope === 'slide' ? [0] : [0, 1]) as CompiledPages;
      return {
        ok: false,
        kind: 'failed',
        problems: [{ message: 'Undefined control sequence.', line: lineOf('A') }],
        log: 'the log',
        partial: { pdfBase64, marks },
      };
    };
    const both = text(['A', 'B']);
    const lineOf = (body: string) =>
      both.source.slice(0, both.source.indexOf(body)).split('\n').length;
    answer = failed;
    views.setText(both, 0);
    await vi.runAllTimersAsync();
    expect(views.view(0)?.failed).toBeTruthy();
    expect(views.state.problems).toHaveLength(1);
    expect(views.state.log).toBe('the log');
    views.setCurrent(1);
    await vi.runAllTimersAsync();
    expect(views.view(1)?.failed).toBeUndefined();
    expect(views.state.problems).toEqual([]);
  });

  it('shows an error of the preamble on every slide', async () => {
    answer = (scope) => {
      if (scope === 'slide') return good([0]);
      const { pdfBase64, marks } = good([0, 1]) as CompiledPages;
      const problems = [{ message: 'In the preamble', line: 1 }];
      return { ok: false, kind: 'failed', problems, partial: { pdfBase64, marks } };
    };
    views.setText(text(['A', 'B']), 0);
    await vi.runAllTimersAsync();
    expect(views.state.problems).toHaveLength(1);
    views.setCurrent(1);
    expect(views.state.problems).toHaveLength(1);
  });

  it('forgets the errors of a text that was repaired while TeX was still on the deck', async () => {
    const first = text(['A', 'B']);
    views.setText(first, 0);
    await vi.runAllTimersAsync();
    let finish: (result: CompileResult) => void = () => undefined;
    const failed: CompileResult = {
      ok: false,
      kind: 'failed',
      problems: [{ message: 'Undefined control sequence.' }],
    };
    answer = (scope) =>
      scope === 'slide'
        ? failed
        : (new Promise((resolve) => (finish = resolve)) as unknown as CompileResult);
    views.setText(text(['A \\\\broken', 'B']));
    await vi.runAllTimersAsync();
    expect(views.state.problems).toHaveLength(1);
    const told = changes;
    views.setText({ ...first, version: 9 });
    expect(changes).toBeGreaterThan(told);
    expect(views.state.problems).toEqual([]);
    finish(failed);
    await vi.runAllTimersAsync();
    expect(views.state.problems).toEqual([]);
  });

  it('shows a page again at once after undo', async () => {
    const first = text(['A', 'B', 'C']);
    views.setText(first, 0);
    await vi.runAllTimersAsync();
    views.setText(text(['X', 'B', 'C']));
    await vi.runAllTimersAsync();
    views.setText({ ...first, version: 3 });
    expect(views.isCurrent(0)).toBe(true);
  });

  it('keeps the pages with their slides when slides move', async () => {
    views.setText(text(['A', 'B', 'C']), 0);
    await vi.runAllTimersAsync();
    views.setText(text(['C', 'A', 'B']));
    expect([0, 1, 2].map((i) => views.isCurrent(i))).toEqual([true, true, true]);
  });

  it('reports a slide that is too tall, except for a title page', async () => {
    answer = (scope) =>
      ({
        ...good(scope === 'slide' ? [0] : [0]),
        overfull: [{ line: 5, cm: 1.24 }],
      }) as CompileResult;
    views.setText(text(['A']), 0);
    await vi.runAllTimersAsync();
    expect(views.state.problems).toEqual([
      { message: 'This slide is 1.2 cm too tall for the page.', line: 5 },
    ]);
  });

  it('asks for nothing more when there is no TeX', async () => {
    answer = () => ({ ok: false, kind: 'no-tex', problems: [] });
    views.setText(text(['A']), 0);
    await vi.runAllTimersAsync();
    const count = compiles.length;
    views.setText(text(['B']));
    await vi.runAllTimersAsync();
    expect(views.state.noTex).toBe(true);
    expect(compiles).toHaveLength(count);
    // A new installation is noticed when files change.
    answer = () => good([0]);
    views.invalidate();
    await vi.runAllTimersAsync();
    expect(views.state.noTex).toBe(false);
  });

  it('lets go of every PDF at the end', async () => {
    views.setText(text(['A']), 0);
    await vi.runAllTimersAsync();
    views.dispose();
    expect(destroyed).toBe(2);
  });
});
