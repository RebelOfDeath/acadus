import { describe, expect, it } from 'vitest';
import type { ProcessResult } from '@acadus/core';
import { COMPILE_TEXT, describeOutcome } from '../../../src/pdf/compileMessages';
import {
  failureSummary,
  formatLog,
  parseDiagnostics,
  pdfProduced,
  toOutcome,
} from '../../../src/pdf/compileOutcome';

const result = (over: Partial<ProcessResult> = {}): ProcessResult => ({
  exitCode: 0,
  signal: null,
  stdout: '',
  stderr: '',
  stdoutTruncated: false,
  stderrTruncated: false,
  timedOut: false,
  cancelled: false,
  durationMs: 1,
  ...over,
});

describe('parseDiagnostics', () => {
  it('reads -file-line-error lines relative to the compile folder, without duplicates', () => {
    const out = parseDiagnostics(
      './main.tex:12: Undefined control sequence.\n./main.tex:12: Undefined control sequence.\nchapters/a.tex:3: Missing $ inserted.\nnot a diagnostic\n',
      '/p',
    );
    expect(out).toEqual([
      { file: '/p/main.tex', line: 12, severity: 'error', message: 'Undefined control sequence.' },
      { file: '/p/chapters/a.tex', line: 3, severity: 'error', message: 'Missing $ inserted.' },
    ]);
  });

  it('handles CRLF, spaces in folder names and ignores lines without a message', () => {
    expect(parseDiagnostics('./my chapter.tex:4: Oops\r\n./x.tex:5:\r\n', '/p')).toEqual([
      { file: '/p/my chapter.tex', line: 4, severity: 'error', message: 'Oops' },
    ]);
  });
});

describe('failureSummary (XC-15 texts)', () => {
  it('names the time limit, a cancel and a start failure first', () => {
    expect(failureSummary(result({ timedOut: true }), [], 600)).toBe(
      'LaTeX timed out after 600 seconds',
    );
    expect(failureSummary(result({ cancelled: true }), [], 600)).toBe(
      'LaTeX compilation was cancelled',
    );
    expect(
      failureSummary(result({ startError: { code: 'ENOENT', message: 'nope' } }), [], 600),
    ).toBe('LaTeX could not start: nope');
  });

  it('uses the first parsed error with its line', () => {
    expect(
      failureSummary(
        result({ exitCode: 12 }),
        [{ file: 'a', line: 4, severity: 'error', message: 'Bad' }],
        1,
      ),
    ).toBe('Line 4: Bad');
  });

  it('falls back to the TeX bang line with its l.N line', () => {
    const r = result({
      exitCode: 1,
      stdout: 'x\n! Undefined control sequence.\n<recently read> \\foo\nl.17 \\foo\n',
    });
    expect(failureSummary(r, [], 1)).toBe('Line 17: Undefined control sequence.');
  });

  it('then to a stderr line that mentions an error, skipping latexmk noise', () => {
    const r = result({
      exitCode: 12,
      stderr:
        'Collected error summary (may duplicate other messages):\nLatexmk: Sometimes, the -f option can be used\nbibtex: error opening file\n',
    });
    expect(failureSummary(r, [], 1)).toBe('bibtex: error opening file');
    expect(failureSummary(result({ exitCode: 1 }), [], 1)).toBe(
      'LaTeX did not produce a PDF; open the log for details.',
    );
  });
});

describe('outcome', () => {
  it('counts a PDF as produced for exit 0 or the "Output written" line', () => {
    expect(pdfProduced(result())).toBe(true);
    expect(pdfProduced(result({ exitCode: 12, stdout: 'Output written on main.pdf' }))).toBe(true);
    expect(pdfProduced(result({ exitCode: 12 }))).toBe(false);
  });

  it('is not a success after a time out even with exit 0', () => {
    expect(toOutcome(result({ timedOut: true }), '/p', 5, undefined).success).toBe(false);
  });

  it('formats the log with errors, stdout and stderr', () => {
    expect(formatLog(result({ stdout: 'out' }), [])).toBe('--- stdout ---\nout\n');
    expect(
      formatLog(result({ stdout: '', stderr: 'err' }), [
        { file: 'a', line: 2, severity: 'error', message: 'M' },
      ]),
    ).toBe('Errors:\nLine 2: M\n\n--- stdout ---\n(empty)\n\n--- stderr ---\nerr\n');
  });
});

describe('result notifications (XC-15, ACT-93)', () => {
  const base = {
    pdfProduced: true,
    timedOut: false,
    cancelled: false,
    summary: '',
    log: '',
    errorCount: 0,
    firstError: undefined,
    logFile: undefined,
    diagnostics: [],
  };

  it('success says so and offers Open PDF when the PDF path is known', () => {
    expect(describeOutcome({ ...base, success: true }, true)).toEqual({
      level: 'info',
      title: 'LaTeX compiled successfully',
      body: undefined,
      actions: ['openPdf'],
    });
    expect(describeOutcome({ ...base, success: true }, false).actions).toEqual([]);
  });

  it('errors with a PDF is a warning with the count only when above one', () => {
    const one = describeOutcome(
      { ...base, success: true, errorCount: 1, firstError: 'Line 3: Bad' },
      true,
    );
    expect(one).toMatchObject({
      level: 'warning',
      title: 'LaTeX compiled with errors, PDF updated',
      body: 'Line 3: Bad',
    });
    expect(
      describeOutcome({ ...base, success: true, errorCount: 3, firstError: 'Line 3: Bad' }, true)
        .title,
    ).toBe('LaTeX compiled with errors (3 errors), PDF updated');
    expect(describeOutcome({ ...base, success: true, errorCount: 2 }, true).body).toBe(
      COMPILE_TEXT.errorsFallback,
    );
  });

  it('a failure is an error with the summary and Show log', () => {
    expect(
      describeOutcome(
        { ...base, success: false, pdfProduced: false, summary: 'Line 9: Bad' },
        false,
      ),
    ).toEqual({
      level: 'error',
      title: 'LaTeX compilation failed',
      body: 'Line 9: Bad',
      actions: ['showLog'],
    });
  });
});
