import { describe, expect, it } from 'vitest';
import {
  bibliographyFailureMessage,
  diagnoseBibliography,
  LaTeXBibliographyCheck as Check,
  LIPO_EXPLANATION,
} from '../../src/latex';

describe('LaTeXBibliographyCheckTest (ported, MAN-46)', () => {
  it('lists every declared bib file in order with the extension added', () => {
    expect(
      Check.declaredBibFiles([
        '\\bibliography{refs, extra}',
        '\\addbibresource[datatype=bibtex]{more.bib}',
      ]),
    ).toEqual(['refs.bib', 'extra.bib', 'more.bib']);
  });

  it('detects a plain bibtex bibliography command', () => {
    expect(
      Check.isDeclared(
        ['\\documentclass{article}\\begin{document}\\bibliography{references}\\end{document}'],
        'references.bib',
      ),
    ).toBe(true);
  });

  it('detects the target among a comma-separated bibliography list', () => {
    expect(Check.isDeclared(['\\bibliography{extra,references,more}'], 'references.bib')).toBe(
      true,
    );
  });

  it('detects a biblatex addbibresource command with the bib extension', () => {
    expect(Check.isDeclared(['\\addbibresource{references.bib}'], 'references.bib')).toBe(true);
  });

  it('detects addbibresource with bracketed options', () => {
    expect(
      Check.isDeclared(['\\addbibresource[location=remote]{references.bib}'], 'references.bib'),
    ).toBe(true);
  });

  it('checks across multiple sources such as an included file', () => {
    expect(
      Check.isDeclared(
        ['\\documentclass{article}\\input{bibliography-section}', '\\bibliography{references}'],
        'references.bib',
      ),
    ).toBe(true);
  });

  it('does not match a different bib file name', () => {
    expect(Check.isDeclared(['\\bibliography{other}'], 'references.bib')).toBe(false);
  });

  it('returns false when nothing declares a bibliography', () => {
    expect(
      Check.isDeclared(
        ['\\documentclass{article}\\begin{document}Hello\\end{document}'],
        'references.bib',
      ),
    ).toBe(false);
  });

  it('MAN-46 acceptance and edge cases', () => {
    expect(Check.declaredBibFiles(['\\bibliography{refs,extra}'])).toEqual([
      'refs.bib',
      'extra.bib',
    ]);
    expect(Check.declaredBibFiles(['\\addbibresource[location=remote]{x.bib}'])).toEqual(['x.bib']);
    expect(Check.declaredBibFiles(['\\bibliography{a,a.bib, ,b}', '\\addbibresource{a}'])).toEqual([
      'a.bib',
      'b.bib',
    ]);
    expect(Check.declaredBibFiles([])).toEqual([]);
    expect(Check.declaredBibFiles(['\\bibliography{}'])).toEqual([]);
    expect(Check.isDeclared(['\\bibliography{sub/dir/refs}'], 'sub/dir/refs.bib')).toBe(true);
  });
});

describe('BibliographyBackendDiagnosisTest (ported, MAN-43)', () => {
  const biberLipoStdout = [
    "Latexmk: applying rule 'biber report'...",
    "Run number 1 of rule 'biber report'",
    'Running \'biber  "report.bcf"\'',
    "Latexmk: Error return from 'biber report'",
    'Latexmk: Errors, so I did not complete making targets',
    'Collected error summary (may duplicate other messages):',
    "  biber report: Could not open biber log file 'report.blg'",
  ].join('\n');
  const biberLipoStderr = [
    'Latexmk: Using biber to make bibliography file(s).',
    'usage: lipo <input_file> <command> [<options> ...]',
    '  command is one of:',
    '    -thin <arch>',
    'biber: extracting arm64 binary with lipo failed (wstatus=256)',
    "Latexmk: Could not open biber log file 'report.blg'",
  ].join('\n');

  it('testBiberLipoSelfExtractionFailureIsRecognised', () => {
    const failure = diagnoseBibliography(`${biberLipoStdout}\n${biberLipoStderr}`, null)!;
    expect(failure.tool).toBe('biber');
    expect(failure.lipoSelfExtraction).toBe(true);
    expect(failure.arch).toBe('arm64');
    const message = bibliographyFailureMessage(failure);
    expect(message.startsWith('Biber could not start')).toBe(true);
    expect(message).toContain('-extract_family');
    expect(message).toBe(
      `Biber could not start, so every citation in the PDF is undefined. ${LIPO_EXPLANATION}`,
    );
  });

  it('testBiberOwnErrorComesFromTheBlg', () => {
    const stdout =
      "Latexmk: Error return from 'biber report'\nCollected error summary (may duplicate other messages):\n  biber report: Run of biber failed\n";
    const blg =
      "[0] Config.pm:307> INFO - This is Biber 2.21\n[45] Utils.pm:410> ERROR - Cannot find 'refs.bib'!\n";
    const failure = diagnoseBibliography(stdout, blg)!;
    expect(failure.lipoSelfExtraction).toBe(false);
    expect(bibliographyFailureMessage(failure)).toBe(
      "Biber failed, so citations in the PDF may be undefined: Cannot find 'refs.bib'!",
    );
  });

  it('testBibtexErrorUsesItsBlgLine', () => {
    const stdout = [
      'Running \'bibtex  "report.aux"\'',
      '(There was 1 error message)',
      'Latexmk: Errors, so I did not complete making targets',
      'Collected error summary (may duplicate other messages):',
      "  bibtex report: Bibtex errors: See file 'report.blg'",
    ].join('\n');
    const blg =
      "Database file #1: refs.bib\nI was expecting a `,' or a `}'---line 1 of file refs.bib\n : @article{smith2024,\n(There was 1 error message)\n";
    const failure = diagnoseBibliography(stdout, blg)!;
    expect(failure.tool).toBe('bibtex');
    expect(bibliographyFailureMessage(failure)).toBe(
      "BibTeX failed, so citations in the PDF may be undefined: I was expecting a `,' or a `}'---line 1 of file refs.bib",
    );
  });

  it('testBibtexErrorWithoutBlgFallsBackToLatexmksSummary', () => {
    const stdout =
      "Collected error summary (may duplicate other messages):\n  pdflatex: Command for 'pdflatex' gave return code 1\n  bibtex report: Bibtex errors: See file 'report.blg'\n";
    const failure = diagnoseBibliography(stdout, null)!;
    expect(failure.tool).toBe('bibtex');
    expect(failure.detail).toBe("Bibtex errors: See file 'report.blg'");
  });

  it('testBibtexWarningsAreNotAFailure', () => {
    const stdout =
      'Running \'bibtex  "report.aux"\'\nWarning--I didn\'t find a database entry for "nokey"\n(There was 1 warning)\nLatexmk: All targets (report.pdf) are up-to-date\n';
    expect(
      diagnoseBibliography(
        stdout,
        'Warning--I didn\'t find a database entry for "nokey"\n(There was 1 warning)\n',
      ),
    ).toBeUndefined();
  });

  it('testTexErrorsAloneAreNotABibliographyFailure', () => {
    const stdout =
      "! Undefined control sequence.\nl.4 \\foo\nCollected error summary (may duplicate other messages):\n  pdflatex: Command for 'pdflatex' gave return code 1\n";
    expect(diagnoseBibliography(stdout, null)).toBeUndefined();
  });

  it('testLatexmkVetoForAMissingBibFileIsNotAFailure', () => {
    const stderr =
      "Latexmk: Using bibtex to make bibliography file(s).\nLatexmk: Veto of running of 'bibtex report' ($bibtex_use=1)\n";
    expect(diagnoseBibliography(stderr, null)).toBeUndefined();
  });

  it('a message without a detail ends in a full stop; other bibtex variants read as BibTeX', () => {
    expect(
      bibliographyFailureMessage({ tool: 'bibtex8', detail: null, lipoSelfExtraction: false }),
    ).toBe('BibTeX failed, so citations in the PDF may be undefined.');
    expect(
      bibliographyFailureMessage({ tool: 'biber', detail: null, lipoSelfExtraction: false }),
    ).toBe('Biber failed, so citations in the PDF may be undefined.');
  });

  it('the lipo text alone, without a latexmk error line, still names biber', () => {
    const failure = diagnoseBibliography(
      'biber: extracting x86_64 binary with lipo failed (wstatus=256)',
      null,
    )!;
    expect(failure).toMatchObject({ tool: 'biber', lipoSelfExtraction: true, arch: 'x86_64' });
  });

  it('empty output is no failure', () => {
    expect(diagnoseBibliography('', null)).toBeUndefined();
    expect(diagnoseBibliography('', '')).toBeUndefined();
  });
});
