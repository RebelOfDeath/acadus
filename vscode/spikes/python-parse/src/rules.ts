/**
 * The decision rules of PythonArtifactHeuristics.kt (acadus-plugin, engine/), shared by every
 * parser backend. A backend only has to find calls and report, for each one, the callee name
 * (null when the callee is not a plain or dotted reference), the value of the first argument
 * that is a string literal (adjacent literals concatenated, f-string text kept as written), and
 * where the call starts.
 */

export type ArtifactKind = 'figure' | 'value';

export interface Candidate {
  kind: ArtifactKind;
  /** Path as written in the literal. */
  path: string;
  /** `fig_<stem>` for figures, `<stem>` for values. */
  suggestedId: string;
  /** 1-based line where the call expression starts. */
  line: number;
}

/** What a backend extracts from one call expression. */
export interface RawCall {
  calleeName: string | null;
  firstStringArg: string | null;
  line: number;
}

export interface Detector {
  readonly name: string;
  detect(source: string): Candidate[];
}

const FIGURE_CALLEE_NAMES = new Set(['savefig', 'write_image', 'imsave', 'imwrite', 'save']);
const VALUE_CALLEE_NAMES = new Set(['dump', 'dumps', 'to_json', 'to_csv', 'write_text', 'write', 'savetxt']);
const FIGURE_EXTENSIONS = new Set(['png', 'svg', 'pdf', 'jpg', 'jpeg']);
const VALUE_EXTENSIONS = new Set(['json', 'csv', 'tsv', 'txt']);

/** Kotlin `substringAfterLast(ch, "")`. */
function afterLast(s: string, ch: string): string {
  const i = s.lastIndexOf(ch);
  return i < 0 ? '' : s.slice(i + 1);
}

/** Kotlin `substringBeforeLast(ch)` (returns the whole string when absent). */
function beforeLast(s: string, ch: string): string {
  const i = s.lastIndexOf(ch);
  return i < 0 ? s : s.slice(0, i);
}

/** PythonArtifactHeuristics.fromCall. */
export function fromRawCall(call: RawCall): Candidate | null {
  const { calleeName, firstStringArg } = call;
  if (calleeName === null || firstStringArg === null) return null;
  if (firstStringArg.startsWith('/') || firstStringArg.startsWith('..')) return null;

  // Kotlin lowercase() is locale-independent; toLowerCase() agrees for these ASCII extensions.
  const ext = afterLast(firstStringArg, '.').toLowerCase();

  let kind: ArtifactKind;
  if (FIGURE_CALLEE_NAMES.has(calleeName) && FIGURE_EXTENSIONS.has(ext)) kind = 'figure';
  else if (VALUE_CALLEE_NAMES.has(calleeName) && VALUE_EXTENSIONS.has(ext)) kind = 'value';
  else if (FIGURE_EXTENSIONS.has(ext)) kind = 'figure';
  else if (VALUE_EXTENSIONS.has(ext)) kind = 'value';
  else return null;

  // Kotlin substringAfterLast('/') with its default returns the whole string when '/' is absent.
  const slash = firstStringArg.lastIndexOf('/');
  const stem = beforeLast(slash < 0 ? firstStringArg : firstStringArg.slice(slash + 1), '.');
  return {
    kind,
    path: firstStringArg,
    suggestedId: kind === 'figure' ? `fig_${stem}` : stem,
    line: call.line,
  };
}
