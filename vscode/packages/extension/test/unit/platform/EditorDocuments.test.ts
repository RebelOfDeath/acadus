import { describe, expect, it } from 'vitest';
import { FileDocuments } from '@acadus/core';
import { InMemoryFileSystem } from '@acadus/core/testing';
import {
  type EditorHost,
  type EditorRangeEdit,
  EditorDocuments,
  type OpenDocument,
  offsetToPosition,
  withEol,
} from '../../../src/platform/EditorDocuments';

class FakeEditors implements EditorHost {
  readonly documents = new Map<string, { text: string; eol: '\n' | '\r\n'; dirty: boolean }>();
  readonly applied: { path: string; edits: readonly EditorRangeEdit[] }[] = [];
  readonly saved: string[] = [];
  refuse = false;

  open(path: string, text: string, eol: '\n' | '\r\n' = '\n', dirty = false): void {
    this.documents.set(path, { text: withEol(text, eol), eol, dirty });
  }

  find(path: string): OpenDocument | undefined {
    const doc = this.documents.get(path);
    return doc ? { text: doc.text, eol: doc.eol, isDirty: doc.dirty } : undefined;
  }

  applyRanges(path: string, edits: readonly EditorRangeEdit[]): Promise<boolean> {
    this.applied.push({ path, edits });
    if (this.refuse) return Promise.resolve(false);
    const doc = this.documents.get(path);
    if (!doc) return Promise.resolve(false);
    // Apply like the editor: ranges refer to the text as it was, in lines and columns.
    const lines = doc.text.split(doc.eol);
    const offsetOf = (p: { line: number; character: number }) =>
      lines.slice(0, p.line).reduce((sum, line) => sum + line.length + doc.eol.length, 0) +
      p.character;
    const sorted = [...edits].sort((a, b) => offsetOf(b.start) - offsetOf(a.start));
    let text = doc.text;
    for (const edit of sorted) {
      text = text.slice(0, offsetOf(edit.start)) + edit.newText + text.slice(offsetOf(edit.end));
    }
    doc.text = text;
    doc.dirty = true;
    return Promise.resolve(true);
  }

  save(path: string): Promise<boolean> {
    this.saved.push(path);
    const doc = this.documents.get(path);
    if (doc) doc.dirty = false;
    return Promise.resolve(true);
  }
}

function create(files: Record<string, string> = {}) {
  const fs = new InMemoryFileSystem(files);
  const editors = new FakeEditors();
  return { fs, editors, documents: new EditorDocuments(editors, new FileDocuments(fs)) };
}

describe('offsetToPosition', () => {
  it('maps offsets in text with \\n to line and column', () => {
    expect(offsetToPosition('', 0)).toEqual({ line: 0, character: 0 });
    expect(offsetToPosition('ab\ncd\n', 0)).toEqual({ line: 0, character: 0 });
    expect(offsetToPosition('ab\ncd\n', 2)).toEqual({ line: 0, character: 2 });
    expect(offsetToPosition('ab\ncd\n', 3)).toEqual({ line: 1, character: 0 });
    expect(offsetToPosition('ab\ncd\n', 5)).toEqual({ line: 1, character: 2 });
    expect(offsetToPosition('ab\ncd\n', 6)).toEqual({ line: 2, character: 0 });
  });

  it('counts UTF-16 code units, so astral characters take two columns', () => {
    expect(offsetToPosition('😀x\ny', 2)).toEqual({ line: 0, character: 2 });
    expect(offsetToPosition('😀x\ny', 4)).toEqual({ line: 1, character: 0 });
  });
});

describe('withEol', () => {
  it('converts to CRLF without doubling and leaves LF alone', () => {
    expect(withEol('a\nb', '\r\n')).toBe('a\r\nb');
    expect(withEol('a\r\nb', '\r\n')).toBe('a\r\nb');
    expect(withEol('a\r\nb', '\n')).toBe('a\nb');
  });
});

describe('EditorDocuments', () => {
  it('reads an open editor first, with line endings normalised, including unsaved text', async () => {
    const { documents, editors } = create({ '/p/a.tex': 'on disk\n' });
    editors.open('/p/a.tex', 'in editor\nline two\n', '\r\n', true);
    expect(await documents.readText('/p/a.tex')).toBe('in editor\nline two\n');
    expect(await documents.isDirty('/p/a.tex')).toBe(true);
  });

  it('reads the file when no editor holds it', async () => {
    const { documents } = create({ '/p/a.tex': 'one\r\ntwo\r\n' });
    expect(await documents.readText('/p/a.tex')).toBe('one\ntwo\n');
    expect(await documents.isDirty('/p/a.tex')).toBe(false);
    await expect(documents.readText('/p/missing.tex')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('applies several edits to an open document as one editor operation, in the document line ending', async () => {
    const { documents, editors } = create();
    editors.open('/p/a.tex', 'alpha\nbeta\ngamma\n', '\r\n');
    const text = await documents.readText('/p/a.tex');
    const ok = await documents.applyEdits(
      '/p/a.tex',
      [
        { start: text.indexOf('beta'), end: text.indexOf('beta') + 4, newText: 'B\nB' },
        { start: 0, end: 5, newText: 'ALPHA' },
      ],
      { expectedText: text },
    );
    expect(ok).toBe(true);
    expect(editors.applied).toHaveLength(1);
    expect(editors.applied[0]?.edits[0]?.newText).toBe('B\r\nB');
    expect(editors.documents.get('/p/a.tex')?.text).toBe('ALPHA\r\nB\r\nB\r\ngamma\r\n');
    expect(editors.saved).toEqual([]);
  });

  it('saves after the edit when asked', async () => {
    const { documents, editors } = create();
    editors.open('/p/a.tex', 'abc');
    await documents.applyEdits('/p/a.tex', [{ start: 0, end: 1, newText: 'X' }], { save: true });
    expect(editors.saved).toEqual(['/p/a.tex']);
  });

  it('answers false and changes nothing when the text moved on, or the edits are out of range or overlap', async () => {
    const { documents, editors } = create();
    editors.open('/p/a.tex', 'abc\n');
    expect(
      await documents.applyEdits('/p/a.tex', [{ start: 0, end: 1, newText: 'X' }], {
        expectedText: 'abd\n',
      }),
    ).toBe(false);
    expect(await documents.applyEdits('/p/a.tex', [{ start: 0, end: 99, newText: 'X' }])).toBe(
      false,
    );
    expect(
      await documents.applyEdits('/p/a.tex', [
        { start: 0, end: 2, newText: 'X' },
        { start: 1, end: 3, newText: 'Y' },
      ]),
    ).toBe(false);
    expect(editors.applied).toEqual([]);
  });

  it('answers false when the editor refuses the edit', async () => {
    const { documents, editors } = create();
    editors.open('/p/a.tex', 'abc');
    editors.refuse = true;
    expect(await documents.applyEdits('/p/a.tex', [{ start: 0, end: 1, newText: 'X' }])).toBe(
      false,
    );
  });

  it('edits a file that is not open on disk, keeping its CRLF style', async () => {
    const { documents, fs } = create({ '/p/a.tex': 'one\r\ntwo\r\n' });
    expect(await documents.applyEdits('/p/a.tex', [{ start: 0, end: 3, newText: '1' }])).toBe(true);
    expect(await fs.readText('/p/a.tex')).toBe('1\r\ntwo\r\n');
  });

  it('replaces the whole text of an open document, and creates a missing file on disk', async () => {
    const { documents, editors, fs } = create();
    editors.open('/p/a.tex', 'old\ntext\n', '\r\n');
    await documents.replaceText('/p/a.tex', 'new\n');
    expect(editors.documents.get('/p/a.tex')?.text).toBe('new\r\n');
    await documents.replaceText('/p/b.tex', 'created\n');
    expect(await fs.readText('/p/b.tex')).toBe('created\n');
    editors.refuse = true;
    await expect(documents.replaceText('/p/a.tex', 'x')).rejects.toThrow(/did not accept/);
  });

  it('saves only a document with unsaved changes', async () => {
    const { documents, editors } = create();
    editors.open('/p/clean.tex', 'x');
    editors.open('/p/dirty.tex', 'x', '\n', true);
    await documents.save('/p/clean.tex');
    await documents.save('/p/dirty.tex');
    await documents.save('/p/not-open.tex');
    expect(editors.saved).toEqual(['/p/dirty.tex']);
  });
});
