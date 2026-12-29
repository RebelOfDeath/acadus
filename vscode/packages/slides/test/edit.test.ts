import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyOperations,
  type EditContext,
  findElement,
  type Measurements,
  parseDeck,
  type SlideEdit,
  SlideEditRefused,
  type SlideOperation,
} from '../src';

const HEAD = '\\documentclass{beamer}\n';
const doc = (body: string, head = HEAD): string =>
  `${head}\\begin{document}\n${body}\n\\end{document}\n`;
const frame = (body: string, title = '{T}'): string =>
  doc(`\\begin{frame}${title}\n${body}\n\\end{frame}`);

/** Applies operations and checks that the changes describe the result. */
function edit(source: string, operations: SlideOperation[], context?: EditContext): SlideEdit {
  const result = applyOperations(source, operations, context);
  let out = '';
  let at = 0;
  for (const { range, text } of result.changes) {
    expect(range.from).toBeGreaterThanOrEqual(at);
    out += source.slice(at, range.from) + text;
    at = range.to;
  }
  expect(out + source.slice(at)).toBe(result.source);
  return result;
}
const run = (source: string, ...operations: SlideOperation[]): string =>
  edit(source, operations).source;
/** The body of the only frame after the operations. */
const body = (inside: string, ...operations: SlideOperation[]): string => {
  const out = run(frame(inside), ...operations);
  return out.slice(out.indexOf('{T}') + 4, out.indexOf('\n\\end{frame}'));
};

const measured = (boxes: Record<string, [number, number, number, number]>): Measurements => ({
  widthCm: 12.8,
  heightCm: 9.6,
  pages: [
    {
      page: 0,
      slide: 0,
      step: 1,
      boxes: Object.fromEntries(
        Object.entries(boxes).map(([id, [x, y, width, height]]) => [id, { x, y, width, height }]),
      ),
      texts: [],
    },
  ],
});

describe('a text that gets a size', () => {
  it('can be named by the operations after it', () => {
    const source = '\\begin{document}\n\\begin{frame}{T}\n  Text\n\\end{frame}\n\\end{document}\n';
    const edit = applyOperations(source, [
      { op: 'formatText', element: '0/0', size: 'Large' },
      { op: 'setSteps', element: '0/0', steps: '2-' },
    ]);
    expect(parseDeck(edit.source).slides[0]?.elements).toMatchObject([
      { kind: 'text', steps: [{ from: 2 }] },
    ]);
  });
});

describe('slides', () => {
  const three = doc(
    ['A', 'B', 'C'].map((t) => `\\begin{frame}{${t}}\n  ${t}\n\\end{frame}`).join('\n\n'),
  );
  const titles = (source: string): (string | undefined)[] =>
    parseDeck(source).slides.map((slide) => slide.title?.text);

  it('sets, adds and removes titles in both forms', () => {
    expect(run(frame('x'), { op: 'setTitle', slide: 0, text: 'New' })).toBe(frame('x', '{New}'));
    expect(run(frame('x', ''), { op: 'setTitle', slide: 0, text: 'New' })).toBe(
      frame('x', '{New}'),
    );
    expect(run(frame('x'), { op: 'setTitle', slide: 0, text: null })).toBe(frame('x', ''));
    expect(run(frame('x'), { op: 'setSubtitle', slide: 0, text: 'S' })).toBe(frame('x', '{T}{S}'));
    const command = doc('\\frame{\\frametitle{T}\n  x}');
    expect(run(command, { op: 'setSubtitle', slide: 0, text: 'S' })).toContain(
      '\\frametitle{T}\n  \\framesubtitle{S}\n  x}',
    );
  });

  it('adds, duplicates, deletes and moves', () => {
    expect(titles(run(three, { op: 'addSlide', at: 1, title: 'N' }))).toEqual(['A', 'N', 'B', 'C']);
    expect(titles(run(three, { op: 'addSlide', title: 'N', body: 'text' }))).toEqual([
      'A',
      'B',
      'C',
      'N',
    ]);
    expect(titles(run(three, { op: 'addSlide', at: 0, title: 'N' }))[0]).toBe('N');
    expect(titles(run(three, { op: 'duplicateSlide', slide: 1 }))).toEqual(['A', 'B', 'B', 'C']);
    expect(titles(run(three, { op: 'deleteSlides', slides: [0, 2] }))).toEqual(['B']);
    expect(titles(run(three, { op: 'moveSlides', slides: [0], to: 2 }))).toEqual(['B', 'C', 'A']);
    expect(titles(run(three, { op: 'moveSlides', slides: [2], to: 0 }))).toEqual(['C', 'A', 'B']);
    expect(titles(run(three, { op: 'moveSlides', slides: [0, 1], to: 1 }))).toEqual([
      'C',
      'A',
      'B',
    ]);
  });

  it('puts a deck back byte for byte when a move is undone by another', () => {
    const moved = run(three, { op: 'moveSlides', slides: [0], to: 1 });
    expect(run(moved, { op: 'moveSlides', slides: [0], to: 1 })).toBe(three);
    // Without empty lines, and with a section right above.
    const tight = three
      .replace(/\n\n/g, '\n')
      .replace('{document}\n', '{document}\n\\section{S}\n');
    for (const source of [tight, three.replace('\n\n', '\n\n\n')]) {
      for (const [from, to] of [
        [0, 1],
        [0, 2],
        [1, 2],
        [2, 0],
      ] as const) {
        const there = run(source, { op: 'moveSlides', slides: [from], to });
        expect(there).not.toBe(source);
        expect(run(there, { op: 'moveSlides', slides: [to], to: from })).toBe(source);
      }
    }
    const both = edit(tight, [
      { op: 'moveSlides', slides: [0], to: 2 },
      { op: 'setTitle', slide: 0, text: 'Still A' },
    ]);
    expect(titles(both.source)).toEqual(['B', 'C', 'Still A']);
  });

  it('loads nothing for what the deck has already, and puts it back byte for byte', () => {
    const bare = (text: string): string => `\\begin{frame}{T}\n${text}\n\\end{frame}`;
    const one = bare(
      [
        '  Is \\acadusvalue{acc}',
        '',
        '  \\includegraphics{a}',
        '',
        '  \\begin{tikzpicture}',
        '    \\node[diamond, fit=(a)] {};',
        '  \\end{tikzpicture}',
        '',
        '  \\begin{textblock*}{3cm}(1cm,1cm)',
        '  x',
        '  \\end{textblock*}',
      ].join('\n'),
    );
    const head = `${HEAD}\\input{acadus-values}\n`;
    const source = doc(
      `\\section{One}\n${one}\n\n\\section{Two}\n${bare('  \\acadusvalue{b}')}\n\n${bare('  c')}`,
      head,
    );
    const there = run(source, { op: 'moveSlides', slides: [1], to: 2 });
    expect(there).not.toBe(source);
    expect(run(there, { op: 'moveSlides', slides: [2], to: 1 })).toBe(source);
    const second = run(source, { op: 'moveSection', section: 0, to: 1 });
    expect(second).not.toBe(source);
    expect(run(second, { op: 'moveSection', section: 1, to: 0 })).toBe(source);
    const others: SlideOperation[] = [
      { op: 'duplicateSlide', slide: 0 },
      { op: 'duplicateElements', elements: ['0/0', '0/1', '0/2', '0/3'] },
      { op: 'reorderElement', element: '0/0', to: 'front' },
      { op: 'deleteElements', elements: ['0/1'] },
      { op: 'deleteSlides', slides: [1] },
    ];
    for (const operation of others) {
      const out = run(source, operation);
      expect(out.startsWith(head), operation.op).toBe(true);
      expect(out, operation.op).not.toBe(source);
      // Where another file has the preamble, nothing is asked of it either.
      expect(() => edit(`${one}\n${one}\n`, [operation], { preamble: HEAD })).not.toThrow();
    }
  });

  it('takes the notes behind a frame along', () => {
    const source = three.replace('\\end{frame}\n\n', '\\end{frame}\n\\note{N}\n\n');
    const deck = parseDeck(run(source, { op: 'moveSlides', slides: [0], to: 2 }));
    expect(deck.slides.map((slide) => slide.notes.length)).toEqual([0, 0, 1]);
    expect(run(source, { op: 'deleteSlides', slides: [0] })).not.toContain('\\note');
  });

  it('reads the slides of all operations as they were at the start', () => {
    const out = run(
      three,
      { op: 'deleteSlides', slides: [0] },
      { op: 'addSlide', at: 2, title: 'N' },
      { op: 'setTitle', slide: 2, text: 'Last' },
    );
    expect(titles(out)).toEqual(['B', 'N', 'Last']);
    expect(() =>
      run(three, { op: 'deleteSlides', slides: [0] }, { op: 'setTitle', slide: 0, text: 'x' }),
    ).toThrow(SlideEditRefused);
  });

  it('sets options, transition and notes', () => {
    expect(run(frame('x'), { op: 'setSlideOption', slide: 0, option: 'plain', on: true })).toBe(
      frame('x', '[plain]{T}'),
    );
    expect(
      run(frame('x', '[t,plain]{T}'), { op: 'setSlideOption', slide: 0, option: 'b', on: true }),
    ).toBe(frame('x', '[plain,b]{T}'));
    expect(
      run(frame('x', '[plain]{T}'), { op: 'setSlideOption', slide: 0, option: 'plain', on: false }),
    ).toBe(frame('x'));
    expect(body('  x', { op: 'setTransition', slide: 0, transition: 'transfade' })).toBe(
      '  \\transfade\n  x',
    );
    expect(body('  \\transfade<2>\n  x', { op: 'setTransition', slide: 0, transition: null })).toBe(
      '  x',
    );
    const noted = body('  x', { op: 'setNotes', slide: 0, text: 'Hi' });
    expect(noted).toBe('  x\n  \\note{Hi}');
    expect(body(noted, { op: 'setNotes', slide: 0, text: null })).toBe('  x');
    expect(body(noted, { op: 'setNotes', slide: 0, text: 'Ho' })).toBe('  x\n  \\note{Ho}');
  });

  it('makes a frame of a title page that stands alone', () => {
    const out = run(doc('\\maketitle'), {
      op: 'insertElement',
      slide: 0,
      element: { kind: 'text', text: 'Hi' },
    });
    expect(parseDeck(out).slides[0]?.elements.map((e) => e.kind)).toEqual(['titlepage', 'text']);
  });

  it('refuses text that would break the source', () => {
    for (const text of ['a}', '{a', '\\end{frame}', 'a\\', '\\begin{center}', 'a\n\nb']) {
      expect(() => run(frame('x'), { op: 'setTitle', slide: 0, text })).toThrow(SlideEditRefused);
    }
    expect(() => run(frame('x'), { op: 'setTitle', slide: 4, text: 'a' })).toThrow('no slide 4');
    expect(() => run(frame('x'), { op: 'nothing' } as unknown as SlideOperation)).toThrow(
      'no operation nothing',
    );
    expect(() => run(frame('x'), { op: 'setTitle' } as unknown as SlideOperation)).toThrow(
      'needs slide',
    );
  });
});

describe('elements', () => {
  it('inserts with the packages that are missing', () => {
    const result = edit(frame('  x'), [
      {
        op: 'insertElement',
        slide: 0,
        element: { kind: 'image', name: 'a/b.png', width: 3 },
        at: { x: 1, y: 2, width: 3 },
      },
    ]);
    expect(result.source).toContain(
      '\\documentclass{beamer}\n\\usepackage[absolute,overlay]{textpos}\n\\usepackage{graphicx}\n',
    );
    expect(result.select).toEqual(['0/1']);
    const image = findElement(parseDeck(result.source), '0/1');
    expect(image?.placement).toMatchObject({ x: 1, y: 2, width: 3 });
    expect(image?.image?.options).toBe('width=3cm');
  });

  it('gives textpos the options it needs, and refuses when the preamble is elsewhere', () => {
    const at = { x: 1, y: 1, width: 3 };
    const operation: SlideOperation = {
      op: 'insertElement',
      slide: 0,
      element: { kind: 'text', text: 'a' },
      at,
    };
    const head = `${HEAD}\\usepackage{textpos}\n`;
    expect(run(doc('\\begin{frame}\nx\n\\end{frame}', head), operation)).toContain(
      '\\usepackage[absolute,overlay]{textpos}',
    );
    const part = '\\begin{frame}\nx\n\\end{frame}\n';
    expect(() => edit(part, [operation], { preamble: HEAD })).toThrow('textpos');
    const loaded = `${HEAD}\\usepackage[absolute,overlay]{textpos}\n`;
    expect(edit(part, [operation], { preamble: loaded }).source).toContain('textblock*');
  });

  it('inserts each kind so that it is read as that kind', () => {
    const kinds = [
      { kind: 'text', text: 'New text' },
      { kind: 'list', items: ['a', '[b]'] },
      { kind: 'image', name: 'x' },
      {
        kind: 'table',
        rows: [
          ['a', 'b'],
          ['1', '2'],
        ],
      },
      { kind: 'math', math: 'x^2' },
      { kind: 'code', code: 'a % }\n  b' },
      { kind: 'block', title: 'B', text: 'x' },
      { kind: 'columns', columns: ['a', 'b'] },
      { kind: 'tikz', source: '\\draw (0,0) -- (1,1);' },
    ] as const;
    for (const element of kinds) {
      for (const start of ['  before', '  \\begin{itemize}\n    \\item a\n  \\end{itemize}']) {
        const result = edit(frame(start), [
          { op: 'insertElement', slide: 0, element: element as never },
        ]);
        const deck = parseDeck(result.source);
        expect(deck.slides[0]?.elements.map((e) => e.kind)).toEqual([
          start.includes('item') ? 'list' : 'text',
          element.kind,
        ]);
        expect(result.select, element.kind).toEqual(['0/1']);
        expect(deck.slides[0]?.fragile).toBe(element.kind === 'code');
      }
    }
  });

  it('deletes with its lines and keeps the paragraphs around apart', () => {
    expect(
      body('  one\n\n  \\includegraphics{a}\n\n  two', { op: 'deleteElements', elements: ['0/1'] }),
    ).toBe('  one\n\n  two');
    expect(
      body('  one\n\n  two\n\n  three', { op: 'deleteElements', elements: ['0/0', '0/2'] }),
    ).toBe('  two');
    expect(run(frame('x'), { op: 'deleteElements', elements: ['0/title'] })).toBe(frame('x', ''));
  });

  it('duplicates beside the original and without its label', () => {
    const out = body('  \\begin{textblock*}{3cm}(1cm,2cm)\n    Hi\\label{a}\n  \\end{textblock*}', {
      op: 'duplicateElements',
      elements: ['0/0'],
    });
    expect(out).toContain('(1.5cm,2.5cm)\n    Hi\n');
    expect(out.match(/label/g)).toHaveLength(1);
  });

  it('reorders among elements of the same sort', () => {
    const block = (text: string): string =>
      `  \\begin{textblock*}{3cm}(1cm,2cm)\n    ${text}\n  \\end{textblock*}`;
    const order = (source: string): string => source.replace(/[^A-C]/g, '');
    const start = [block('A'), block('B'), block('C')].join('\n');
    const move = (element: string, to: 'front' | 'back' | 'forward' | 'backward'): string =>
      order(body(start, { op: 'reorderElement', element, to }));
    expect(move('0/0', 'front')).toBe('BCA');
    expect(move('0/2', 'back')).toBe('CAB');
    expect(move('0/0', 'forward')).toBe('BAC');
    expect(move('0/0', 'backward')).toBe('ABC');
  });
});

describe('places', () => {
  const placed = '  \\begin{textblock*}{3cm}(1cm,2cm)\n    Hi % (x)\n  \\end{textblock*}';

  it('rewrites only the numbers of a placed element', () => {
    const result = edit(frame(placed), [
      { op: 'moveElements', elements: ['0/0'], by: { x: 0.5, y: -1 } },
    ]);
    expect(result.source).toContain('{3cm}(1.5cm,1cm)\n    Hi % (x)');
    expect(result.select).toEqual(['0/0']);
    expect(body(placed, { op: 'resizeElement', element: '0/0', width: 4.256 })).toContain(
      '{4.26cm}(1cm,2cm)',
    );
  });

  it('places everything that flows when one element moves', () => {
    const inside =
      '  Before\n  \\[ x \\]\n  after\n\n  \\includegraphics[width=0.5\\textwidth,clip]{a}\n  \\pause\n\n  Last';
    const measurements = measured({
      '0/0': [1, 1, 10.8, 0.5],
      '0/1': [5, 2, 1, 0.5],
      '0/2': [1, 3, 10.8, 0.5],
      '0/3': [1, 4, 5.4, 2],
      '0/4': [1, 7, 10.8, 0.5],
    });
    const result = edit(
      frame(inside),
      [{ op: 'moveElements', elements: ['0/3'], by: { x: 2, y: 1 } }],
      { measurements },
    );
    const slide = parseDeck(result.source).slides[0];
    expect(slide?.elements.map((e) => e.kind)).toEqual(['text', 'math', 'text', 'image', 'text']);
    expect(slide?.elements.map((e) => Math.round(e.placement?.y ?? 0))).toEqual([1, 2, 3, 5, 7]);
    expect(slide?.elements[3]?.image?.options).toBe('width=5.4cm,clip');
    expect(slide?.elements[4]?.steps).toEqual([{ from: 2 }]);
    expect(result.select).toEqual(['0/3']);
    expect(() =>
      edit(frame(inside), [{ op: 'moveElements', elements: ['0/3'], by: { x: 2, y: 1 } }]),
    ).toThrow('compiled');
  });

  it('gives an element back to the flow', () => {
    expect(body(placed, { op: 'flowElements', elements: ['0/0'] })).toContain('Hi % (x)');
    expect(body(placed, { op: 'flowElements', elements: ['0/0'] })).not.toContain('textblock');
    expect(
      body(`  One\n${placed}\n  Two`, { op: 'flowElements', elements: ['0/1'] }).split(/\n\s*\n/),
    ).toHaveLength(3);
  });

  it('resizes an image in the flow without placing anything', () => {
    expect(
      body('  a\n\n  \\includegraphics[scale=2,clip]{x}', {
        op: 'resizeElement',
        element: '0/1',
        width: 4,
      }),
    ).toContain('[width=4cm,clip]{x}');
    expect(
      body('  \\includegraphics{x}', { op: 'resizeElement', element: '0/0', width: 4, height: 2 }),
    ).toBe('  \\includegraphics[width=4cm,height=2cm]{x}');
  });

  it('aligns and distributes', () => {
    const at = (x: number, y: number): string =>
      `  \\begin{textblock*}{1cm}(${x}cm,${y}cm)\n    a\n  \\end{textblock*}`;
    const source = frame([at(1, 1), at(4, 2), at(9, 5)].join('\n'));
    const measurements = measured({
      '0/0': [1, 1, 1, 1],
      '0/1': [4, 2, 2, 1],
      '0/2': [9, 5, 1, 1],
    });
    const places = (operation: SlideOperation): number[][] =>
      (parseDeck(edit(source, [operation], { measurements }).source).slides[0]?.elements ?? []).map(
        (e) => [e.placement?.x ?? NaN, e.placement?.y ?? NaN],
      );
    const elements = ['0/0', '0/1', '0/2'];
    expect(places({ op: 'alignElements', elements, edge: 'right' })).toEqual([
      [9, 1],
      [8, 2],
      [9, 5],
    ]);
    expect(places({ op: 'distributeElements', elements, axis: 'horizontal' })).toEqual([
      [1, 1],
      [4.5, 2],
      [9, 5],
    ]);
    expect(
      places({ op: 'alignElements', elements: ['0/0'], edge: 'middle', to: 'slide' })[0],
    ).toEqual([1, 4.3]);
  });
});

describe('text', () => {
  it('sets a text, an item, a cell and a title page', () => {
    expect(body('  old % c\n  text', { op: 'setText', element: '0/0', text: 'new' })).toBe('  new');
    const list = '  \\begin{itemize}\n    \\item\n    \\item<2-> b % keep\n  \\end{itemize}';
    expect(
      body(
        list,
        { op: 'setText', element: '0/0', part: 0, text: 'a' },
        { op: 'setText', element: '0/0', part: 1, text: '<c' },
      ),
    ).toContain('\\item a\n    \\item<2-> {}<c');
    expect(
      body('  \\begin{tabular}{ll}\n    a & b \\\\\n  \\end{tabular}', {
        op: 'setText',
        element: '0/0',
        part: 1,
        text: 'c',
      }),
    ).toContain('a & c \\\\');
    const out = run(frame('  \\titlepage'), {
      op: 'setText',
      element: '0/0',
      part: 2,
      text: 'Ada',
    });
    expect(out).toContain('\\author{Ada}\n\\begin{document}');
  });

  it('formats a whole text and takes the format off again', () => {
    const bold = body('  Some text', {
      op: 'formatText',
      element: '0/0',
      bold: true,
      size: 'Large',
    });
    expect(bold).toBe('  \\relax{\\Large \\textbf{Some text}\\par}');
    expect(body(bold, { op: 'formatText', element: '0/0', bold: false, size: null })).toBe(
      '  \\relax Some text',
    );
    expect(body('  a', { op: 'formatText', element: '0/0', color: '#0a3d62' })).toBe(
      '  \\textcolor[HTML]{0A3D62}{a}',
    );
  });

  it('formats a range and refuses one that cuts a command', () => {
    const source = frame('  one \\emph{two} three');
    const range = (text: string): { from: number; to: number } => {
      const from = source.indexOf(text);
      return { from, to: from + text.length };
    };
    expect(run(source, { op: 'formatRange', range: range('one'), italic: true })).toContain(
      '\\textit{one} \\emph',
    );
    for (const text of ['ph{two}', '{two', '\\em']) {
      expect(() => run(source, { op: 'formatRange', range: range(text), bold: true })).toThrow(
        SlideEditRefused,
      );
    }
  });

  it('inserts a value and loads acadus', () => {
    const out = run(frame('  It is good.'), {
      op: 'insertValue',
      id: 'acc',
      element: '0/0',
      at: 6,
    });
    expect(out).toContain('It is \\acadusvalue{acc}good.');
    expect(out).toContain('\\usepackage{acadus}');
  });

  it('loads acadus only when the preamble does not define the macro', () => {
    const value: SlideOperation = { op: 'insertValue', id: 'acc', element: '0/0' };
    const loads = (line: string): boolean =>
      run(doc('\\begin{frame}\n  Text\n\\end{frame}', `${HEAD}${line}\n`), value).includes(
        '\\usepackage{acadus}',
      );
    // The generated file holds `\\csname acadus@acc\\endcsname` and the like, without the macro that reads them.
    expect(loads('\\input{acadus-values}')).toBe(true);
    expect(loads('% \\newcommand{\\acadusvalue}[1]{}')).toBe(true);
    for (const line of [
      '\\newcommand{\\acadusvalue}[1]{\\csname acadus@#1\\endcsname}',
      '\\providecommand\\acadusvalue[1]{#1}',
      '\\def\\acadusvalue#1{#1}',
      '\\NewDocumentCommand{\\acadusvalue}{m}{#1}',
      '\\usepackage{acadus-values}',
    ]) {
      expect(loads(line), line).toBe(false);
    }
  });
});

describe('lists', () => {
  const list = [
    '  \\begin{itemize}',
    '    \\item a',
    '    \\item b',
    '    \\item c',
    '  \\end{itemize}',
  ].join('\n');
  const shape = (source: string): string =>
    (findElement(parseDeck(frame(source)), '0/0')?.items ?? [])
      .map((item) => {
        const text = frame(source).slice(item.textRange.from, item.textRange.to);
        return `${item.level}${text}`;
      })
      .join(' ');

  it('adds and removes', () => {
    expect(shape(body(list, { op: 'addItem', element: '0/0', text: 'd' }))).toBe('0a 0b 0c 0d');
    expect(shape(body(list, { op: 'addItem', element: '0/0', text: 'd', after: 0 }))).toBe(
      '0a 0d 0b 0c',
    );
    expect(shape(body(list, { op: 'addItem', element: '0/0', text: 'd', after: -1 }))).toBe(
      '0d 0a 0b 0c',
    );
    expect(
      shape(body(list, { op: 'addItem', element: '0/0', text: 'd', after: 0, nested: true })),
    ).toBe('0a 1d 0b 0c');
    expect(body(list, { op: 'removeItem', element: '0/0', item: 1 })).toBe(
      list.replace('    \\item b\n', ''),
    );
  });

  it('indents, outdents and moves', () => {
    const one = body(list, { op: 'indentItem', element: '0/0', item: 1 });
    expect(shape(one)).toBe('0a 1b 0c');
    const two = body(one, { op: 'indentItem', element: '0/0', item: 2 });
    expect(shape(two)).toBe('0a 1b 1c');
    expect(shape(body(two, { op: 'outdentItem', element: '0/0', item: 1 }))).toBe('0a 0b 1c');
    expect(shape(body(two, { op: 'outdentItem', element: '0/0', item: 2 }))).toBe('0a 1b 0c');
    expect(body(one, { op: 'outdentItem', element: '0/0', item: 1 })).toBe(list);
    expect(shape(body(two, { op: 'moveItem', element: '0/0', item: 1, to: 'down' }))).toBe(
      '0a 1c 1b',
    );
    expect(() => body(list, { op: 'indentItem', element: '0/0', item: 0 })).toThrow('first item');
    expect(() => body(list, { op: 'outdentItem', element: '0/0', item: 0 })).toThrow('first level');
  });

  it('refuses to take an item out of its overlay command', () => {
    const held = '  \\begin{itemize}\n    \\item a\n    \\uncover<2->{\\item b}\n  \\end{itemize}';
    expect(() => body(held, { op: 'indentItem', element: '0/0', item: 1 })).toThrow('overlay');
    expect(body(held, { op: 'removeItem', element: '0/0', item: 1 })).not.toContain('uncover');
  });
});

describe('steps', () => {
  const steps = (inside: string): unknown => findElement(parseDeck(frame(inside)), '0/0')?.steps;

  it('sets, changes and removes them for each kind', () => {
    for (const inside of [
      '  Text',
      '  \\includegraphics{a}',
      '  \\begin{itemize}\n    \\item a\n  \\end{itemize}',
      '  \\begin{block}{T}\n    a\n  \\end{block}',
      '  \\begin{textblock*}{3cm}(1cm,2cm)\n    Hi\n  \\end{textblock*}',
      '  \\[ x \\]',
    ]) {
      const set = body(inside, { op: 'setSteps', element: '0/0', steps: [{ from: 2 }] });
      expect(steps(set), set).toEqual([{ from: 2 }]);
      const changed = body(set, { op: 'setSteps', element: '0/0', steps: '1,3-4' });
      expect(steps(changed)).toEqual([
        { from: 1, to: 1 },
        { from: 3, to: 4 },
      ]);
      expect(body(changed, { op: 'setSteps', element: '0/0', steps: [] })).toBe(inside);
    }
  });

  it('sets those of an item, also against the default of its list', () => {
    const list = '  \\begin{itemize}[<+->]\n    \\item a\n    \\item b\n  \\end{itemize}';
    const items = (inside: string): unknown =>
      findElement(parseDeck(frame(inside)), '0/0')?.items?.map((item) => item.steps);
    const free = body(list, { op: 'setSteps', element: '0/0', item: 1, steps: [] });
    expect(items(free)).toEqual([[], []]);
    expect(items(body(list, { op: 'setSteps', element: '0/0', item: 0, steps: '3' }))).toEqual([
      [{ from: 3, to: 3 }],
      [],
    ]);
    expect(body(list, { op: 'setOneByOne', element: '0/0', on: false })).toBe(
      list.replace('[<+->]', ''),
    );
    expect(() => body(list, { op: 'setSteps', element: '0/0', item: 7, steps: '3' })).toThrow(
      'no item 7',
    );
  });
});

describe('the preamble', () => {
  it('sets the theme, the aspect ratio and the metadata', () => {
    const out = run(
      frame('x'),
      { op: 'setTheme', theme: 'Madrid', colorTheme: 'dove' },
      { op: 'setAspectRatio', ratio: '169' },
      { op: 'setMetadata', field: 'title', text: 'Talk' },
    );
    expect(out).toContain('\\documentclass[aspectratio=169]{beamer}');
    expect(out).toContain('\\usetheme{Madrid}\n\\usecolortheme{dove}\n');
    const deck = parseDeck(out);
    expect(deck).toMatchObject({ widthCm: 16, metadata: { title: { text: 'Talk' } } });
    const next = run(
      out,
      { op: 'setTheme', theme: 'default', colorTheme: null },
      { op: 'setAspectRatio', ratio: '43' },
    );
    expect(parseDeck(next).theme).toEqual({ theme: 'default' });
    expect(next).toContain('[aspectratio=43]');
  });

  it('changes only what it names', () => {
    const source = doc(
      '\\begin{frame}\nx\n\\end{frame}',
      '\\documentclass[11pt]{beamer}\n% \\usetheme{Old}\n\\usetheme[a=b]{Berlin} % why\n',
    );
    expect(run(source, { op: 'setTheme', theme: 'Madrid' })).toBe(
      source.replace('[a=b]{Berlin}', '{Madrid}'),
    );
  });
});

describe('the fixtures', () => {
  it('can take each operation on each element without breaking the deck', () => {
    for (const name of ['tour', 'awkward']) {
      const source = readFileSync(new URL(`fixtures/${name}.tex`, import.meta.url), 'utf8');
      const deck = parseDeck(source);
      const count = deck.slides.length;
      let done = 0;
      const ids = deck.slides.flatMap((slide) => slide.elements.map((element) => element.id));
      for (const id of ids) {
        const operations: SlideOperation[] = [
          { op: 'deleteElements', elements: [id] },
          { op: 'duplicateElements', elements: [id] },
          { op: 'setSteps', element: id, steps: '2-' },
          { op: 'reorderElement', element: id, to: 'front' },
          { op: 'formatText', element: id, bold: true },
          { op: 'addItem', element: id, text: 'new' },
          { op: 'removeItem', element: id, item: 1 },
          { op: 'indentItem', element: id, item: 1 },
          { op: 'moveItem', element: id, item: 0, to: 'down' },
          { op: 'setText', element: id, text: 'new', part: 0 },
        ];
        for (const operation of operations) {
          let result: SlideEdit;
          try {
            result = edit(source, [operation]);
          } catch (error) {
            expect(error, `${id} ${operation.op}`).toBeInstanceOf(SlideEditRefused);
            continue;
          }
          done++;
          const after = parseDeck(result.source);
          expect(after.slides.length, `${id} ${operation.op}`).toBe(count);
          const index = Number(id.split('/')[0]);
          for (const slide of after.slides) {
            if (slide.index === index) continue;
            const before = deck.slides[slide.index]?.range;
            expect(result.source.slice(slide.range.from, slide.range.to)).toBe(
              source.slice(before?.from, before?.to),
            );
          }
        }
      }
      expect(done).toBeGreaterThan(50);
    }
  });
});
