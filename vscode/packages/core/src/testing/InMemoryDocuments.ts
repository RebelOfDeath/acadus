import type { ApplyEditsOptions, FileSystem, TextEdit } from '../contracts';
import { applyTextEdits, detectEol, FileDocuments, normalizeEol } from '../node/FileDocuments';

interface OpenDocument {
  text: string;
  eol: '\n' | '\r\n';
  dirty: boolean;
}

/**
 * {@link Documents} over a file system, with a set of "open editors": an open document holds text that may
 * differ from the file (unsaved changes). Open one with `open`, change it with `typeInto`.
 */
export class InMemoryDocuments extends FileDocuments {
  private readonly open_ = new Map<string, OpenDocument>();
  /** Every `applyEdits` and `replaceText` call, for assertions. */
  readonly edits: { path: string; edits: readonly TextEdit[]; options?: ApplyEditsOptions }[] = [];

  constructor(fs: FileSystem) {
    super(fs);
  }

  /** Open the file in an "editor", with its saved text. */
  async open(path: string): Promise<void> {
    const raw = await this.fs.readText(path);
    this.open_.set(path, { text: normalizeEol(raw), eol: detectEol(raw), dirty: false });
  }

  /** Change the text of an open document without saving, as typing does. */
  typeInto(path: string, text: string): void {
    const doc = this.open_.get(path);
    if (!doc) throw new Error(`${path} is not open`);
    doc.text = normalizeEol(text);
    doc.dirty = true;
  }

  /** Close an open document, discarding unsaved changes. */
  close(path: string): void {
    this.open_.delete(path);
  }

  override async readText(path: string): Promise<string> {
    return this.open_.get(path)?.text ?? (await super.readText(path));
  }

  override isDirty(path: string): Promise<boolean> {
    return Promise.resolve(this.open_.get(path)?.dirty ?? false);
  }

  override async applyEdits(
    path: string,
    edits: readonly TextEdit[],
    options: ApplyEditsOptions & { expectedText?: string } = {},
  ): Promise<boolean> {
    this.edits.push({ path, edits, options });
    const doc = this.open_.get(path);
    if (!doc) return await super.applyEdits(path, edits, options);
    if (options.expectedText !== undefined && options.expectedText !== doc.text) return false;
    try {
      doc.text = applyTextEdits(doc.text, edits);
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
    doc.dirty = true;
    if (options.save) await this.save(path);
    return true;
  }

  override async replaceText(
    path: string,
    text: string,
    options?: ApplyEditsOptions,
  ): Promise<void> {
    this.edits.push({ path, edits: [], options });
    const doc = this.open_.get(path);
    if (!doc) {
      await super.replaceText(path, text, options);
      return;
    }
    doc.text = normalizeEol(text);
    doc.dirty = true;
    if (options?.save) await this.save(path);
  }

  override async save(path: string): Promise<void> {
    const doc = this.open_.get(path);
    if (!doc?.dirty) return;
    await this.fs.writeFileAtomic(
      path,
      doc.eol === '\n' ? doc.text : doc.text.replaceAll('\n', doc.eol),
    );
    doc.dirty = false;
  }
}
