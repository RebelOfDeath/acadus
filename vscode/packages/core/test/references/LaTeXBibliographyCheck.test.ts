import { describe, expect, it } from 'vitest';
import { declaredBibFiles, isBibFileDeclared } from '../../src/references';

describe('LaTeXBibliographyCheck', () => {
  it('lists every declared bib file in order with the extension added', () => {
    const sources = ['\\bibliography{refs, extra}', '\\addbibresource[datatype=bibtex]{more.bib}'];
    expect(declaredBibFiles(sources)).toEqual(['refs.bib', 'extra.bib', 'more.bib']);
  });

  it('detects a plain bibtex bibliography command', () => {
    const source =
      '\\documentclass{article}\\begin{document}\\bibliography{references}\\end{document}';
    expect(isBibFileDeclared([source], 'references.bib')).toBe(true);
  });

  it('detects the target among a comma-separated bibliography list', () => {
    expect(isBibFileDeclared(['\\bibliography{extra,references,more}'], 'references.bib')).toBe(
      true,
    );
  });

  it('detects a biblatex addbibresource command with the bib extension', () => {
    expect(isBibFileDeclared(['\\addbibresource{references.bib}'], 'references.bib')).toBe(true);
  });

  it('detects addbibresource with bracketed options', () => {
    expect(
      isBibFileDeclared(['\\addbibresource[location=remote]{references.bib}'], 'references.bib'),
    ).toBe(true);
  });

  it('checks across multiple sources such as an included file', () => {
    const main = '\\documentclass{article}\\input{bibliography-section}';
    expect(isBibFileDeclared([main, '\\bibliography{references}'], 'references.bib')).toBe(true);
  });

  it('does not match a different bib file name', () => {
    expect(isBibFileDeclared(['\\bibliography{other}'], 'references.bib')).toBe(false);
  });

  it('returns false when nothing declares a bibliography', () => {
    const source = '\\documentclass{article}\\begin{document}Hello\\end{document}';
    expect(isBibFileDeclared([source], 'references.bib')).toBe(false);
  });

  describe('edge cases', () => {
    it('does not confuse bibliographystyle with bibliography', () => {
      expect(isBibFileDeclared(['\\bibliographystyle{plain}'], 'plain.bib')).toBe(false);
      expect(declaredBibFiles(['\\bibliographystyle{plain}'])).toEqual([]);
    });

    it('de-duplicates repeated declarations and keeps the first position', () => {
      expect(
        declaredBibFiles(['\\bibliography{a,b}', '\\addbibresource{a.bib}\\bibliography{b,c}']),
      ).toEqual(['a.bib', 'b.bib', 'c.bib']);
    });

    it('keeps paths as written, including folders and absolute paths', () => {
      expect(declaredBibFiles(['\\bibliography{../shared/refs,/abs/x.bib}'])).toEqual([
        '../shared/refs.bib',
        '/abs/x.bib',
      ]);
    });

    it('ignores empty entries in the list and blanks around names', () => {
      expect(declaredBibFiles(['\\bibliography{ a , ,b,}'])).toEqual(['a.bib', 'b.bib']);
      expect(declaredBibFiles(['\\bibliography{}'])).toEqual([]);
    });

    it('does not special-case a commented-out declaration (ported as it is)', () => {
      expect(declaredBibFiles(['% \\bibliography{old}\n'])).toEqual(['old.bib']);
    });

    it('matches a file name given with or without the extension on either side', () => {
      expect(isBibFileDeclared(['\\bibliography{references.bib}'], 'references')).toBe(true);
      expect(isBibFileDeclared(['\\bibliography{references}'], 'references.bib')).toBe(true);
    });

    it('handles CRLF text and several declarations on one line', () => {
      expect(
        declaredBibFiles([
          '\\bibliography{a}\r\n\\addbibresource{b.bib} \\addbibresource[x=y]{c.bib}\r\n',
        ]),
      ).toEqual(['a.bib', 'b.bib', 'c.bib']);
    });

    it('has no sources: nothing is declared', () => {
      expect(declaredBibFiles([])).toEqual([]);
      expect(isBibFileDeclared([], 'references.bib')).toBe(false);
    });
  });
});
