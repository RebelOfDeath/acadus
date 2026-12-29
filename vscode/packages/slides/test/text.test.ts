import { describe, expect, it } from 'vitest';
import { inlineRuns, plainText, resolveColor, textDefinitions, textSizePt } from '../src';

const NONE = new Map<string, string>();
/** Runs without their places. */
function runs(latex: string, values = NONE, options = {}): Record<string, unknown>[] {
  return inlineRuns(latex, values, options).runs.map(({ from: _from, to: _to, ...run }) => run);
}

describe('inlineRuns', () => {
  it('reads nested styles, and joins what looks the same', () => {
    expect(runs('A \\textbf{bold \\emph{both}} and {\\itshape slanted} end')).toEqual([
      { text: 'A ' },
      { text: 'bold ', bold: true },
      { text: 'both', bold: true, italic: true },
      { text: ' and ' },
      { text: 'slanted', italic: true },
      { text: ' end' },
    ]);
  });

  it('turns emphasis inside emphasis upright', () => {
    expect(runs('\\emph{a \\emph{b}}')).toEqual([
      { text: 'a ', italic: true },
      { text: 'b', italic: false },
    ]);
  });

  it('leaves the names of theme fonts and colours out of the text, and says that TeX is needed', () => {
    const title = '{\\usebeamerfont{title}\\usebeamercolor[fg]{structure}Section title\\par}';
    expect(plainText(title)).toBe('Section title');
    expect(inlineRuns(title).unsupported.length).toBeGreaterThan(0);
  });

  it('reads spaces, comments, breaks and paragraphs as TeX does', () => {
    expect(plainText('a  b% note\n  c\nd')).toBe('a bc d');
    expect(runs('one\\\\[2pt] two\n\nthree \\par four')).toEqual([
      { text: 'one\ntwo\u2029three\u2029four' },
    ]);
  });

  it('writes ligatures, symbols and accents', () => {
    expect(plainText("``x'' 3--4 --- 5\\% \\& \\#1 a~b \\ldots")).toBe(
      '\u201cx\u201d 3\u20134 \u2014 5% & #1 a\u00a0b \u2026'.replace('\u00a0', ' '),
    );
    expect(plainText('Erd\\H{o}s, na\\"{\\i}ve, \\\'etude, gar\\c{c}on, \\v{S}, \\ss')).toBe(
      'Erd\u0151s, na\u00efve, \u00e9tude, gar\u00e7on, \u0160, \u00df',
    );
  });

  it('keeps dashes in typewriter text', () => {
    expect(runs('\\texttt{--flag}')).toEqual([{ text: '--flag', monospace: true }]);
    expect(runs('\\verb|a_b % c|')).toEqual([{ text: 'a_b % c', monospace: true }]);
  });

  it('resolves colors it can and names the others', () => {
    const { colors } = textDefinitions(
      '\\definecolor{brand}{HTML}{0A3D62}\\colorlet{soft}{brand!50}',
    );
    expect(runs('\\textcolor{brand}{a}\\textcolor{soft}{b}', NONE, { colors })).toEqual([
      { text: 'a', color: '#0a3d62' },
      { text: 'b', color: '#859eb1' },
    ]);
    expect(runs('\\alert{a} \\textcolor{mystery}{b} \\textcolor[rgb]{1,0,0}{c}')).toEqual([
      { text: 'a', colorName: 'alert' },
      { text: ' ' },
      { text: 'b', colorName: 'mystery' },
      { text: ' ' },
      { text: 'c', color: '#ff0000' },
    ]);
    expect(resolveColor('red!50!black')).toBe('#800000');
    expect(resolveColor('nothing!50')).toBeUndefined();
  });

  it('reads links and sizes', () => {
    expect(
      runs('\\href{https://a.b/x\\%20y}{\\textbf{t}} {\\large L} \\fontsize{30}{36}\\selectfont F'),
    ).toEqual([
      { text: 't', bold: true, link: 'https://a.b/x%20y' },
      { text: ' ' },
      { text: 'L', size: 'large' },
      { text: ' ' },
      { text: 'F', sizePt: 30 },
    ]);
    expect(textSizePt('normalsize')).toBe(10.95);
  });

  it('writes simple math in Unicode', () => {
    expect(runs('$x_i^2 \\leq \\alpha$')).toEqual([
      { text: 'x', italic: true, math: true },
      { text: 'i', italic: true, vertical: 'sub', math: true },
      { text: '2', italic: false, vertical: 'super', math: true },
      { text: '\u2005\u2264\u2005', italic: false, math: true },
      { text: '\u03b1', italic: true, math: true },
    ]);
    expect(plainText('$p<0.05$, $\\mathbb{R}^n$, \\(-1\\), $\\hat{y}$')).toBe(
      'p < 0.05, \u211dn, \u22121, \u0177',
    );
    expect(inlineRuns('$x_i^2 \\leq \\mathrm{max}$').unsupported).toEqual([]);
  });

  it('names what it cannot say', () => {
    const latex = 'As \\cite{a} shows $\\frac{a+b}{c}$ \\mystery{text}';
    const { unsupported } = inlineRuns(latex);
    expect(unsupported.map((part) => part.latex)).toEqual([
      '\\cite{a}',
      '\\frac{a+b}{c}',
      '\\mystery{text}',
    ]);
    for (const part of unsupported) expect(latex.slice(part.from, part.to)).toBe(part.latex);
    expect(plainText(latex)).toContain('text');
  });

  it('puts generated values in, and marks where they are', () => {
    const values = new Map([['my_acc', '93.4\\%']]);
    expect(runs('Reaches \\textbf{\\acadusvalue{my_acc}} now', values)).toEqual([
      { text: 'Reaches ' },
      { text: '93.4%', bold: true, value: 'my_acc' },
      { text: ' now' },
    ]);
    expect(plainText('\\acadusvalue{missing}')).toBe('[acadus:missing]');
    const { runs: placed } = inlineRuns('a \\acadusvalue{my_acc}', values);
    expect(placed[1]).toMatchObject({ from: 2, to: 22 });
  });

  it('expands the macros of the document, and stops at one that calls itself', () => {
    const { macros } = textDefinitions(
      '\\newcommand{\\hi}[2][you]{Hi \\textbf{#1} #2}\\newcommand\\loop{x\\loop\\loop}',
    );
    expect(plainText('\\hi{a} \\hi[me]{b}', NONE, { macros })).toBe('Hi you a Hi me b');
    expect(inlineRuns('\\loop', NONE, { macros }).unsupported).not.toEqual([]);
  });

  it('never throws on half typed text', () => {
    const text =
      'a \\textbf{b $x^{2}$ \\href{u}{v} \\(y\\) \\verb|z| \\begin{center}c\\end{center} \\"o \\fontsize{1}{2} \\sqrt{\\frac{1}{2}}';
    for (let end = 0; end <= text.length; end++)
      expect(() => inlineRuns(text.slice(0, end))).not.toThrow();
  });
});
