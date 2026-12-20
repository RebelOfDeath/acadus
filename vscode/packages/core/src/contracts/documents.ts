/** One replacement in a document: offsets are UTF-16 code unit offsets into the text from {@link Documents.readText}. */
export interface TextEdit {
  start: number;
  end: number;
  newText: string;
}

export interface ApplyEditsOptions {
  /** Name of the undo step. */
  label?: string;
  /** Save the document after the edit. Default false for an open document, and files that are not open are always written. */
  save?: boolean;
}

/**
 * Text documents as the editor sees them. Replaces `FileDocumentManager`, `PsiDocumentManager` and
 * `WriteCommandAction`. The point of the seam: the plugin reads the text in the editor (unsaved changes
 * included) and edits the editor's document (one undo step), and a file that is not open is read and
 * written on disk.
 *
 * Line endings: `readText` returns the text with every line ending normalised to `\n`, as an IDE document
 * has it, and offsets in {@link TextEdit} refer to that normalised text. The host converts back when it
 * writes a file or document that uses CRLF, so a file keeps its line-ending style (decision L10).
 *
 * Paths are absolute and native.
 */
export interface Documents {
  /** The current text: the open editor's content, else the file's. Rejects with `ENOENT` when neither exists. */
  readText(path: string): Promise<string>;
  /** True when an open editor holds unsaved changes for the file. */
  isDirty(path: string): Promise<boolean>;
  /**
   * Apply edits to the document, all or none. Edits must not overlap; they are applied as if all offsets
   * refer to the text before any edit. Resolves `false` when the document changed since it was read
   * and the edits no longer fit (the caller re-reads and retries or reports).
   */
  applyEdits(
    path: string,
    edits: readonly TextEdit[],
    options?: ApplyEditsOptions & { expectedText?: string },
  ): Promise<boolean>;
  /** Replace the whole text of a document (creating the file if needed). */
  replaceText(path: string, text: string, options?: ApplyEditsOptions): Promise<void>;
  /** Save an open document if it has unsaved changes. Does nothing for a file that is not open. */
  save(path: string): Promise<void>;
}
