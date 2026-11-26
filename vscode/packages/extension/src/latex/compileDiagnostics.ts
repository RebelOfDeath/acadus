import type { LatexDiagnostic } from '@acadus/core';

/** One problem on a line of a file, as the Problems panel shows it. `line` is 1-based. */
export interface FileProblem {
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly line: number;
}

/**
 * The diagnostics of a compile grouped by file (decision L13), each file's problems in line order and
 * without repeats (the same message on the same line twice shows once). An entry without a usable line is
 * dropped, since the Problems panel needs a place.
 */
export function groupDiagnostics(
  diagnostics: readonly LatexDiagnostic[] | undefined,
): Map<string, FileProblem[]> {
  const byFile = new Map<string, FileProblem[]>();
  const seen = new Set<string>();
  for (const diagnostic of diagnostics ?? []) {
    if (!Number.isInteger(diagnostic.line) || diagnostic.line < 1 || diagnostic.file === '')
      continue;
    const key = `${diagnostic.file}\u0000${diagnostic.line}\u0000${diagnostic.severity}\u0000${diagnostic.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = byFile.get(diagnostic.file) ?? [];
    list.push({
      severity: diagnostic.severity,
      message: diagnostic.message,
      line: diagnostic.line,
    });
    byFile.set(diagnostic.file, list);
  }
  for (const list of byFile.values()) list.sort((a, b) => a.line - b.line);
  return byFile;
}

/** The `.log` file of a root document: `main.tex` becomes `main.log` in the same folder. */
export function logPathOf(rootFile: string): string | null {
  if (rootFile === '') return null;
  return rootFile.replace(/\.tex$/i, '') + '.log';
}
