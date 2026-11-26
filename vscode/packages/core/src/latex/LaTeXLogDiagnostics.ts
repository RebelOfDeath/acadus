import path from 'node:path';
import type { FileSystem } from '../contracts';

/** A LaTeX problem with a place in a file, ready for the Problems panel (decision L13). */
export interface LatexDiagnostic {
  severity: 'error' | 'warning';
  message: string;
  /** Absolute path of the file. The root document when the log names no file inside the project. */
  file: string;
  /** 1-based line in `file`. */
  line: number;
}

interface RawDiagnostic {
  severity: 'error' | 'warning';
  message: string;
  line: number;
  /** The files TeX had open at that point, outermost first. `null` marks an open parenthesis that is not a file. */
  stack: (string | null)[];
  /** A path the message itself names (`file:line:error` style). */
  named?: string;
}

/** TeX breaks log lines at this width (`max_print_line`). A line of exactly this width continues on the next. */
const MAX_PRINT_LINE = 79;
const MAX_DIAGNOSTICS = 200;
const FILE_LINE_ERROR = /^(.+?):(\d+): (.+)$/;
const FILE_TOKEN = /^(?:[A-Za-z]:[\\/]|\.{0,2}\/)?[^\s()]*[^\s().]\.[A-Za-z0-9]{1,6}$/;

/** The log with every full-width line joined to the one after it, so a path cut at the margin is whole again. */
function unwrapLines(log: string): string[] {
  const physical = log.split(/\r\n|\r|\n/);
  const lines: string[] = [];
  let carry = '';
  for (const line of physical) {
    const joined = carry + line;
    if (line.length === MAX_PRINT_LINE) {
      carry = joined;
    } else {
      lines.push(joined);
      carry = '';
    }
  }
  if (carry.length > 0) lines.push(carry);
  return lines;
}

/** Update the stack of open files with the parentheses of one log line. */
function trackFiles(line: string, stack: (string | null)[]): void {
  let index = 0;
  while (index < line.length) {
    const char = line.charAt(index);
    if (char === '(') {
      let end = index + 1;
      while (end < line.length && !/[\s()]/.test(line.charAt(end))) end++;
      const token = line.slice(index + 1, end);
      stack.push(FILE_TOKEN.test(token) ? token : null);
      index = end;
    } else {
      if (char === ')' && stack.length > 0) stack.pop();
      index++;
    }
  }
}

function lineAfter(lines: string[], from: number): number | undefined {
  for (let i = from; i < lines.length; i++) {
    const match = /^l\.(\d+)\s/.exec(lines[i] as string);
    if (match) return Number.parseInt(match[1] as string, 10);
  }
  return undefined;
}

/** Errors and warnings with a line, each with the files open at that point. */
function scanLog(log: string): RawDiagnostic[] {
  const lines = unwrapLines(log);
  const stack: (string | null)[] = [];
  const found: RawDiagnostic[] = [];
  lines.forEach((line, index) => {
    if (found.length >= MAX_DIAGNOSTICS) return;
    const snapshot = (): (string | null)[] => [...stack];
    const bang = /^! (.+)$/.exec(line);
    if (bang) {
      const lineNumber = lineAfter(lines, index + 1);
      if (lineNumber !== undefined) {
        found.push({
          severity: 'error',
          message: (bang[1] as string).trim(),
          line: lineNumber,
          stack: snapshot(),
        });
      }
      return;
    }
    const fileLine = FILE_LINE_ERROR.exec(line);
    if (fileLine && /\.[A-Za-z0-9]{1,6}$/.test(fileLine[1] as string) && !line.startsWith('l.')) {
      found.push({
        severity: 'error',
        message: (fileLine[3] as string).trim(),
        line: Number.parseInt(fileLine[2] as string, 10),
        stack: snapshot(),
        named: fileLine[1],
      });
      return;
    }
    const reference =
      /LaTeX Warning: (Reference|Citation) `([^']+)' on page \d+ undefined on input line (\d+)/.exec(
        line,
      );
    if (reference) {
      found.push({
        severity: 'warning',
        message: `Undefined ${(reference[1] as string).toLowerCase()}: ${reference[2]}`,
        line: Number.parseInt(reference[3] as string, 10),
        stack: snapshot(),
      });
    }
    const overfull = /Overfull \\[hv]box \(([^)]+)\) .+? at lines? (\d+)/.exec(line);
    if (overfull) {
      found.push({
        severity: 'warning',
        message: `Overfull box (${overfull[1]})`,
        line: Number.parseInt(overfull[2] as string, 10),
        stack: snapshot(),
      });
    }
    trackFiles(line, stack);
  });
  return found;
}

export interface DiagnosticsContext {
  fs: FileSystem;
  /** The folder TeX ran in; relative paths in the log are relative to it. */
  workDir: string;
  /** The root document, used when the log names no file inside the project. */
  rootFile: string;
  /** Whether an absolute path lies inside the project. */
  inProject(absolute: string): boolean;
}

/**
 * The errors and warnings of a LaTeX log that have a line number, with the file each belongs to. The file
 * comes from `file:line:error` style messages (what `-file-line-error` prints) or from the files TeX had
 * open at that point of the log, found by following the parentheses of the log. A file outside the project
 * (a package in the TeX tree) is replaced by the innermost open file of the project, else by the root
 * document. Duplicates (nonstopmode runs repeat messages) are dropped.
 */
export async function parseLogDiagnostics(
  log: string,
  context: DiagnosticsContext,
): Promise<LatexDiagnostic[]> {
  const cache = new Map<string, Promise<string | undefined>>();
  const projectFile = (token: string): Promise<string | undefined> => {
    let hit = cache.get(token);
    if (!hit) {
      const absolute = path.resolve(context.workDir, token);
      hit = context.inProject(absolute)
        ? context.fs
            .stat(absolute)
            .then((stat) => (stat?.type === 'file' ? absolute : undefined))
            .catch(() => undefined)
        : Promise.resolve(undefined);
      cache.set(token, hit);
    }
    return hit;
  };

  const result: LatexDiagnostic[] = [];
  const seen = new Set<string>();
  for (const raw of scanLog(log)) {
    let file: string | undefined;
    if (raw.named !== undefined) file = await projectFile(raw.named);
    for (let i = raw.stack.length - 1; file === undefined && i >= 0; i--) {
      const token = raw.stack[i];
      if (token) file = await projectFile(token);
    }
    file ??= context.rootFile;
    const key = `${raw.severity}|${file}|${raw.line}|${raw.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ severity: raw.severity, message: raw.message, file, line: raw.line });
  }
  return result;
}
