import { describe, expect, it } from 'vitest';
import { InMemoryFileSystem } from '../../src/testing';
import { LaTeXLogParser, parseLogDiagnostics } from '../../src/latex';

const errorsOf = (log: string) => LaTeXLogParser.parse(log).filter((e) => e.severity === 'ERROR');
const warningsOf = (log: string) =>
  LaTeXLogParser.parse(log).filter((e) => e.severity === 'WARNING');

describe('LaTeXCompilationTest log parsing (ported)', () => {
  it('testParseLatexError', () => {
    const log = [
      'This is pdfTeX, Version 3.14159265-2.6-1.40.21',
      '(/usr/local/texlive/2024/texmf-dist/tex/latex/base/article.cls)',
      '! Undefined control sequence.',
      'l.15 \\badcommand',
      '                {arg}',
      '?',
    ].join('\n');
    const errors = errorsOf(log);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain('Undefined control sequence');
    expect(errors[0]!.line).toBe(15);
  });

  it('testParseMultipleErrors', () => {
    const log = [
      '! Missing $ inserted.',
      'l.10 some math',
      '! Undefined control sequence.',
      'l.25 \\foo',
    ].join('\n');
    const errors = errorsOf(log);
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.line)).toEqual([10, 25]);
  });

  it('testParseUndefinedReference', () => {
    const log = [
      "LaTeX Warning: Reference `fig:missing' on page 3 undefined on input line 42.",
      "LaTeX Warning: Reference `sec:intro' on page 1 undefined on input line 10.",
    ].join('\n');
    const warnings = warningsOf(log);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]!.message).toContain('fig:missing');
    expect(warnings[1]!.message).toContain('sec:intro');
    expect(warnings[0]!.message).toBe('Undefined reference: fig:missing');
  });

  it('testParseUndefinedCitation', () => {
    const entries = LaTeXLogParser.parse(
      "LaTeX Warning: Citation `smith2024' on page 5 undefined on input line 88.",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.message).toBe('Undefined citation: smith2024');
    expect(entries[0]!.severity).toBe('WARNING');
  });

  it('testParseOverfullBox', () => {
    const entries = LaTeXLogParser.parse(
      'Overfull \\hbox (15.2pt too wide) in paragraph at lines 42--45',
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.message).toBe('Overfull box (15.2pt too wide)');
    expect(entries[0]!.line).toBe(42);
  });

  it('testParseCleanLog', () => {
    const log = [
      'This is pdfTeX, Version 3.14159265',
      'Output written on main.pdf (10 pages, 204800 bytes).',
      'Transcript written on main.log.',
    ].join('\n');
    expect(LaTeXLogParser.parse(log)).toHaveLength(0);
  });

  it('testParseMixedLog', () => {
    const log = [
      'This is pdfTeX, Version 3.14159265',
      '! Missing $ inserted.',
      'l.10 x_1',
      "LaTeX Warning: Citation `jones2023' on page 2 undefined on input line 55.",
      "LaTeX Warning: Reference `fig:results' on page 3 undefined on input line 60.",
      'Overfull \\hbox (5.0pt too wide) in paragraph at lines 70--72',
      'Output written on main.pdf (5 pages).',
    ].join('\n');
    const entries = LaTeXLogParser.parse(log);
    expect(entries).toHaveLength(4);
    expect(errorsOf(log)).toHaveLength(1);
    expect(warningsOf(log)).toHaveLength(3);
  });
});

describe('MAN-41 details', () => {
  it('orders entries by kind: errors, references, citations, overfull boxes', () => {
    const log = [
      'Overfull \\vbox (1pt too high) has occurred while \\output is active at line 9',
      "LaTeX Warning: Citation `c' on page 1 undefined on input line 1.",
      "LaTeX Warning: Reference `r' on page 1 undefined on input line 1.",
      '! Boom.',
      'l.3 x',
    ].join('\n');
    expect(LaTeXLogParser.parse(log).map((e) => e.message)).toEqual([
      'Boom.',
      'Undefined reference: r',
      'Undefined citation: c',
      'Overfull box (1pt too high)',
    ]);
  });

  it('the line of an error is the first later l.N line, which may belong to a later error', () => {
    const log = ['! First.', '! Second.', 'l.7 x'].join('\n');
    expect(errorsOf(log).map((e) => e.line)).toEqual([7, 7]);
  });

  it('an error without a following l.N line has no line number', () => {
    expect(errorsOf('! Emergency stop.')[0]!.line).toBeNull();
  });

  it('never carries a file name, ignores underfull boxes and other warnings', () => {
    const log = [
      'Underfull \\hbox (badness 10000) in paragraph at lines 5--6',
      "LaTeX Warning: Label `x' multiply defined.",
    ].join('\n');
    expect(LaTeXLogParser.parse(log)).toEqual([]);
    const e = errorsOf('! X.\nl.1 a')[0]!;
    expect(e.file).toBeUndefined();
  });

  it('reads a CRLF log', () => {
    const entries = LaTeXLogParser.parse('! Undefined control sequence.\r\nl.5 \\x\r\n');
    expect(entries).toEqual([
      { severity: 'ERROR', message: 'Undefined control sequence.', line: 5 },
    ]);
  });

  it('an empty log has no entries', () => {
    expect(LaTeXLogParser.parse('')).toEqual([]);
  });
});

describe('structured diagnostics (decision L13)', () => {
  const fs = new InMemoryFileSystem({
    '/project/paper/main.tex': '',
    '/project/paper/sec/a.tex': '',
    '/project/paper/my chapter/b.tex': '',
  });
  const context = {
    fs,
    workDir: '/project/paper',
    rootFile: '/project/paper/main.tex',
    inProject: (absolute: string) => absolute.startsWith('/project/'),
  };

  it('finds the file of an error from the open files of the log', async () => {
    const log = [
      '(./main.tex',
      '(/usr/local/texlive/2026/texmf-dist/tex/latex/base/article.cls)',
      '(./sec/a.tex',
      '! Undefined control sequence.',
      'l.2 \\badcommand',
      '                here',
      ') [1]',
      '! Missing $ inserted.',
      'l.9 x_1',
      ') ',
    ].join('\n');
    expect(await parseLogDiagnostics(log, context)).toEqual([
      {
        severity: 'error',
        message: 'Undefined control sequence.',
        file: '/project/paper/sec/a.tex',
        line: 2,
      },
      {
        severity: 'error',
        message: 'Missing $ inserted.',
        file: '/project/paper/main.tex',
        line: 9,
      },
    ]);
  });

  it('reads the file:line:error style that pdflatex prints with -file-line-error', async () => {
    const log = [
      '(./main.tex',
      '(./sec/a.tex',
      './sec/a.tex:2: Undefined control sequence.',
      'l.2 \\badcommand',
      ')',
    ].join('\n');
    expect(await parseLogDiagnostics(log, context)).toEqual([
      {
        severity: 'error',
        message: 'Undefined control sequence.',
        file: '/project/paper/sec/a.tex',
        line: 2,
      },
    ]);
  });

  it('an error inside a package of the TeX tree belongs to the innermost open project file', async () => {
    const log = [
      '(./main.tex',
      '(/usr/local/texlive/2026/texmf-dist/tex/latex/foo/foo.sty',
      '! Package foo Error: broken.',
      'l.12 \\x',
    ].join('\n');
    expect(await parseLogDiagnostics(log, context)).toEqual([
      {
        severity: 'error',
        message: 'Package foo Error: broken.',
        file: '/project/paper/main.tex',
        line: 12,
      },
    ]);
  });

  it('an error with no known file falls back to the root document', async () => {
    expect(await parseLogDiagnostics('! Oops.\nl.3 x', context)).toEqual([
      { severity: 'error', message: 'Oops.', file: '/project/paper/main.tex', line: 3 },
    ]);
  });

  it('joins a path that TeX broke at the 79 column margin', async () => {
    const start = '(./sec/a.te';
    const wrapped = ' '.repeat(79 - start.length) + start;
    expect(wrapped).toHaveLength(79);
    const log = ['(./main.tex', wrapped, 'x', '! Bad.', 'l.4 y', ')', ')'].join('\n');
    expect(await parseLogDiagnostics(log, context)).toEqual([
      { severity: 'error', message: 'Bad.', file: '/project/paper/sec/a.tex', line: 4 },
    ]);
  });

  it('reports undefined references and citations with their line, and overfull boxes', async () => {
    const log = [
      '(./main.tex',
      "LaTeX Warning: Reference `fig:x' on page 1 undefined on input line 31.",
      "LaTeX Warning: Citation `smith' on page 2 undefined on input line 44.",
      'Overfull \\hbox (15.2pt too wide) in paragraph at lines 42--45',
      ')',
    ].join('\n');
    expect(
      (await parseLogDiagnostics(log, context)).map((d) => [d.severity, d.message, d.line]),
    ).toEqual([
      ['warning', 'Undefined reference: fig:x', 31],
      ['warning', 'Undefined citation: smith', 44],
      ['warning', 'Overfull box (15.2pt too wide)', 42],
    ]);
  });

  it('drops duplicates that nonstopmode runs repeat', async () => {
    const log = ['(./main.tex', '! Bad.', 'l.4 y', ')', '(./main.tex', '! Bad.', 'l.4 y', ')'].join(
      '\n',
    );
    expect(await parseLogDiagnostics(log, context)).toHaveLength(1);
  });

  it('keeps no diagnostic for an error without a line', async () => {
    expect(await parseLogDiagnostics('! Emergency stop.', context)).toEqual([]);
  });

  it('handles an empty log, CRLF and unbalanced parentheses', async () => {
    expect(await parseLogDiagnostics('', context)).toEqual([]);
    expect(await parseLogDiagnostics(')))\r\n! Late.\r\nl.1 z\r\n', context)).toHaveLength(1);
  });
});
