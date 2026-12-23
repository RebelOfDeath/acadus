/** Keeping an editor on its picture while the text around it changes. No `vscode` import. */

/** One replacement, as `TextDocumentContentChangeEvent` has it: offsets into the text before the change. */
export interface TextChange {
  readonly rangeOffset: number;
  readonly rangeLength: number;
  readonly text: string;
}

export interface Followed {
  /** Which picture of the document. */
  readonly index: number;
  /** Offset of its `\begin`. */
  readonly anchor: number;
}

/**
 * The picture that `before` showed, after `changes`. `starts` are the offsets of the pictures afterwards. When
 * a change replaced the `\begin` itself, the place in the document decides.
 */
export function followPicture(
  before: Followed,
  changes: readonly TextChange[],
  starts: readonly number[],
): Followed {
  let anchor: number | undefined = before.anchor;
  // The editor lists the changes from the end of the document to its start, so each offset is still right.
  for (const change of [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
    if (anchor === undefined) break;
    if (change.rangeOffset + change.rangeLength <= anchor)
      anchor += change.text.length - change.rangeLength;
    else if (change.rangeOffset <= anchor) anchor = undefined;
  }
  let index = anchor === undefined ? -1 : starts.indexOf(anchor);
  if (index >= 0) return { index, anchor: anchor as number };
  index = Math.max(0, Math.min(before.index, starts.length - 1));
  // A `\begin` that no change touched is still there: the picture is half typed and will be one again.
  return { index, anchor: starts.length === 0 ? 0 : (anchor ?? (starts[index] as number)) };
}

/** The picture that holds `offset`, else the next one, else the last. */
export function pictureAt(
  pictures: readonly { from: number; to: number }[],
  offset: number,
): number {
  const found = pictures.findIndex((picture) => offset <= picture.to);
  return found < 0 ? Math.max(0, pictures.length - 1) : found;
}

/** A version of a document that only rises, also when the editor closes the document and opens it again. */
export class DocumentVersions {
  private readonly seen = new Map<string, { text: string; version: number }>();

  of(key: string, text: string): number {
    const known = this.seen.get(key);
    if (known?.text === text) return known.version;
    const version = (known?.version ?? 0) + 1;
    this.seen.set(key, { text, version });
    return version;
  }
}
