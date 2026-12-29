import { describe, expect, it } from 'vitest';
import { applyOperations, SlideEditRefused, type SlideOperation } from '../src';

const HEAD =
  '\\documentclass{beamer}\n\\usepackage{booktabs}\n\\begin{document}\n\\begin{frame}{T}\n';
const TAIL = '\n\\end{frame}\n\\end{document}\n';

type Given = SlideOperation extends infer O
  ? O extends { element: string }
    ? Omit<O, 'element'>
    : never
  : never;

/** The table after some operations on it. */
function edited(table: string, ...operations: Given[]): string {
  const { source } = applyOperations(
    HEAD + table + TAIL,
    operations.map((operation) => ({ element: '0/0', ...operation })),
  );
  expect(source.endsWith(TAIL)).toBe(true);
  return source.slice(source.indexOf('{T}\n') + 4, -TAIL.length);
}
const refused = (table: string, operation: Given): string => {
  try {
    edited(table, operation);
  } catch (error) {
    if (error instanceof SlideEditRefused) return error.message;
    throw error;
  }
  return '';
};
const lines = (...text: string[]): string => text.join('\n');

const BOOK = lines(
  '  \\begin{tabular}{@{}lr>{\\bfseries}c@{}}',
  '    \\toprule',
  '    Name   & Score  & % the best',
  '      Rank \\\\',
  '    \\midrule',
  '    % old & 1 & 2 \\\\',
  '    A \\& B & {1 & 2} & 1 \\\\ % first',
  '    C      & 3       & 2 \\\\[2pt]',
  '    \\bottomrule',
  '  \\end{tabular}',
);
const GRID = lines(
  '  \\begin{tabular}{|l|c|r|}',
  '    \\hline',
  '    a & b & c \\\\ \\hline',
  '    d & e & f \\\\ \\hline',
  '    g & h & i \\\\ \\hline',
  '  \\end{tabular}',
);
const MERGED = lines(
  '  \\begin{tabular}{l*{3}{c}}',
  '    \\toprule',
  '    & \\multicolumn{2}{c}{Both} & \\\\',
  '    \\cmidrule(lr){2-3}',
  '    x & 1 & 2 & 3 \\\\',
  '    \\multirow{2}{*}{y} & 4 & 5 & 6 \\\\',
  '    & 7 & 8 & 9 \\\\',
  '    \\bottomrule',
  '  \\end{tabular}',
);

describe('rows of a table', () => {
  it('are added between the others, below the rules', () => {
    expect(edited(BOOK, { op: 'insertRow', row: 1, cells: ['N', '[1]'] })).toBe(
      BOOK.replace('    % old', '    N & [1] & \\\\\n    % old'),
    );
    expect(edited(BOOK, { op: 'insertRow' })).toBe(
      BOOK.replace('\\\\[2pt]', '\\\\[2pt]\n    &  & \\\\'),
    );
    expect(edited(BOOK, { op: 'insertRow', row: 2, cells: ['[x]'] })).toContain(
      '\\\\ % first\n    {}[x] &  & \\\\\n    C      &',
    );
  });

  it('get a line in a table with a line around every row', () => {
    expect(edited(GRID, { op: 'insertRow', row: 1, cells: ['x'] })).toBe(
      GRID.replace('    d', '    x &  & \\\\ \\hline\n    d'),
    );
    expect(edited(GRID, { op: 'insertRow', cells: ['x', 'y', 'z'] })).toBe(
      GRID.replace('i \\\\', 'i \\\\ \\hline\n    x & y & z \\\\'),
    );
  });

  it('are added behind a last row without an end, and on one line', () => {
    const open = lines('\\begin{tabular}{ll}', '  a & b % note', '\\end{tabular}');
    expect(edited(open, { op: 'insertRow', cells: ['c', 'd'] })).toBe(
      lines('\\begin{tabular}{ll}', '  a & b \\\\ % note', '  c & d \\\\', '\\end{tabular}'),
    );
    const short = '\\begin{tabular}{ll} a & b \\\\ c & d \\end{tabular}';
    expect(edited(short, { op: 'insertRow', row: 1 })).toContain('b \\\\ & \\\\ c & d \\end');
    expect(edited(short, { op: 'insertRow', cells: ['e'] })).toContain('c & d \\\\ e & \\\\ \\end');
  });

  it('go with their line and leave one rule where two would meet', () => {
    expect(edited(BOOK, { op: 'deleteRow', row: 1 })).toBe(
      BOOK.replace('    A \\& B & {1 & 2} & 1 \\\\ % first\n', ''),
    );
    expect(edited(BOOK, { op: 'deleteRow', row: 0 })).toBe(
      BOOK.replace(/ {4}Name[^]*\\midrule\n/, ''),
    );
    expect(edited(GRID, { op: 'deleteRow', row: 0 })).toBe(
      GRID.replace('    a & b & c \\\\ \\hline\n', ''),
    );
    expect(edited(GRID, { op: 'deleteRow', row: 2 })).toBe(
      GRID.replace('    g & h & i \\\\ \\hline\n', ''),
    );
    const two = BOOK.replace('    C      & 3       & 2 \\\\[2pt]\n', '');
    expect(edited(two, { op: 'deleteRow', row: 1 })).toBe(
      two.replace('    \\midrule\n', '').replace('    A \\& B & {1 & 2} & 1 \\\\ % first\n', ''),
    );
  });

  it('move with their comments while the rules stay', () => {
    expect(edited(BOOK, { op: 'moveRow', row: 1, to: 2 })).toBe(
      lines(
        ...BOOK.split('\n').slice(0, 5),
        '    C      & 3       & 2 \\\\',
        '    % old & 1 & 2 \\\\',
        '    A \\& B & {1 & 2} & 1 \\\\[2pt] % first',
        ...BOOK.split('\n').slice(8),
      ),
    );
    expect(edited(GRID, { op: 'moveRow', row: 2, to: 0 })).toBe(
      GRID.replace(
        /a & b[^]*h & i/,
        'g & h & i \\\\ \\hline\n    a & b & c \\\\ \\hline\n    d & e & f',
      ),
    );
    const open = lines('\\begin{tabular}{l}', '  a \\\\', '  b % note', '\\end{tabular}');
    expect(edited(open, { op: 'moveRow', row: 1, to: 0 })).toBe(
      lines('\\begin{tabular}{l}', '  b \\\\ % note', '  a', '\\end{tabular}'),
    );
  });

  it('come back when an edit is undone by its opposite', () => {
    for (const table of [BOOK, GRID]) {
      const back = edited(
        table,
        { op: 'moveRow', row: 0, to: 2 },
        { op: 'moveRow', row: 2, to: 0 },
      );
      expect(back).toBe(table);
    }
  });

  it('are refused inside merged cells', () => {
    for (const operation of [
      { op: 'insertRow', row: 3 },
      { op: 'deleteRow', row: 2 },
      { op: 'deleteRow', row: 3 },
      { op: 'moveRow', row: 1, to: 2 },
      { op: 'moveRow', row: 3, to: 0 },
    ] as const) {
      expect(refused(MERGED, operation)).toContain('merged cell');
    }
    expect(edited(MERGED, { op: 'insertRow', row: 2 })).toContain(
      '    &  &  & \\\\\n    \\multirow',
    );
  });
});

describe('columns of a table', () => {
  it('are added like the one before', () => {
    expect(edited(BOOK, { op: 'insertColumn', column: 1, cells: ['New', 'n'] })).toBe(
      BOOK.replace('{@{}lr', '{@{}llr')
        .replace('& Score', '& New & Score')
        .replace('& {1', '& n & {1')
        .replace('C      & 3', 'C      & & 3'),
    );
    expect(edited(BOOK, { op: 'insertColumn', align: 'right', cells: ['Z'] })).toBe(
      BOOK.replace('c@{}}', 'cr@{}}')
        .replace('Rank \\\\', 'Rank & Z \\\\')
        .replace('& 1 \\\\ %', '& 1 & \\\\ %')
        .replace('& 2 \\\\[', '& 2 & \\\\['),
    );
  });

  it('get a line in a table with a line around every column', () => {
    const cells = ['1', '2', '3'];
    expect(edited(GRID, { op: 'insertColumn', column: 0, cells })).toContain('{|l|l|c|r|}');
    expect(edited(GRID, { op: 'insertColumn', cells, align: 'center' })).toBe(
      GRID.replace('r|}', 'r|c|}')
        .replace('c \\', 'c & 1 \\')
        .replace('f \\', 'f & 2 \\')
        .replace('i \\', 'i & 3 \\'),
    );
  });

  it('widen and narrow what covers them', () => {
    expect(edited(MERGED, { op: 'insertColumn', column: 2 })).toBe(
      MERGED.replace('l*{3}{c}', 'lcccc')
        .replace('{2}{c}', '{3}{c}')
        .replace('2-3', '2-4')
        .replace('& 2 ', '& & 2 ')
        .replace('& 5 ', '& & 5 ')
        .replace('& 8 ', '& & 8 '),
    );
    expect(edited(MERGED, { op: 'deleteColumn', column: 1 })).toBe(
      MERGED.replace('l*{3}{c}', 'lcc')
        .replace('{2}{c}', '{1}{c}')
        .replace('2-3', '2-2')
        .replace('& 1 ', '')
        .replace('& 4 ', '')
        .replace('& 7 ', ''),
    );
    expect(refused(MERGED, { op: 'insertColumn', column: 2, cells: ['x'] })).toContain('row 0');
  });

  it('go with one of the lines beside them', () => {
    expect(edited(GRID, { op: 'deleteColumn', column: 1 })).toBe(
      GRID.replace('|c', '').replace('& b ', '').replace('& e ', '').replace('& h ', ''),
    );
    expect(edited(GRID, { op: 'deleteColumn', column: 2 })).toContain('{|l|c|}');
    expect(edited(GRID, { op: 'deleteColumn', column: 0 })).toBe(
      GRID.replace('|l', '').replace('a & ', '').replace('d & ', '').replace('g & ', ''),
    );
    const one = '\\begin{tabular}{ll|c} a & b & c \\end{tabular}';
    expect(edited(one, { op: 'deleteColumn', column: 1 })).toContain('{l|c} a & c \\');
    expect(edited(one, { op: 'deleteColumn', column: 0 })).toContain('{l|c} b & c \\');
    const under = GRID.replace('d &', '\\cline{2-2} d &');
    expect(edited(under, { op: 'deleteColumn', column: 1 })).not.toContain('cline');
  });

  it('move with their type', () => {
    expect(edited(BOOK, { op: 'moveColumn', column: 2, to: 0 })).toBe(
      BOOK.replace('lr>{\\bfseries}c', '>{\\bfseries}clr')
        .replace(
          'Name   & Score  & % the best\n      Rank',
          '% the best\n      Rank   & Name  & Score',
        )
        .replace('A \\& B & {1 & 2} & 1', '1 & A \\& B & {1 & 2}')
        .replace('C      & 3       & 2', '2      & C       & 3'),
    );
    for (const table of [GRID, BOOK]) {
      const back = edited(
        table,
        { op: 'moveColumn', column: 0, to: 2 },
        { op: 'moveColumn', column: 2, to: 0 },
      );
      expect(back).toBe(table);
    }
    expect(edited(MERGED, { op: 'moveColumn', column: 1, to: 2 })).toContain('x & 2 & 1 & 3');
    expect(refused(MERGED, { op: 'moveColumn', column: 2, to: 3 })).toContain('merged cell');
  });

  it('are aligned in the specification', () => {
    const align = (spec: string, column: number): string =>
      edited(`\\begin{tabular}{${spec}} a & b \\end{tabular}`, {
        op: 'alignColumn',
        column,
        align: 'right',
      });
    expect(align('l|c', 1)).toContain('{l|r}');
    expect(align('*{2}{c}', 1)).toContain('{cr}');
    expect(align('lw{c}{2cm}', 1)).toContain('{lw{r}{2cm}}');
    expect(align('>{\\small\\centering\\arraybackslash}p{2cm}l', 0)).toContain(
      '{>{\\small\\raggedleft\\arraybackslash}p{2cm}l}',
    );
    const { source } = applyOperations(
      `${HEAD}\\begin{tabular}{p{2cm}l} a & b \\end{tabular}${TAIL}`,
      [{ op: 'alignColumn', element: '0/0', column: 0, align: 'center' }],
    );
    expect(source).toContain('{>{\\centering\\arraybackslash}p{2cm}l}');
    expect(source).toContain('\\usepackage{array}');
  });
});

describe('an operation on a table', () => {
  it('sees the table as the one before left it', () => {
    expect(
      edited(
        GRID,
        { op: 'deleteRow', row: 0 },
        { op: 'deleteRow', row: 0 },
        { op: 'deleteColumn', column: 0 },
      ),
    ).toContain('{|c|r|}\n    \\hline\n    h & i \\\\ \\hline\n');
  });

  it('is refused in plain words when it is unclear', () => {
    const own = '\\begin{tabular}{lY} a & b \\end{tabular}';
    expect(refused(own, { op: 'deleteColumn', column: 0 })).toBe(
      'The column type Y is not known. Change the source of the table.',
    );
    expect(refused(GRID, { op: 'deleteRow', row: 3 })).toBe(
      'There is no row 3. They go from 0 to 2.',
    );
    expect(refused(GRID, { op: 'insertRow', cells: ['a & b'] })).toContain('cannot hold &');
    expect(refused(GRID, { op: 'insertRow', cells: ['1', '2', '3', '4'] })).toContain('3 columns');
    expect(refused(GRID, { op: 'insertRow', cells: 'a' } as never)).toContain('list of texts');
    expect(refused(GRID, { op: 'alignColumn', column: 0, align: 'top' } as never)).toContain(
      'left, center',
    );
    expect(refused('Text', { op: 'insertRow' })).toBe('A text element has no rows and columns.');
    expect(refused('\\begin{tabular}{l} a \\end{tabular}', { op: 'deleteRow', row: 0 })).toContain(
      'last row',
    );
    expect(
      refused('\\begin{tabular}{l} a \\end{tabular}', { op: 'deleteColumn', column: 0 }),
    ).toContain('last column');
  });
});
