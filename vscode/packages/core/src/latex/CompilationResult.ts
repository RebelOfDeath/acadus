import type { LaTeXLogEntry } from './LaTeXLogParser';
import type { LatexDiagnostic } from './LaTeXLogDiagnostics';

/** The outcome of one compile. Kotlin: `CompilationResult`, with the fields after `durationMs` added. */
export interface CompilationResult {
  /** The engine's exit code. 1 when it could not start, -1 when it was killed by a signal. */
  exitCode: number;
  logEntries: LaTeXLogEntry[];
  stdout: string;
  stderr: string;
  durationMs: number;
  /** Why biber or bibtex failed, when it did; the same text is the first entry of the errors. */
  bibliographyFailure?: string | null;
  /** The compile hit the time limit and was stopped. */
  timedOut?: boolean;
  /** The caller cancelled; latexmk and its children were stopped. */
  cancelled?: boolean;
  /** The limit that applied, in seconds, set with `timedOut`. */
  timeoutSeconds?: number;
  /** Absolute path of the root document that was compiled. */
  rootFile?: string;
  /** Errors and warnings with a line, each with its file (decision L13). */
  diagnostics?: LatexDiagnostic[];
}

/**
 * True when the engine produced a PDF, whether or not it also logged errors: pdflatex exits 1 (latexmk then
 * 12) even when it wrote a PDF, for example when the document has errors unrelated to Acadus that do not
 * prevent output.
 */
export function pdfProduced(result: CompilationResult): boolean {
  return result.exitCode === 0 || result.stdout.includes('Output written on');
}

/**
 * Acadus keeps the PDF in step with propagated values, so "PDF produced" is the success criterion, except
 * when the bibliography step failed (that PDF has every citation undefined) and when the compile was
 * stopped by the time limit or by the caller.
 */
export function compileSucceeded(result: CompilationResult): boolean {
  return (
    pdfProduced(result) &&
    !result.timedOut &&
    !result.cancelled &&
    (result.bibliographyFailure === undefined || result.bibliographyFailure === null)
  );
}

export function compileErrors(result: CompilationResult): LaTeXLogEntry[] {
  return result.logEntries.filter((entry) => entry.severity === 'ERROR');
}

export function compileWarnings(result: CompilationResult): LaTeXLogEntry[] {
  return result.logEntries.filter((entry) => entry.severity === 'WARNING');
}

/** A result for a compile that could not start. Kotlin: `failedResult`. */
export function failedCompileResult(error: string): CompilationResult {
  return { exitCode: 1, logEntries: [], stdout: '', stderr: error, durationMs: 0 };
}

const NOISE: readonly string[] = [
  'Sometimes, the -f option',
  'Use the -f option',
  'Collected error summary',
];

/**
 * One line that says why a compile failed. latexmk's own last words ("Sometimes, the -f option can be
 * used...") say nothing, so a stop by the time limit or the caller comes first, then a parsed error, then
 * TeX's `! ...` line with the line number after it, then any stderr line that mentions an error.
 * Kotlin: `LaTeXPdfSyncService.failureSummary`.
 */
export function failureSummary(result: CompilationResult): string {
  if (result.timedOut) return `LaTeX timed out after ${result.timeoutSeconds ?? 0} seconds`;
  if (result.cancelled) return 'LaTeX compilation was cancelled';
  const first = compileErrors(result)[0];
  if (first)
    return (
      (first.line === null || first.line === undefined ? '' : `Line ${first.line}: `) +
      first.message
    );

  const out = `${result.stdout}\n${result.stderr}`.split(/\r\n|\r|\n/);
  const bang = out.findIndex((line) => line.startsWith('! '));
  if (bang >= 0) {
    const where = out
      .slice(bang + 1, bang + 7)
      .map((line) => /^l\.(\d+)/.exec(line)?.[1])
      .find((number) => number !== undefined);
    return (where === undefined ? '' : `Line ${where}: `) + (out[bang] as string).slice(2).trim();
  }
  const lines = result.stderr
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && NOISE.every((noise) => !line.includes(noise)));
  return (
    lines.find((line) => /error|failed/i.test(line)) ??
    lines[0] ??
    'LaTeX did not produce a PDF; open the log for details.'
  );
}

/**
 * The text of the compile log shown on failure: `Errors:` with one `Line <n>: <message>` per error, a blank
 * line, then stdout and, when it is not blank, stderr. Kotlin: `formatFailureLog`. An error without a line
 * reads `Line null:`, as in Kotlin.
 */
export function formatFailureLog(result: CompilationResult): string {
  const lines: string[] = [];
  const errors = compileErrors(result);
  if (errors.length > 0) {
    lines.push('Errors:');
    for (const error of errors) lines.push(`Line ${error.line ?? null}: ${error.message}`);
    lines.push('');
  }
  lines.push('--- stdout ---');
  lines.push(result.stdout.trim().length === 0 ? '(empty)' : result.stdout);
  if (result.stderr.trim().length > 0) {
    lines.push('');
    lines.push('--- stderr ---');
    lines.push(result.stderr);
  }
  return `${lines.join('\n')}\n`;
}
