import type { ProjectSnapshot } from '../ProjectModel';
import { reasonText } from '../reasons';
import { positionFromOffset } from './navigation';

export interface DiagnosticSpec {
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly start: { readonly line: number; readonly character: number };
  readonly end: { readonly line: number; readonly character: number };
  /** `unknown-artifact`, `stale-artifact` or `manifest-problem`. */
  readonly code: string;
}

/** Diagnostics by project-relative file, in the order they were found. */
export type DiagnosticsByFile = ReadonlyMap<string, readonly DiagnosticSpec[]>;

export const MANIFEST_FILE = '.acadus/manifest.yaml';

/**
 * The Problems panel entries for a snapshot (parity item PRV-35): an error for each manifest or graph problem
 * and for each binding whose artifact is not declared, and a warning for each binding of a stale artifact.
 * `readText` gives the text a file has in the editor (offsets refer to it), or `undefined` when it cannot be
 * read, in which case the diagnostic goes to the first line.
 */
export async function computeDiagnostics(
  snapshot: ProjectSnapshot,
  readText: (path: string) => Promise<string | undefined>,
): Promise<DiagnosticsByFile> {
  const result = new Map<string, DiagnosticSpec[]>();
  const add = (file: string, spec: DiagnosticSpec) => {
    const list = result.get(file) ?? [];
    list.push(spec);
    result.set(file, list);
  };
  const texts = new Map<string, Promise<string | undefined>>();
  const text = (file: string) => {
    let cached = texts.get(file);
    if (!cached) texts.set(file, (cached = readText(file).catch(() => undefined)));
    return cached;
  };
  const rangeOf = async (file: string, startOffset: number, endOffset: number) => {
    const content = await text(file);
    if (content === undefined) {
      return { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    }
    return {
      start: positionFromOffset(content, startOffset),
      end: positionFromOffset(content, Math.max(startOffset, endOffset)),
    };
  };

  const zero = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  for (const problem of snapshot.problems) {
    add(problem.path || MANIFEST_FILE, {
      severity: 'error',
      message: problem.message,
      code: 'manifest-problem',
      ...zero,
    });
  }

  const declared = new Set(snapshot.graph.producers.flatMap((p) => p.artifacts.map((a) => a.id)));
  const staleReason = new Map(
    snapshot.stale.filter((s) => s.reason !== 'NONE').map((s) => [s.artifactId, s.reason] as const),
  );
  for (const binding of snapshot.graph.bindings) {
    if (!declared.has(binding.artifactId)) {
      add(binding.manuscriptPath, {
        severity: 'error',
        message: `'${binding.artifactId}' is used here but not declared in the manifest.`,
        code: 'unknown-artifact',
        ...(await rangeOf(binding.manuscriptPath, binding.startOffset, binding.endOffset)),
      });
      continue;
    }
    const reason = staleReason.get(binding.artifactId);
    if (reason) {
      add(binding.manuscriptPath, {
        severity: 'warning',
        message: `'${binding.artifactId}' is out of date: ${reasonText(reason).toLowerCase()}.`,
        code: 'stale-artifact',
        ...(await rangeOf(binding.manuscriptPath, binding.startOffset, binding.endOffset)),
      });
    }
  }
  return result;
}
