import { expect, it } from 'vitest';
import { applyOperations } from '../src';

const deck = (body: string) =>
  `\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{T}\n  ${body}\n\\end{frame}\n\\end{document}\n`;
const set = (body: string, source: string) =>
  applyOperations(deck(body), [{ op: 'setSource', element: '0/0', source }]).source;
const TIKZ = '\\begin{tikzpicture}\n  \\draw (0,0) -- (1,0);\n\\end{tikzpicture}';

it('loads the package of the new source, however much of it the old one shares', () => {
  expect(set('\\includegraphics{a}', TIKZ)).toContain('\\usepackage{tikz}');
  expect(set('\\begin{tabular}{l}a\\end{tabular}', TIKZ)).toContain('\\usepackage{tikz}');
  expect(set(TIKZ, '\\includegraphics{a}')).toContain('\\usepackage{graphicx}');
});

it('loads nothing when the old source needed it as well: another file may load it', () => {
  expect(set(TIKZ, TIKZ.replace('(1,0)', '(2,0)'))).not.toContain('usepackage');
});

it('indents what takes the place of one line', () => {
  expect(set('\\includegraphics{a}', TIKZ)).toContain(`  ${TIKZ.replaceAll('\n', '\n  ')}\n`);
});
