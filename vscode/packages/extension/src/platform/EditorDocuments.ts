import {
  type ApplyEditsOptions,
  applyTextEdits,
  type Documents,
  normalizeEol,
  type TextEdit,
} from '@acadus/core';

/** A zero-based position, as the editor uses it. */
export interface EditorPosition {
  readonly line: number;
  readonly character: number;
}

export interface EditorRangeEdit {
  readonly start: EditorPosition;
  readonly end: EditorPosition;
  readonly newText: string;
}

/** An open text document as the editor holds it. `text` has the document's own line endings. */
export interface OpenDocument {
  readonly text: string;
  readonly eol: '\n' | '\r\n';
  readonly isDirty: boolean;
}

/** The editor operations {@link EditorDocuments} needs. The extension implements them over `vscode.workspace`. */
export interface EditorHost {
  /** The open document for an absolute native path, or `undefined` when no editor holds it. */
  find(path: string): OpenDocument | undefined;
  /** Replace ranges in an open document as one undo step. `false` when the editor refused. */
  applyRanges(path: string, edits: readonly EditorRangeEdit[]): Promise<boolean>;
  /** Save an open document. */
  save(path: string): Promise<boolean>;
}

/**
 * The position of `offset` in `normalized` (text with `\n` only). Columns do not depend on the line
 * ending, so the position is the same for a CRLF document (decision L10).
 */
export function offsetToPosition(normalized: string, offset: number): EditorPosition {
  let line = 0;
  let lineStart = 0;
  for (
    let i = normalized.indexOf('\n');
    i !== -1 && i < offset;
    i = normalized.indexOf('\n', i + 1)
  ) {
    line += 1;
    lineStart = i + 1;
  }
  return { line, character: offset - lineStart };
}

/** Convert `\n` in `text` to `eol`. Text that already holds `\r\n` is normalised first, so no `\r\r\n` appears. */
export function withEol(text: string, eol: '\n' | '\r\n'): string {
  const normalized = normalizeEol(text);
  return eol === '\n' ? normalized : normalized.replaceAll('\n', '\r\n');
}

/**
 * {@link Documents} that reads open editors first (unsaved text included) and falls back to a
 * file-backed implementation for files that are not open. Edits to an open document go through the editor
 * as one undo step; offsets refer to the text with `\n` only (decision L10).
 */
export class EditorDocuments implements Documents {
  constructor(
    private readonly editors: EditorHost,
    private readonly files: Documents,
  ) {}

  async readText(path: string): Promise<string> {
    const open = this.editors.find(path);
    return open ? normalizeEol(open.text) : await this.files.readText(path);
  }

  isDirty(path: string): Promise<boolean> {
    return Promise.resolve(this.editors.find(path)?.isDirty ?? false);
  }

  async applyEdits(
    path: string,
    edits: readonly TextEdit[],
    options: ApplyEditsOptions & { expectedText?: string } = {},
  ): Promise<boolean> {
    const open = this.editors.find(path);
    if (!open) return await this.files.applyEdits(path, edits, options);
    const text = normalizeEol(open.text);
    if (options.expectedText !== undefined && options.expectedText !== text) return false;
    try {
      // Validates range and overlap exactly as the file-backed implementation does.
      applyTextEdits(text, edits);
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
    const ranged: EditorRangeEdit[] = edits.map((edit) => ({
      start: offsetToPosition(text, edit.start),
      end: offsetToPosition(text, edit.end),
      newText: withEol(edit.newText, open.eol),
    }));
    const applied = await this.editors.applyRanges(path, ranged);
    if (applied && options.save) await this.editors.save(path);
    return applied;
  }

  async replaceText(path: string, text: string, options: ApplyEditsOptions = {}): Promise<void> {
    const open = this.editors.find(path);
    if (!open) {
      await this.files.replaceText(path, text, options);
      return;
    }
    const current = normalizeEol(open.text);
    const applied = await this.editors.applyRanges(path, [
      {
        start: { line: 0, character: 0 },
        end: offsetToPosition(current, current.length),
        newText: withEol(text, open.eol),
      },
    ]);
    if (!applied) throw new Error(`The editor did not accept the new text for ${path}.`);
    if (options.save) await this.editors.save(path);
  }

  async save(path: string): Promise<void> {
    const open = this.editors.find(path);
    if (open?.isDirty) await this.editors.save(path);
  }
}
