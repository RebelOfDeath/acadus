import {
  type ApplyEditsOptions,
  type Documents,
  type FileSystem,
  type TextEdit,
} from '../contracts';

/** The line-ending style of `raw`: CRLF when it contains `\r\n`, else LF. */
export function detectEol(raw: string): '\n' | '\r\n' {
  return raw.includes('\r\n') ? '\r\n' : '\n';
}

/** Replace every line ending with `\n`. */
export function normalizeEol(raw: string): string {
  return raw.replaceAll('\r\n', '\n');
}

/** Apply non-overlapping edits whose offsets all refer to `text`. Throws for overlapping or out-of-range edits. */
export function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let previousEnd = 0;
  let out = '';
  for (const edit of sorted) {
    if (edit.start < 0 || edit.end < edit.start || edit.end > text.length) {
      throw new RangeError(
        `Edit ${edit.start}..${edit.end} is outside the text (length ${text.length}).`,
      );
    }
    if (edit.start < previousEnd) throw new RangeError('Edits overlap.');
    out += text.slice(previousEnd, edit.start) + edit.newText;
    previousEnd = edit.end;
  }
  return out + text.slice(previousEnd);
}

/**
 * {@link Documents} for files on disk, with no editor: text is read from the file with line endings
 * normalised to `\n`, and written back in the file's own style. The extension's implementation reads open
 * editors first; this one is what runs under plain Node and in tests.
 */
export class FileDocuments implements Documents {
  constructor(protected readonly fs: FileSystem) {}

  async readText(path: string): Promise<string> {
    return normalizeEol(await this.fs.readText(path));
  }

  isDirty(_path: string): Promise<boolean> {
    return Promise.resolve(false);
  }

  async applyEdits(
    path: string,
    edits: readonly TextEdit[],
    options: ApplyEditsOptions & { expectedText?: string } = {},
  ): Promise<boolean> {
    const raw = await this.fs.readText(path);
    const eol = detectEol(raw);
    const text = normalizeEol(raw);
    if (options.expectedText !== undefined && options.expectedText !== text) return false;
    let next: string;
    try {
      next = applyTextEdits(text, edits);
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
    await this.fs.writeFileAtomic(path, eol === '\n' ? next : next.replaceAll('\n', eol));
    return true;
  }

  async replaceText(path: string, text: string, _options?: ApplyEditsOptions): Promise<void> {
    let eol: '\n' | '\r\n' = '\n';
    try {
      eol = detectEol(await this.fs.readText(path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const normalized = normalizeEol(text);
    await this.fs.writeFileAtomic(
      path,
      eol === '\n' ? normalized : normalized.replaceAll('\n', eol),
    );
  }

  save(_path: string): Promise<void> {
    return Promise.resolve();
  }
}
