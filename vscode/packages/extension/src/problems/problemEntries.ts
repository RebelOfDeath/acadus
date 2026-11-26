import path from 'node:path';
import { type LocatedProblem, locateProblems } from './manifestLocator';

/** A problem of the graph or the manifest, as the graph service reports it. */
export interface ProjectProblemLike {
  readonly message: string;
  readonly path?: string | null | undefined;
}

/**
 * The problems of a graph rebuild as Problems panel entries, by absolute file (parity items PRV-35, XC-04).
 * A problem without a file belongs to the manifest. Those in the manifest get the line of the producer,
 * artifact or syntax error they are about; those in other files (run records, a manuscript) go to the first
 * line, since they carry no position. The same message on the same line shows once.
 *
 * `readText` gives the text of a file (the editor's, when open) or `undefined` when it cannot be read; the
 * manifest problems then go to the first line.
 */
export async function diagnosticsForProblems(
  root: string,
  manifestFile: string,
  problems: readonly ProjectProblemLike[],
  readText: (file: string) => Promise<string | undefined>,
): Promise<Map<string, LocatedProblem[]>> {
  const byFile = new Map<string, ProjectProblemLike[]>();
  for (const problem of problems) {
    const file =
      problem.path === undefined || problem.path === null || problem.path === ''
        ? manifestFile
        : path.resolve(root, problem.path);
    const list = byFile.get(file) ?? [];
    list.push(problem);
    byFile.set(file, list);
  }
  const result = new Map<string, LocatedProblem[]>();
  for (const [file, list] of byFile) {
    let located: LocatedProblem[];
    if (path.resolve(file) === path.resolve(manifestFile)) {
      const text = await readText(file).catch(() => undefined);
      located =
        text === undefined
          ? list.map((problem) => ({ message: problem.message, line: 0 }))
          : locateProblems(text, list);
    } else {
      located = list.map((problem) => ({ message: problem.message, line: 0 }));
    }
    const seen = new Set<string>();
    result.set(
      file,
      located.filter((entry) => {
        const key = `${entry.line}\u0000${entry.message}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    );
  }
  return result;
}
