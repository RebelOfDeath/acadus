import { describe, expect, it } from 'vitest';
import { LAYOUTS, markSource, parseDeck, parseMarks, parseTable } from '../src';
import { readFixture } from './tex';

const SP = 65536 * (72.27 / 2.54);
const sp = (cm: number): number => Math.round(cm * SP);

describe('markSource', () => {
  it('keeps every line at its number, in the deck and for one slide', () => {
    for (const name of ['tour', 'awkward']) {
      const source = readFixture(name);
      const deck = parseDeck(source);
      const lines = source.split('\n');
      for (const slide of [undefined, 0, 3, deck.slides.length - 1]) {
        const { preamble, body } = markSource(source, deck, slide === undefined ? {} : { slide });
        expect(source.startsWith(preamble)).toBe(true);
        const marked = body.split('\n');
        expect(marked).toHaveLength(lines.length);
        const shown = deck.slides[slide ?? 3];
        const line = source.slice(0, shown?.elements[0]?.range.from).split('\n').length - 1;
        expect(marked[line]).toContain(lines[line]?.trim().split(/[\s{[]/)[0]);
      }
    }
  });

  it('puts no mark into verbatim text or comments', () => {
    const source = readFixture('tour');
    const { body } = markSource(source, parseDeck(source));
    expect(body).toContain('\n\\begin{frame} % not a frame\n\\end{verbatim}');
    expect(body).toContain('% \\begin{frame}{A comment} \\end{frame}\n');
  });

  it('takes the preamble of another file for a part', () => {
    const part = '\\begin{frame}{T}\n  x\n\\end{frame}\n';
    const preamble = '\\documentclass{beamer}\n';
    const marked = markSource(part, parseDeck(part, { preamble }), { preamble });
    expect(marked.preamble).toBe(preamble);
    expect(marked.body).toContain('\\begin{document}');
    expect(marked.body.trimEnd().endsWith('\\end{document}')).toBe(true);
  });
});

describe('the texts at the foot of the page', () => {
  const deck = parseDeck('\\begin{document}\\begin{frame}{T}\n  x\n\\end{frame}\\end{document}');
  const style = '6|cmss|m|n|1 g 1 G';
  const read = (...lines: string[]) =>
    parseMarks([`P|0|${sp(16)}|${sp(9)}`, `F|0|0|0|0|1|${sp(14)}`, ...lines].join('\n'), deck)
      .pages[0]?.footer;
  const piece = (id: string, part: number, from: number, to: number): string[] => [
    `G|0|${sp(from)}|${sp(0.1)}|${id}|${part}`,
    `H|0|${sp(to)}|${sp(0.1)}|${id}|${part}|${style}`,
  ];

  it('are split at the space that stretches, and know the number of the frame', () => {
    const footer = read(
      `K|0|0|0|f1|wd=5cm,center|A. Example , B. Other  (TU) `,
      ...piece('f1', 0, 1, 4),
      `K|0|0|0|f2|wd=5cm|[[acs:f]]May 1, 2026{}[[acs:f]]{[[acs:n3]][[acs:t]]/[[acs:t]]9}`,
      ...piece('f2', 0, 10, 10),
      ...piece('f2', 1, 11, 13),
      ...piece('f2', 2, 15, 15.8),
    );
    expect(
      footer?.map(({ runs, align }) => [runs.map(({ text }) => text).join(''), align]),
    ).toEqual([
      ['A. Example, B. Other (TU)', 'center'],
      ['May 1, 2026', 'center'],
      ['3\u2009/\u20099', 'right'],
    ]);
    expect(footer?.[2]?.runs[0]).toEqual({ text: '3', number: 3 });
    expect(footer?.[0]?.x).toBeCloseTo(1);
    expect(footer?.[0]?.width).toBeCloseTo(3);
    expect(footer?.[0]?.baseline).toBeCloseTo(8.9);
    expect(footer?.[0]?.style).toMatchObject({ sizePt: 6, color: '#ffffff' });
  });

  it('stand at the sides of a box whose text stretches', () => {
    const footer = read(
      'K|0|0|0|f1|wd=16cm,rightskip=.3cm plus1fil|{A. Example}[[acs:f]]{TU}',
      ...piece('f1', 0, 0.3, 2),
      ...piece('f1', 1, 15, 15.7),
    );
    expect(footer?.map(({ align }) => align)).toEqual(['left', 'right']);
  });

  it('are absent where the theme sets none', () => {
    expect(read()).toBeUndefined();
  });
});

describe('parseMarks', () => {
  const deck = parseDeck(
    '\\begin{document}\\begin{frame}{T}\n  Text\n\n  \\includegraphics{a}\n\\end{frame}\\end{document}',
  );

  it('reads boxes and styles in cm from the top left corner', () => {
    const style = '10.95|cmss|bx|it|1 0 0 rg 1 0 0 RG';
    const measured = parseMarks(
      [
        `P|0|${sp(16)}|${sp(9)}`,
        `F|0|0|0|0|1|${sp(14)}`,
        `T|0|${sp(1)}|${sp(6)}|0/0|0|${sp(14)}|${sp(0.5)}|${style}`,
        `E|0|${sp(3)}|${sp(6)}|0/0|0|h`,
        `B|0|${sp(2)}|${sp(3)}|0/1|${sp(4)}|${sp(1.5)}|0`,
        'C|alert|FF0000',
      ].join('\n'),
      deck,
    );
    expect(measured).toMatchObject({ colors: { alert: '#ff0000' } });
    expect(measured.widthCm).toBeCloseTo(16);
    expect(measured.heightCm).toBeCloseTo(9);
    const page = measured.pages[0];
    expect(page).toMatchObject({ page: 0, slide: 0, step: 1 });
    expect(page?.boxes['0/1']?.y).toBeCloseTo(4.5);
    expect(page?.boxes['0/1']?.height).toBeCloseTo(1.5);
    expect(page?.texts[0]).toMatchObject({
      id: '0/0',
      part: 0,
      style: { sizePt: 10.95, family: 'cmss', bold: true, italic: true, color: '#ff0000' },
    });
    expect(page?.texts[0]?.baseline).toBeCloseTo(3);
  });

  it('reads what a stopped run left without failing', () => {
    expect(parseMarks('', deck).pages).toEqual([]);
    const cut = parseMarks('P|0|100\nF|0|0\nT|0|1|2|0/0\n|||\nB|x|y|z|0/1|a|b', deck);
    expect(cut.pages.length).toBeLessThan(3);
  });
});

describe('parseTable', () => {
  it('reads cells, spans, alignment and rules', () => {
    const source =
      '\\begin{tabular}{l*{2}{r}}\n\\toprule\na & b \\& c & \\\\\n\\midrule\n\\multicolumn{2}{c}{d} & {e & f} \\\\[2pt]\n\\end{tabular}';
    const table = parseTable(source, { from: 0, to: source.length });
    expect(table?.align).toEqual(['left', 'right', 'right']);
    expect(
      table?.rows.map((row) => row.cells.map((c) => source.slice(c.range.from, c.range.to))),
    ).toEqual([
      ['a', 'b \\& c', ''],
      ['d', '{e & f}'],
    ]);
    expect(table?.rows[1]?.cells[0]).toMatchObject({ span: 2, align: 'center' });
    expect(table?.rows.map((row) => row.rules)).toEqual([1, 1]);
  });
});

describe('layouts', () => {
  it('are one frame each', () => {
    expect(new Set(LAYOUTS.map((layout) => layout.id)).size).toBe(LAYOUTS.length);
    for (const { id, source } of LAYOUTS) {
      const [slide, ...others] = parseDeck(source).slides;
      expect(others, id).toEqual([]);
      expect(slide?.range, id).toEqual({ from: 0, to: source.length });
      expect(
        slide?.elements.some((element) => element.kind === 'raw'),
        id,
      ).toBe(false);
    }
  });
});
