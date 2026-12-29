import { describe, expect, it } from 'vitest';
import {
  applyOperations,
  type EditContext,
  emptySections,
  type Measurements,
  parseDeck,
  type SlideOperation,
} from '../src';

const HEAD = '\\documentclass{beamer}\n\\usepackage{tikz}\n\\begin{document}\n\n';
const END = '\n\n\\end{document}\n';
const frame = (name: string): string => `\\begin{frame}{${name}}\n  ${name}\n\\end{frame}`;
const DECK = [
  frame('Zero'),
  '% one',
  '\\section[S]{One}',
  '',
  frame('A'),
  '',
  frame('B'),
  '',
  '\\section{Two}',
  frame('C'),
  '\\note{For C}',
  '',
  '%%% three %%%',
  '\\section*{Three}',
  '',
  frame('D'),
].join('\n');

const edited = (body: string, ...operations: SlideOperation[]): string =>
  applyOperations(HEAD + body + END, operations).source.slice(HEAD.length, -END.length);

describe('sections', () => {
  it('are renamed without their old short title', () => {
    expect(
      edited(
        DECK,
        { op: 'renameSection', section: 0, title: 'First' },
        { op: 'renameSection', section: 2, title: 'Last' },
      ),
    ).toBe(DECK.replace('[S]{One}', '{First}').replace('{Three}', '{Last}'));
  });

  it('are deleted without their slides', () => {
    const source = edited(DECK, { op: 'deleteSection', section: 1 });
    expect(source).toBe(DECK.replace('\\section{Two}\n', ''));
    expect(() => edited(DECK, { op: 'deleteSection', section: 3 })).toThrow('go from 0 to 2');
  });

  it('move with their slides, notes and comments', () => {
    const [zero, one, two, three] = [
      DECK.slice(0, DECK.indexOf('% one')),
      DECK.slice(DECK.indexOf('% one'), DECK.indexOf('\n\n\\section{Two}')),
      DECK.slice(DECK.indexOf('\\section{Two}'), DECK.indexOf('\n\n%%%')),
      DECK.slice(DECK.indexOf('%%%')),
    ];
    expect(edited(DECK, { op: 'moveSection', section: 0, to: 2 })).toBe(
      `${zero}${two}\n\n${three}\n\n${one}`,
    );
    expect(edited(DECK, { op: 'moveSection', section: 2, to: 1 })).toBe(
      `${zero}${one}\n\n${three}\n\n${two}`,
    );
    expect(
      edited(
        DECK,
        { op: 'moveSection', section: 0, to: 1 },
        { op: 'setTitle', slide: 3, text: 'Still C' },
        { op: 'moveSection', section: 0, to: 0 },
      ),
    ).toBe(DECK.replace('{frame}{C}', '{frame}{Still C}'));
  });

  it('move alone to before another slide', () => {
    const source = edited(DECK, { op: 'moveSection', section: 1, slide: 2 });
    expect(parseDeck(HEAD + source + END).sections.map((s) => s.beforeSlide)).toEqual([1, 2, 4]);
    expect(source.length).toBeGreaterThan(DECK.length - 1);
    expect(() => edited(DECK, { op: 'moveSection', section: 1 })).toThrow('Say where');
    const appendix = DECK.replace('%%% three', '\\appendix\n%%% three');
    expect(() => edited(appendix, { op: 'moveSection', section: 1, to: 2 })).toThrow('appendix');
  });

  it('are empty when no slide is left, and go only when that is asked for', () => {
    const slides = [3, 4];
    const kept = HEAD + edited(DECK, { op: 'deleteSlides', slides }) + END;
    expect(emptySections(kept, parseDeck(kept))).toEqual([1, 2]);
    const gone = edited(DECK, { op: 'deleteSlides', slides, emptySections: true });
    expect(gone).not.toContain('Two');
    expect(gone).not.toContain('Three');
    expect(gone).toContain('One');
    // One that was empty before stays.
    const before = `\\section{Old}\n\n\\section{Next}\n\n${DECK}`;
    const next = edited(before, { op: 'deleteSlides', slides: [0], emptySections: true });
    expect(next).toContain('{Old}');
    expect(next).not.toContain('{Next}');
    const again = `${HEAD}\\section{A}\n\\againframe{x}\n\\section{B}\n\\input{more}${END}`;
    expect(emptySections(again, parseDeck(again))).toEqual([]);
  });
});

describe('TikZ libraries', () => {
  const added = (picture: string): string[] => {
    const { source } = applyOperations(HEAD + frame('A') + END, [
      { op: 'insertElement', slide: 0, element: { kind: 'tikz', source: picture } },
    ]);
    return /\\usetikzlibrary\{(.*)\}/.exec(source)?.[1]?.split(',') ?? [];
  };

  it('are loaded when the source of a picture shows that it needs them', () => {
    for (const [picture, libraries] of [
      ['\\node[right=1cm of a] {};', ['positioning']],
      ['\\node[draw, below left=of a.south] {};', ['positioning']],
      ['\\draw ($(a)!0.5!(b)$) -- (b);', ['calc']],
      ['\\draw[-{Stealth[length=2mm]}] (0,0) -- (1,0);', ['arrows.meta']],
      ['\\draw[thick, ->, >=Latex] (0,0) -- (1,0);', ['arrows.meta']],
      ['\\node[draw, diamond, aspect=2] {};', ['shapes.geometric']],
      ['\\tikzset{x/.style={rounded rectangle}}', ['shapes.misc']],
      ['\\node[cloud, draw] {};', ['shapes.symbols']],
      ['\\node[fit=(a)(b)] {};', ['fit']],
      ['\\begin{scope}[on background layer]\\end{scope}', ['backgrounds']],
      [
        '\\draw[decorate, decoration={brace, amplitude=3pt}] (0,0) -- (1,0);',
        ['decorations.pathreplacing'],
      ],
      ['\\draw[decorate, decoration=snake] (0,0) -- (1,0);', ['decorations.pathmorphing']],
      ['\\draw (0,0) ellipse (1 and 2);', []],
      ['\\node[right] {A diamond, a cloud, a star}; \\draw[->, right=2mm] (0,0) -- (1,0);', []],
      ['\\node {A formula ($x + y$) % right=1cm of a\n};', []],
    ] as const) {
      expect(added(picture), picture).toEqual(libraries);
    }
  });

  it('are loaded once, on a line of their own', () => {
    const known = HEAD.replace('{tikz}\n', '{tikz}\n\\usetikzlibrary{shapes, calc}\n');
    const { source } = applyOperations(known + frame('A') + END, [
      {
        op: 'insertElement',
        slide: 0,
        element: { kind: 'tikz', source: '\\node[diamond, right=of a] at ($(a)$) {};' },
      },
      { op: 'addTikzLibraries', libraries: ['calc', 'mindmap'] },
    ]);
    expect(source).toContain(
      '\\usetikzlibrary{shapes, calc}\n\\usetikzlibrary{mindmap}\n\\usetikzlibrary{positioning}\n',
    );
    expect(() =>
      applyOperations(known + END, [{ op: 'addTikzLibraries', libraries: ['a}b'] }]),
    ).toThrow('not the name');
    const bare = applyOperations('\\documentclass{beamer}\n\\begin{document}\n\\end{document}\n', [
      { op: 'addTikzLibraries', libraries: ['fit'] },
    ]).source;
    expect(bare).toContain('\\usepackage{tikz}\n\\usetikzlibrary{fit}\n');
  });

  it('and packages go behind the part of the preamble that a template owns', () => {
    const theme = '% acadus:theme begin x\n\\usepackage{helvet}\n% acadus:theme end\n';
    const { source } = applyOperations(
      `\\documentclass{beamer}\n${theme}\\title{T}\n\\begin{document}\n${frame('A')}${END}`,
      [{ op: 'insertElement', slide: 0, element: { kind: 'tikz', source: '\\node[fit=(a)] {};' } }],
    );
    expect(source).toContain(
      `${theme}\\usetikzlibrary{fit}\n`.replace('\\usetikz', '\\usepackage{tikz}\n\\usetikz'),
    );
  });

  it('are named for a part whose preamble is in another file', () => {
    const context: EditContext = { preamble: '\\documentclass{beamer}\\usepackage{tikz}' };
    expect(() =>
      applyOperations(
        frame('A'),
        [
          {
            op: 'insertElement',
            slide: 0,
            element: { kind: 'tikz', source: '\\node[fit=(a)] {};' },
          },
        ],
        context,
      ),
    ).toThrow('needs this line first: \\usetikzlibrary{fit}');
  });
});

describe('columns', () => {
  const COLUMNS = `\\begin{frame}{T}
  Above

  \\begin{columns}[T]
    \\begin{column}{0.5\\textwidth}
      % the list
      \\begin{itemize}
        \\item a
      \\end{itemize}
    \\end{column}
    \\hfill
    \\begin{column}{0.4\\textwidth}
      \\centering
      \\includegraphics[width=\\textwidth]{a}
    \\end{column}
  \\end{columns}
\\end{frame}`;
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  const measurements: Measurements = {
    widthCm: 16,
    heightCm: 9,
    pages: [
      {
        page: 0,
        slide: 0,
        step: 1,
        boxes: {
          '0/0': box(1, 2, 14, 0.4),
          '0/1': box(1, 3, 14, 3),
          '0/1.0': box(1, 3, 7, 1),
          '0/1.0.0': box(1, 3, 7, 1),
          '0/1.1': box(9, 3, 6, 3),
          '0/1.1.0': box(9.5, 3, 5, 3),
        },
        texts: [],
      },
    ],
  };
  const apply = (body: string, ...operations: SlideOperation[]): string =>
    applyOperations(HEAD + body + END, operations, { measurements }).source.slice(0, -END.length);

  it('are replaced by what is in them, in its place', () => {
    const source = apply(
      COLUMNS,
      { op: 'takeOut', element: '0/1.1.0' },
      { op: 'moveElements', elements: ['0/1.1.0'], by: { x: 1, y: 0 } },
    );
    expect(source.slice(source.indexOf('\\begin{frame}'))).toBe(`\\begin{frame}{T}
  \\begin{textblock*}{14cm}(1cm,2cm)
  Above
  \\end{textblock*}

  % the list
  \\begin{textblock*}{7cm}(1cm,3cm)
    \\begin{itemize}
      \\item a
    \\end{itemize}
  \\end{textblock*}
  \\begin{textblock*}{5cm}(10.5cm,3cm)
    \\includegraphics[width=5cm]{a}
  \\end{textblock*}
\\end{frame}`);
  });

  it('are taken out of the block that places them, and go along with a move of it', () => {
    const take: SlideOperation = { op: 'takeOut', element: '0/1.1.0' };
    const by = { x: 0.5, y: 0.25 };
    expect(apply(COLUMNS, { op: 'placeSlide', slide: 0 }, take)).toBe(apply(COLUMNS, take));
    const moved = apply(COLUMNS, { op: 'moveElements', elements: ['0/1'], by }, take, {
      op: 'moveElements',
      elements: ['0/1.0.0'],
      by: { x: 0, y: 1 },
    });
    expect(moved.match(/textblock\*\}\{.*\)/g)).toEqual([
      'textblock*}{14cm}(1cm,2cm)',
      'textblock*}{7cm}(1.5cm,4.25cm)',
      'textblock*}{5cm}(10cm,3.25cm)',
    ]);
    expect(moved).not.toContain('column');
  });

  it('are named by an element that cannot move', () => {
    const move = (element: string): SlideOperation => ({
      op: 'moveElements',
      elements: [element],
      by: { x: 1, y: 0 },
    });
    expect(() => apply(COLUMNS, move('0/1.0.0'))).toThrow(
      'Element 0/1.0.0 is inside columns. Move 0/1, which holds it, or use takeOut first.',
    );
    expect(() => apply(COLUMNS, { op: 'takeOut', element: '0/0' })).toThrow('not inside columns');
    expect(() =>
      apply(COLUMNS.replace('% the list', '\\pause'), { op: 'takeOut', element: '0/1.0.0' }),
    ).toThrow('\\pause');
    expect(() =>
      applyOperations(HEAD + COLUMNS + END, [{ op: 'takeOut', element: '0/1.0.0' }]),
    ).toThrow('compiled');
  });

  it('change places', () => {
    const forward = apply(COLUMNS, { op: 'reorderElement', element: '0/1.0', to: 'forward' });
    expect(forward.indexOf('includegraphics')).toBeLessThan(forward.indexOf('itemize'));
    expect(parseDeck(forward + END).slides[0]?.elements[1]?.children).toHaveLength(2);
    const short = `\\begin{frame}\n  \\begin{columns}\n    \\column{3cm}\n    A\n    \\column{4cm}\n    B\n  \\end{columns}\n\\end{frame}`;
    const back = apply(short, { op: 'reorderElement', element: '0/0.1', to: 'back' });
    expect(
      parseDeck(back + END).slides[0]?.elements[0]?.children?.map((c) => c.columnWidth),
    ).toEqual(['4cm', '3cm']);
  });
});
