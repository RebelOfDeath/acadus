import { afterAll, describe, expect, it } from 'vitest';
import { applyOperations, type SlideOperation } from '../src';
import { hasFile, hasProgram, Workdir } from './tex';

const TABLES = [
  '\\begin{tabular}{@{}lr>{\\bfseries}c@{}}\n\\toprule\nName & Score & Rank \\\\\n\\midrule\nA & 1 & 1 \\\\ % first\nB & 2 & 2 \\\\[2pt]\n\\bottomrule\n\\end{tabular}',
  '\\begin{tabular}{|l|p{2cm}|r|}\n\\hline\na & b & c \\\\ \\hline\nd & e & f \\\\ \\hline\n\\end{tabular}',
  '\\begin{tabular}{l*{3}{c}}\n\\toprule\n& \\multicolumn{2}{c}{Both} & \\\\\n\\cmidrule(lr){2-3}\nx & 1 & 2 & 3 \\\\\n\\multirow{2}{*}{y} & 4 & 5 & 6 \\\\\n& 7 & 8 & 9\\\\\n\\bottomrule\n\\end{tabular}',
];
const EDITS: SlideOperation[] = [
  { op: 'insertRow', element: '0/0', row: 1, cells: ['[1]', '*'] },
  { op: 'insertRow', element: '0/0' },
  { op: 'deleteRow', element: '0/0', row: 0 },
  { op: 'moveRow', element: '0/0', row: 0, to: 1 },
  { op: 'insertColumn', element: '0/0', column: 2 },
  { op: 'insertColumn', element: '0/0', align: 'center', cells: ['x'] },
  { op: 'deleteColumn', element: '0/0', column: 1 },
  { op: 'moveColumn', element: '0/0', column: 0, to: 0 },
  { op: 'alignColumn', element: '0/0', column: 1, align: 'right' },
];

const work = new Workdir();
afterAll(() => work.dispose());

describe.skipIf(!hasProgram('pdflatex') || !hasFile('multirow.sty') || !hasFile('booktabs.sty'))(
  'edited tables',
  () => {
    it('compile', { timeout: 120_000 }, () => {
      const frames = TABLES.flatMap((table) =>
        EDITS.map((edit) => {
          const { source } = applyOperations(
            `\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{T}\n${table}\n\\end{frame}\n\\end{document}\n`,
            [edit],
          );
          return source.slice(source.indexOf('\\begin{frame}'), source.indexOf('\\end{document}'));
        }),
      );
      work.compile(
        'pdflatex',
        'tables',
        `\\documentclass{beamer}\n\\usepackage{booktabs,multirow,array}\n\\begin{document}\n${frames.join('')}\\end{document}\n`,
      );
      expect(frames).toHaveLength(27);
    });
  },
);
