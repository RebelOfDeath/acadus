export type LogSeverity = 'ERROR' | 'WARNING' | 'INFO';

/** One entry of a LaTeX log. Kotlin: `LaTeXLogEntry`. The parser never fills `file`; see `LaTeXLogDiagnostics`. */
export interface LaTeXLogEntry {
  severity: LogSeverity;
  message: string;
  file?: string | null;
  line?: number | null;
}

const ERROR_PATTERN = /^! (.+)$/gm;
const FILE_LINE_PATTERN = /^l\.(\d+)\s/gm;
const UNDEFINED_REFERENCE = /LaTeX Warning: Reference `([^']+)' on page \d+ undefined/g;
const UNDEFINED_CITATION = /LaTeX Warning: Citation `([^']+)' on page \d+ undefined/g;
const OVERFULL_BOX = /Overfull \\[hv]box \(([^)]+)\) .+? at lines? (\d+)/g;

/** Line number of the first `l.<n> ` line at or after `from`, or `undefined`. May belong to a later error. */
function nextLineNumber(log: string, from: number): number | undefined {
  const pattern = new RegExp(FILE_LINE_PATTERN.source, FILE_LINE_PATTERN.flags);
  pattern.lastIndex = from;
  const match = pattern.exec(log);
  return match ? Number.parseInt(match[1] as string, 10) : undefined;
}

/**
 * Reads the entries of a `.log`: errors (`! message`, with the line of the next `l.<n>` line), then
 * undefined references, undefined citations and overfull boxes. Underfull boxes and other warnings are not
 * reported. Kotlin: `LaTeXLogParser`.
 */
export function parseLatexLog(logContent: string): LaTeXLogEntry[] {
  const entries: LaTeXLogEntry[] = [];

  for (const match of logContent.matchAll(ERROR_PATTERN)) {
    entries.push({
      severity: 'ERROR',
      message: (match[1] as string).trim(),
      line: nextLineNumber(logContent, match.index + match[0].length) ?? null,
    });
  }
  for (const match of logContent.matchAll(UNDEFINED_REFERENCE)) {
    entries.push({ severity: 'WARNING', message: `Undefined reference: ${match[1]}` });
  }
  for (const match of logContent.matchAll(UNDEFINED_CITATION)) {
    entries.push({ severity: 'WARNING', message: `Undefined citation: ${match[1]}` });
  }
  for (const match of logContent.matchAll(OVERFULL_BOX)) {
    entries.push({
      severity: 'WARNING',
      message: `Overfull box (${match[1]})`,
      line: Number.parseInt(match[2] as string, 10),
    });
  }
  return entries;
}

export const LaTeXLogParser = { parse: parseLatexLog };
