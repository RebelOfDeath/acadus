import { afterAll, describe, expect, it } from 'vitest';
import { applyOperations, type Box, LAYOUTS, parseDeck, type SlideOperation } from '../src';
import { deckOf, hasFile, hasProgram, type Page, Workdir } from './tex';

const ENGINES = ['pdflatex', 'xelatex', 'lualatex'].filter((name) => hasProgram(name));
const THEMES = ['{default}', '{Madrid}', '{metropolis}', '[nofirafonts]{focus}'].filter((theme) =>
  hasFile(`beamertheme${/\{(.*)\}/.exec(theme)?.[1]}.sty`),
);
const ready = ENGINES.length > 0 && THEMES.length > 0 && hasProgram('pdftoppm', '-v');
const cases = THEMES.flatMap((theme) =>
  ['169', '43'].flatMap((ratio) => ENGINES.map((engine) => ({ theme, ratio, engine }))),
);

const work = new Workdir();
afterAll(() => work.dispose());

const difference = (a: Page | undefined, b: Page | undefined): number => {
  if (!a || !b || a.pixels.length !== b.pixels.length) return Infinity;
  let most = 0;
  for (let i = 0; i < a.pixels.length; i++) {
    most = Math.max(most, Math.abs((a.pixels[i] as number) - (b.pixels[i] as number)));
  }
  return most;
};

/** The pixels darker than a light gray that are inside, or outside, some boxes. */
function ink(
  page: Page,
  widthCm: number,
  boxes: readonly Box[],
  pad: number,
  inside: boolean,
): number {
  const scale = page.width / widthCm;
  let count = 0;
  for (let y = 0; y < page.height; y++) {
    for (let x = 0; x < page.width; x++) {
      if ((page.pixels[y * page.width + x] as number) > 200) continue;
      const [cx, cy] = [(x + 0.5) / scale, (y + 0.5) / scale];
      const within = boxes.some(
        (box) =>
          cx >= box.x - pad &&
          cx <= box.x + box.width + pad &&
          cy >= box.y - pad &&
          cy <= box.y + box.height + pad,
      );
      if (within === inside) count++;
    }
  }
  return count;
}

describe.skipIf(!ready)('marks', () => {
  it.each(cases)(
    'move nothing with $theme at $ratio in $engine',
    { timeout: 120_000 },
    ({ theme, ratio, engine }) => {
      const source = deckOf('tour', theme, ratio);
      work.compile(engine, 'plain', source);
      const { deck, measurements } = work.measure(engine, 'marked', source);
      const plain = work.pages('plain').pages;
      const marked = work.pages('marked');
      expect(marked.complaints).toBe('');
      expect(marked.pages.length).toBe(plain.length);
      expect(plain.map((page, i) => difference(page, marked.pages[i]))).toEqual(plain.map(() => 0));
      expect(measurements.widthCm).toBeCloseTo(deck.widthCm, 1);
      expect(measurements.heightCm).toBeCloseTo(deck.heightCm, 1);
      for (const slide of deck.slides) {
        const pages = measurements.pages.filter((page) => page.slide === slide.index);
        expect(pages.map((page) => page.step)).toEqual(
          Array.from({ length: slide.stepCount }, (_, i) => i + 1),
        );
        // The table of contents is empty in the first run.
        for (const element of slide.elements.filter(
          (e) => e.kind !== 'toc' && !/\\only</.test(source.slice(e.range.from, e.range.to)),
        )) {
          expect(pages.at(-1)?.boxes, element.id).toHaveProperty([element.id]);
        }
      }
    },
  );

  it.each(ENGINES)('lie where the ink is in %s', { timeout: 120_000 }, (engine) => {
    const source = deckOf('tour', '{default}', '169').replaceAll('{align}', '{align*}');
    const { deck, measurements } = work.measure(engine, 'ink', source, { show: 'elements' }, 2);
    const { pages, complaints } = work.pages('ink');
    expect(complaints).toBe('');
    for (const { page, slide, boxes } of measurements.pages) {
      const picture = pages[page] as Page;
      const all = Object.values(boxes);
      expect(ink(picture, deck.widthCm, all, 0.15, false), `outside, page ${page}`).toBe(0);
      for (const element of deck.slides[slide]?.elements ?? []) {
        const box = boxes[element.id];
        const shows = element.steps.length === 0 && !element.items;
        if (box && shows) {
          expect(ink(picture, deck.widthCm, [box], 0, true), element.id).toBeGreaterThan(0);
        }
      }
    }
  });

  it.each(ENGINES)('split a page into theme and elements in %s', { timeout: 120_000 }, (engine) => {
    for (const name of ['tour', 'awkward']) {
      const source = deckOf(name, '{default}', '169');
      const layers = (['all', 'theme', 'elements'] as const).map((show) => {
        const { measurements } = work.measure(engine, show, source, { show }, 2);
        const { pages, complaints } = work.pages(show);
        expect(complaints, `${name} ${show}`).toBe('');
        return { measurements, pages };
      });
      const [all, theme, elements] = layers as [
        (typeof layers)[number],
        (typeof layers)[number],
        (typeof layers)[number],
      ];
      expect(theme.measurements.pages).toEqual(all.measurements.pages);
      expect(elements.measurements.pages).toEqual(all.measurements.pages);
      all.pages.forEach((page, i) => {
        const [a, b] = [theme.pages[i] as Page, elements.pages[i] as Page];
        const both = page.pixels.map((_, k) =>
          Math.min(a.pixels[k] as number, b.pixels[k] as number),
        );
        expect(difference(page, { ...page, pixels: both }), `${name} page ${i}`).toBeLessThan(60);
        // A page without elements is all theme.
        expect(ink(a, 16, [{ x: 0, y: 0, width: 16, height: 9 }], 0, true)).toBeLessThanOrEqual(
          ink(page, 16, [{ x: 0, y: 0, width: 16, height: 9 }], 0, true),
        );
      });
    }
  });

  it.each(ENGINES)(
    'hide a frame that breaks on each of its pages in %s',
    { timeout: 120_000 },
    (engine) => {
      const source = deckOf('awkward', '{Madrid}', '169');
      const deck = parseDeck(source);
      const index = deck.slides.findIndex((slide) => slide.options.includes('allowframebreaks'));
      const layer = (show: 'theme' | 'elements') => {
        const { measurements } = work.measure(engine, 'breaks', source, { show });
        const { pages, complaints } = work.pages('breaks');
        expect(complaints).toBe('');
        return measurements.pages
          .filter((page) => page.slide === index)
          .map((page) => {
            const box = page.boxes[`${index}/0`] as Box;
            const picture = pages[page.page] as Page;
            return {
              list: ink(picture, 16, [box], 0, true),
              title: ink(picture, 16, [{ x: 0, y: 0, width: 16, height: 0.9 }], 0, true),
              after: ink(
                pages[page.page + 1] ?? picture,
                16,
                [{ x: 0, y: 0, width: 16, height: 0.9 }],
                0,
                true,
              ),
            };
          });
      };
      const theme = layer('theme');
      expect(theme).toHaveLength(2);
      for (const page of theme) {
        expect(page.list).toBeLessThan(20);
        expect(page.title).toBeGreaterThan(1000);
        expect(page.after).toBeGreaterThan(1000);
      }
      for (const page of layer('elements')) {
        expect(page.list).toBeGreaterThan(50);
        expect(page.title).toBeLessThan(100);
      }
    },
  );

  it.each(THEMES)('draw one slide as it is in the deck with %s', { timeout: 120_000 }, (theme) => {
    const engine = ENGINES[0] as string;
    const source = deckOf('tour', theme, '169');
    const whole = work.measure(engine, 'one', source, {}, 2);
    const all = work.pages('one').pages;
    for (const slide of whole.deck.slides) {
      const { measurements } = work.measure(engine, 'one', source, { slide: slide.index });
      const expected = whole.measurements.pages.filter((page) => page.slide === slide.index);
      const pages = work.pages('one').pages;
      expect(measurements.pages.map((page) => page.step)).toEqual(
        expected.map((page) => page.step),
      );
      expected.forEach((page, i) => {
        expect(difference(all[page.page], pages[i]), `slide ${slide.index}`).toBe(0);
        expect(measurements.pages[i]?.boxes).toEqual(page.boxes);
      });
    }
  });
});

describe.skipIf(!ready)('edits', () => {
  it.each(THEMES)('place every element where it was with %s', { timeout: 120_000 }, (theme) => {
    const engine = ENGINES[0] as string;
    for (const name of ['tour', 'awkward']) {
      const source = deckOf(name, theme, '169').replace(
        /^\\maketitle$/m,
        '\\begin{frame}\n  \\titlepage\n\\end{frame}',
      );
      const { deck, measurements } = work.measure(engine, 'before', source, {}, 2);
      const operations = deck.slides
        .filter((slide) => !slide.options.includes('allowframebreaks'))
        .map((slide): SlideOperation => ({ op: 'placeSlide', slide: slide.index }));
      const edit = applyOperations(source, operations, { measurements });
      const after = work.measure(engine, 'after', edit.source, {}, 2).measurements;
      expect(after.pages.length).toBe(measurements.pages.length);
      let compared = 0;
      const kindOf = (id: string): string | undefined =>
        deck.slides.flatMap((slide) => slide.elements).find((element) => element.id === id)?.kind;
      measurements.pages.forEach((page, i) => {
        for (const text of page.texts) {
          const now = after.pages[i]?.texts.find((t) => t.id === text.id && t.part === text.part);
          const at = `${name} ${text.id} ${text.part}`;
          // A full slide squeezes the space inside its lists and blocks, and a block of its own does not.
          // The marker of a list and the title of a block have a height that depends on the theme.
          const first = page.texts.find((t) => t.id === text.id) === text;
          const top = !text.id.includes('.');
          expect(Math.abs((now?.baseline ?? NaN) - text.baseline), at).toBeLessThan(
            !first || !top ? 0.3 : kindOf(text.id) === 'text' ? 0.05 : 0.15,
          );
          expect(Math.abs((now?.x ?? NaN) - text.x), at).toBeLessThan(0.02);
          compared++;
        }
      });
      expect(compared).toBeGreaterThan(20);
    }
  });

  it.each(THEMES)(
    'take elements out of columns where they are with %s',
    { timeout: 120_000 },
    (theme) => {
      const engine = ENGINES[0] as string;
      const source = `\\documentclass[aspectratio=169,11pt]{beamer}
\\usetheme${theme}
\\begin{document}
\\begin{frame}{T}
  Above the columns.

  \\begin{columns}[T]
    \\begin{column}{0.45\\textwidth}
      \\begin{itemize}
        \\item First
        \\item Second, which is long enough for a line break in its column
      \\end{itemize}

      A text below.
    \\end{column}
    \\begin{column}{0.45\\textwidth}
      \\begin{block}{Title}
        In a block.
      \\end{block}
      \\includegraphics[width=0.5\\textwidth]{example-image}
    \\end{column}
  \\end{columns}
\\end{frame}
\\begin{frame}{Two}
  \\begin{columns}
    \\column{5cm}
      Left side
    \\column{5cm}
      \\begin{tabular}{ll} a & b \\\\ c & d \\end{tabular}
  \\end{columns}
\\end{frame}
\\end{document}
`;
      const { measurements } = work.measure(engine, 'before', source, {}, 2);
      const take: SlideOperation[] = [
        { op: 'takeOut', element: '0/1.0.0' },
        { op: 'takeOut', element: '1/0.1.0' },
      ];
      const place = [0, 1].map((slide): SlideOperation => ({ op: 'placeSlide', slide }));
      const by = { x: 0.3, y: -0.4 };
      const move: SlideOperation[] = [{ op: 'moveElements', elements: ['0/1'], by }];
      const free = applyOperations(source, place, { measurements }).source;
      const own = work.measure(engine, 'placed', free, {}, 2).measurements;
      const edits = [
        applyOperations(source, take, { measurements }),
        // Columns that a block places already, from this edit or from an earlier one.
        applyOperations(free, take, { measurements: own }),
        applyOperations(source, [...place, ...move, ...take], { measurements }),
      ];
      edits.forEach((edit, way) => {
        const { deck, measurements: after } = work.measure(engine, 'after', edit.source, {}, 2);
        expect(deck.slides.map((slide) => slide.elements.map((e) => e.kind))).toEqual([
          ['text', 'list', 'text', 'block', 'image'],
          ['text', 'table'],
        ]);
        const ids: Record<string, string> = {
          '0/0': '0/0',
          '0/1.0.0': '0/1',
          '0/1.0.1': '0/2',
          '0/1.1.0': '0/3',
          '0/1.1.1': '0/4',
          '1/0.0.0': '1/0',
          '1/0.1.0': '1/1',
        };
        for (const [was, now] of Object.entries(ids)) {
          const page = Number(was[0]);
          const [a, b] = [measurements.pages[page], after.pages[page]];
          const [one, two] = [
            a?.texts.find((t) => t.id === was),
            b?.texts.find((t) => t.id === now),
          ];
          const from = one ? { x: one.x, y: one.baseline } : (a?.boxes[was] as Box);
          const to = two ? { x: two.x, y: two.baseline } : (b?.boxes[now] as Box);
          const moved = way === 2 && was.startsWith('0/1') ? by : { x: 0, y: 0 };
          expect(Math.abs(to.x - from.x - moved.x), was).toBeLessThan(0.02);
          expect(Math.abs(to.y - from.y - moved.y), was).toBeLessThan(0.15);
        }
      });
    },
  );

  it.each(['10pt', '11pt', '12pt', '17pt'])(
    'place formulas within 0.1 mm of where they were at %s',
    { timeout: 120_000 },
    (size) => {
      const engine = ENGINES[0] as string;
      const long = 'aaaa+bbbb+'.repeat(7);
      const formulas = [
        '\\[ x + y \\]',
        '$$ x_i^2 $$',
        '\\[ \\frac{a}{b} = \\sum_{i=1}^n x_i \\]',
        // So wide that TeX uses more space above it.
        `\\[ ${long} c \\]`,
        '\\begin{equation} a = b \\end{equation}',
        '\\begin{equation*} \\int_0^1 f \\end{equation*}',
        '\\begin{align} a &= b \\\\ c &= d \\end{align}',
        '\\begin{align*} \\sum_{i=1}^n a &= b \\\\ c &= d \\end{align*}',
        '\\begin{gather} \\frac{a}{b} \\\\ c \\end{gather}',
        '\\begin{multline} \\sum_i a \\\\ + b \\end{multline}',
        '\\begin{eqnarray} \\sum_i a &=& b \\\\ c &=& d \\end{eqnarray}',
      ];
      const before = [
        'Some text.\n\n  ',
        'Some text\n  ',
        '\\begin{itemize}\n    \\item One\n  \\end{itemize}\n  ',
      ];
      const frames = before.flatMap((text) =>
        formulas.map((formula) => `\\begin{frame}{T}\n  ${text}${formula}\n\\end{frame}\n`),
      );
      const columns = formulas.map(
        (formula) =>
          `\\begin{frame}{T}\n  \\begin{columns}\n    \\column{5cm}\n    Text\n    ${formula.replace(long, 'aaaa+bbbb+')}\n    \\column{5cm}\n    More\n  \\end{columns}\n\\end{frame}\n`,
      );
      const source = `\\documentclass[aspectratio=169,${size}]{beamer}\n\\begin{document}\n${[...frames, ...columns].join('')}\\end{document}\n`;
      const { measurements } = work.measure(engine, 'before', source, {}, 2);
      const edit = applyOperations(
        source,
        [
          ...frames.map((_, slide): SlideOperation => ({ op: 'placeSlide', slide })),
          ...columns.map((_, i): SlideOperation => ({
            op: 'takeOut',
            element: `${frames.length + i}/0.0.1`,
          })),
        ],
        { measurements },
      );
      const after = work.measure(engine, 'after', edit.source, {}, 2).measurements;
      [...frames, ...columns].forEach((frame, slide) => {
        const was = measurements.pages[slide]?.boxes[
          `${slide}/${slide < frames.length ? '1' : '0.0.1'}`
        ] as Box;
        const now = after.pages[slide]?.boxes[`${slide}/1`] as Box;
        expect(Math.abs(now.y - was.y), frame).toBeLessThan(0.01);
        expect(Math.abs(now.x - was.x), frame).toBeLessThan(0.01);
      });
    },
  );

  it('load the TikZ libraries of new pictures', { timeout: 120_000 }, () => {
    const pictures = [
      '\\node (a) {a}; \\node[right=1cm of a] {};',
      '\\coordinate (a); \\draw ($(a)!0.5!(1,1)$) -- (1,0);',
      '\\draw[-{Stealth[length=2mm]}] (0,0) -- (1,0);',
      '\\node[draw, diamond] {}; \\node[draw, rounded rectangle] {}; \\node[draw, cloud] {};',
      '\\node[single arrow, draw] {}; \\node[ellipse callout, draw] {}; \\node[rectangle split] {};',
      '\\node (a) {a}; \\begin{scope}[on background layer] \\node[fit=(a)] {}; \\end{scope}',
      '\\draw[decorate, decoration={brace}] (0,0) -- (1,0); \\draw[decorate, decoration=snake] (0,0) -- (1,0);',
      '\\draw[decorate, decoration={markings, mark=at position 0.5 with {\\draw (0,0) -- (0,1pt);}}] (0,0) -- (1,0);',
      '\\draw[decorate, decoration={text along path, text={ab}}] (0,0) -- (3,0);',
      '\\matrix[matrix of nodes] { a & b \\\\ };',
    ];
    for (const [i, picture] of pictures.entries()) {
      const { source } = applyOperations(
        '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}[fragile]{T}\n  x\n\\end{frame}\n\\end{document}\n',
        [{ op: 'insertElement', slide: 0, element: { kind: 'tikz', source: picture } }],
      );
      expect(source, picture).toContain('\\usetikzlibrary{');
      work.compile(ENGINES[0] as string, `library${i}`, source);
    }
  });

  it('make source that compiles, for every layout and new element', { timeout: 120_000 }, () => {
    const start =
      '\\documentclass{beamer}\n\\title{T}\n\\begin{document}\n\\begin{frame}{T}\n  Text\n\\end{frame}\n\\end{document}\n';
    const at = { x: 1, y: 5, width: 5 };
    const { source } = applyOperations(start, [
      ...LAYOUTS.map((layout): SlideOperation => ({ op: 'addSlide', layout: layout.id })),
      ...(
        [
          { kind: 'text', text: 'New', align: 'center' },
          { kind: 'list', items: ['a', '[b]'], ordered: true },
          { kind: 'image', name: 'example-image', width: 2 },
          {
            kind: 'table',
            rows: [
              ['a', 'b'],
              ['1', '2'],
            ],
          },
          { kind: 'math', math: 'x^2' },
          { kind: 'block', title: 'B', text: 'x' },
          { kind: 'columns', columns: ['a', 'b'] },
          { kind: 'tikz', source: '\\draw (0,0) -- (1,1);' },
          { kind: 'code', code: 'a % }\n  b' },
        ] as const
      ).flatMap((element): SlideOperation[] => [
        { op: 'insertElement', slide: 0, element: element as never },
        { op: 'insertElement', slide: 0, element: element as never, at },
      ]),
      { op: 'formatText', element: '0/0', bold: true, size: 'Large', color: '#0a3d62' },
      { op: 'setSteps', element: '0/0', steps: '2-' },
      { op: 'setNotes', slide: 0, text: 'Hi' },
      { op: 'setTransition', slide: 0, transition: 'transfade' },
      { op: 'setTheme', theme: 'Madrid', colorTheme: 'dolphin' },
      { op: 'setAspectRatio', ratio: '169' },
    ]);
    for (const engine of ENGINES) work.compile(engine, 'new', source);
    const deck = parseDeck(source);
    expect(deck.slides).toHaveLength(1 + LAYOUTS.length);
    expect(deck.slides[0]?.elements).toHaveLength(19);
  });
});
