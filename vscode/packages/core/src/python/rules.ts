/**
 * The decision rules of `PythonArtifactHeuristics.kt` (the PyCharm plugin, `engine/`), shared by every parser
 * backend. A backend only has to find calls and report, for each one, the callee name (`null` when the callee
 * is not a plain or dotted reference), the value of the first argument that is a string literal (adjacent
 * literals joined, f-string text kept as written) and where the call is.
 *
 * Name-based detection only: no type inference.
 */

export type ArtifactCandidateKind = 'figure' | 'value';

/** A place in a source text: zero-based line and UTF-16 column, as VS Code positions are. */
export interface SourcePosition {
  line: number;
  character: number;
}

export interface SourceRange {
  start: SourcePosition;
  end: SourcePosition;
}

/** An artifact-producing call. Kotlin: `ArtifactCandidate` (which carried the PSI call element instead of a range). */
export interface ArtifactCandidate {
  kind: ArtifactCandidateKind;
  /** The path as written in the literal. */
  path: string;
  /** `fig_<stem>` for a figure, `<stem>` for a value. */
  suggestedId: string;
  /** One-based line where the call expression starts. */
  line: number;
  /** The whole call expression. */
  range: SourceRange;
}

/** What a backend extracts from one call expression. */
export interface RawCall {
  calleeName: string | null;
  firstStringArg: string | null;
  range: SourceRange;
}

/** A parser backend. `detect` is synchronous once the backend exists. */
export interface PythonArtifactDetector {
  readonly name: string;
  /** Every artifact-producing call of `source`, in document order (outer calls before inner ones). */
  detect(source: string): ArtifactCandidate[];
  /**
   * The candidate of the nearest call that encloses the position (not the call itself when the position is on
   * a token of it: the nearest enclosing call), or `null` when that call is not a candidate or there is none.
   * Kotlin: `candidateAt`.
   */
  candidateAt(source: string, position: SourcePosition): ArtifactCandidate | null;
  dispose(): void;
}

const FIGURE_CALLEE_NAMES: ReadonlySet<string> = new Set([
  'savefig',
  'write_image',
  'imsave',
  'imwrite',
  'save',
]);
const VALUE_CALLEE_NAMES: ReadonlySet<string> = new Set([
  'dump',
  'dumps',
  'to_json',
  'to_csv',
  'write_text',
  'write',
  'savetxt',
]);
const FIGURE_EXTENSIONS: ReadonlySet<string> = new Set(['png', 'svg', 'pdf', 'jpg', 'jpeg']);
const VALUE_EXTENSIONS: ReadonlySet<string> = new Set(['json', 'csv', 'tsv', 'txt']);

/** Kotlin `substringAfterLast(ch, "")`. */
function afterLast(text: string, ch: string): string {
  const i = text.lastIndexOf(ch);
  return i < 0 ? '' : text.slice(i + 1);
}

/** Kotlin `substringBeforeLast(ch)`: the whole text when `ch` is absent. */
function beforeLast(text: string, ch: string): string {
  const i = text.lastIndexOf(ch);
  return i < 0 ? text : text.slice(0, i);
}

/**
 * `PythonArtifactHeuristics.fromCall`. A call qualifies when its callee is a name and its first string
 * literal argument is a project-relative path (not starting with `/` or `..`). Kind: a figure callee with a
 * figure extension is a figure, a value callee with a value extension is a value, otherwise the extension
 * alone decides and anything else disqualifies.
 */
export function fromRawCall(call: RawCall): ArtifactCandidate | null {
  const { calleeName, firstStringArg } = call;
  if (calleeName === null || firstStringArg === null) return null;
  if (firstStringArg.startsWith('/') || firstStringArg.startsWith('..')) return null;

  // Kotlin `lowercase()` is locale-independent; `toLowerCase()` agrees for these ASCII extensions.
  const ext = afterLast(firstStringArg, '.').toLowerCase();

  let kind: ArtifactCandidateKind;
  if (FIGURE_CALLEE_NAMES.has(calleeName) && FIGURE_EXTENSIONS.has(ext)) kind = 'figure';
  else if (VALUE_CALLEE_NAMES.has(calleeName) && VALUE_EXTENSIONS.has(ext)) kind = 'value';
  else if (FIGURE_EXTENSIONS.has(ext)) kind = 'figure';
  else if (VALUE_EXTENSIONS.has(ext)) kind = 'value';
  else return null;

  // Only `/` splits the file name (a backslash stays in the id), and a path without `/` is its own file name.
  const slash = firstStringArg.lastIndexOf('/');
  const stem = beforeLast(slash < 0 ? firstStringArg : firstStringArg.slice(slash + 1), '.');
  return {
    kind,
    path: firstStringArg,
    suggestedId: kind === 'figure' ? `fig_${stem}` : stem,
    line: call.range.start.line + 1,
    range: call.range,
  };
}
