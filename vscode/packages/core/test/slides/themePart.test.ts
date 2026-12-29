import { describe, expect, it } from 'vitest';
import { neededFiles, replaceTheme, themePart } from '../../src';

const doc = (preamble: string): string =>
  `\\documentclass{beamer}\n${preamble}\n\\begin{document}\n\\usetheme{NotHere}\n\\end{document}\n`;

describe('the theme part of a deck', () => {
  it('is what stands between the two comments', () => {
    const source = doc(
      '% acadus:theme begin\n\\usetheme{A}\n% a note\n% acadus:theme end\n\\title{T}',
    );
    expect(themePart(source)).toBe('\\usetheme{A}\n% a note');
    expect(replaceTheme(source, '\\usetheme{B}').source).toBe(
      doc('% acadus:theme begin\n\\usetheme{B}\n% acadus:theme end\n\\title{T}'),
    );
  });

  it('is the theme commands of a deck without them, with the colors they use', () => {
    const source = doc(
      [
        '\\definecolor{mine}{HTML}{112233}',
        '\\definecolor{data}{HTML}{445566}',
        '\\usetheme[a={b]c}]{Madrid} % keep',
        '% \\usecolortheme{no}',
        '\\newcommand{\\x}{\\setbeamercolor{a}{fg=red}}',
        '\\setbeamercolor*{title}{fg=mine}',
        '\\setbeamertemplate{footline}[frame number]',
        '\\setbeamertemplate{frametitle}{%',
        '  \\insertframetitle}',
        '\\title{T}',
      ].join('\n'),
    );
    expect(themePart(source).split('\n')).toEqual([
      '\\definecolor{mine}{HTML}{112233}',
      '\\usetheme[a={b]c}]{Madrid}',
      '\\setbeamercolor*{title}{fg=mine}',
      '\\setbeamertemplate{footline}[frame number]',
      '\\setbeamertemplate{frametitle}{%',
      '  \\insertframetitle}',
    ]);
    const { source: next, changes } = replaceTheme(source, '\\usetheme{B}');
    expect(next).toBe(
      doc(
        [
          '\\definecolor{mine}{HTML}{112233}',
          '\\definecolor{data}{HTML}{445566}',
          '',
          '% acadus:theme begin',
          '\\usetheme{B}',
          '% acadus:theme end',
          ' % keep',
          '% \\usecolortheme{no}',
          '\\newcommand{\\x}{\\setbeamercolor{a}{fg=red}}',
          '\\title{T}',
        ].join('\n'),
      ),
    );
    expect(changes.every((c, i) => i === 0 || c.range.from >= changes[i - 1]!.range.to)).toBe(true);
    // A second one changes only that block.
    expect(replaceTheme(next, '\\usetheme{B}').source).toBe(next);
  });

  it('goes after \\documentclass when the deck has no theme', () => {
    expect(replaceTheme(doc('\\title{T}'), '\\usetheme{B}').source).toBe(
      doc('% acadus:theme begin\n\\usetheme{B}\n% acadus:theme end\n\\title{T}'),
    );
  });

  it('removes a theme loaded outside the comments and keeps other settings', () => {
    const source = doc(
      '% acadus:theme begin\n\\usetheme{A}\n% acadus:theme end\n\\usecolortheme{old}\n\\setbeamercolor{title}{fg=red}',
    );
    expect(replaceTheme(source, '\\usetheme{B}').source).toBe(
      doc(
        '% acadus:theme begin\n\\usetheme{B}\n% acadus:theme end\n\\setbeamercolor{title}{fg=red}',
      ),
    );
  });

  it('names the files it loads, without optional ones', () => {
    expect(
      neededFiles(
        doc(
          '\\usetheme{A}\\usecolortheme{c}\\usepackage[x]{one, two}% \\usepackage{no}\n\\IfFileExists{three.sty}{\\usepackage{three}}{}',
        ),
      ).sort(),
    ).toEqual(['beamer.cls', 'beamercolorthemec.sty', 'beamerthemeA.sty', 'one.sty', 'two.sty']);
  });
});
