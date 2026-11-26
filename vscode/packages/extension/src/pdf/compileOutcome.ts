import path from 'node:path';
import type { ProcessResult } from '@acadus/core';
import type { CompileDiagnostic, CompileOutcome } from './PdfBackend';

/**
 * Builds the outcome of a `latexmk` run for the viewer. This is a reduced version of what C3's
 * `LaTeXCompilationService` and `CompilationResult` do (summary text of XC-15, log text of MAN-47); once
 * C3's services are used, its `failureSummary` and `formatFailureLog` replace this file.
 */

const NOISE = ['Sometimes, the -f option', 'Use the -f option', 'Collected error summary'];

/** `./main.tex:12: Undefined control sequence.` lines that `-file-line-error` prints. */
const FILE_LINE_ERROR = /^(?:\.\/)?(.+?\.(?:tex|sty|cls|bbl)):(\d+):\s*(.+)$/;

export function parseDiagnostics(output: string, cwd: string): CompileDiagnostic[] {
  const out: CompileDiagnostic[] = [];
  const seen = new Set<string>();
  for (const raw of output.split(/\r\n|\r|\n/)) {
    const m = FILE_LINE_ERROR.exec(raw.trim());
    if (!m) continue;
    const file = path.resolve(cwd, m[1] ?? '');
    const line = Number.parseInt(m[2] ?? '0', 10);
    const message = (m[3] ?? '').trim();
    if (!Number.isFinite(line) || line < 1 || message.length === 0) continue;
    const key = `${file}:${line}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ file, line, severity: 'error', message });
  }
  return out;
}

export function pdfProduced(result: ProcessResult): boolean {
  return result.exitCode === 0 || result.stdout.includes('Output written on');
}

/** One line that says why a compile failed (XC-15): the first error with its line, TeX's `!` line, then stderr. */
export function failureSummary(
  result: ProcessResult,
  diagnostics: CompileDiagnostic[],
  timeoutSeconds: number,
): string {
  if (result.timedOut) return `LaTeX timed out after ${timeoutSeconds} seconds`;
  if (result.cancelled) return 'LaTeX compilation was cancelled';
  if (result.startError) return `LaTeX could not start: ${result.startError.message}`;
  const first = diagnostics[0];
  const out = `${result.stdout}\n${result.stderr}`.split(/\r\n|\r|\n/);
  const bang = out.findIndex((l) => l.startsWith('! '));
  // "Emergency stop" says nothing; the line TeX printed before it says why.
  if (first && /^Emergency stop/.test(first.message) && bang >= 0)
    return `Line ${first.line}: ${(out[bang] as string).slice(2).trim()}`;
  if (first) return `Line ${first.line}: ${first.message}`;
  if (bang >= 0) {
    const where = out
      .slice(bang + 1, bang + 7)
      .map((l) => /^l\.(\d+)/.exec(l)?.[1])
      .find((n) => n !== undefined);
    return `${where === undefined ? '' : `Line ${where}: `}${(out[bang] as string).slice(2).trim()}`;
  }
  const lines = result.stderr
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && NOISE.every((n) => !l.includes(n)));
  return (
    lines.find((l) => /error|failed/i.test(l)) ??
    lines[0] ??
    'LaTeX did not produce a PDF; open the log for details.'
  );
}

/** The text of the error card: the errors with their lines, then stdout and stderr. */
export function formatLog(result: ProcessResult, diagnostics: CompileDiagnostic[]): string {
  const lines: string[] = [];
  if (diagnostics.length > 0) {
    lines.push('Errors:');
    for (const d of diagnostics) lines.push(`Line ${d.line}: ${d.message}`);
    lines.push('');
  }
  lines.push('--- stdout ---');
  lines.push(result.stdout.trim().length === 0 ? '(empty)' : result.stdout);
  if (result.stderr.trim().length > 0) {
    lines.push('', '--- stderr ---', result.stderr);
  }
  return `${lines.join('\n')}\n`;
}

export function toOutcome(
  result: ProcessResult,
  cwd: string,
  timeoutSeconds: number,
  logFile: string | undefined,
): CompileOutcome {
  const diagnostics = parseDiagnostics(`${result.stdout}\n${result.stderr}`, cwd);
  const produced = pdfProduced(result);
  const success =
    produced && !result.timedOut && !result.cancelled && result.startError === undefined;
  return {
    success,
    pdfProduced: produced,
    timedOut: result.timedOut,
    cancelled: result.cancelled,
    summary: success ? '' : failureSummary(result, diagnostics, timeoutSeconds),
    log: formatLog(result, diagnostics),
    errorCount: diagnostics.length,
    firstError: diagnostics[0]
      ? `Line ${diagnostics[0].line}: ${diagnostics[0].message}`
      : undefined,
    logFile,
    diagnostics,
  };
}
