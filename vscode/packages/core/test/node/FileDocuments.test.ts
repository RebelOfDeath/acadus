import { describe, expect, it } from 'vitest';
import { applyTextEdits, detectEol, FileDocuments, normalizeEol } from '../../src/node';
import { InMemoryFileSystem } from '../../src/testing';

describe('line ending helpers', () => {
  it('detects CRLF and normalises it', () => {
    expect(detectEol('a\r\nb')).toBe('\r\n');
    expect(detectEol('a\nb')).toBe('\n');
    expect(detectEol('')).toBe('\n');
    expect(normalizeEol('a\r\nb\nc\r\n')).toBe('a\nb\nc\n');
  });
});

describe('applyTextEdits', () => {
  it('applies several edits against the original offsets, in any order', () => {
    expect(
      applyTextEdits('0123456789', [
        { start: 8, end: 9, newText: 'X' },
        { start: 1, end: 3, newText: '' },
        { start: 5, end: 5, newText: '--' },
      ]),
    ).toBe('03' + '4--567X9');
  });

  it('accepts adjacent edits, an insertion at the end, and an empty list', () => {
    expect(
      applyTextEdits('abc', [
        { start: 0, end: 1, newText: 'A' },
        { start: 1, end: 2, newText: 'B' },
      ]),
    ).toBe('ABc');
    expect(applyTextEdits('abc', [{ start: 3, end: 3, newText: '!' }])).toBe('abc!');
    expect(applyTextEdits('abc', [])).toBe('abc');
  });

  it('rejects overlapping and out-of-range edits', () => {
    expect(() =>
      applyTextEdits('abcdef', [
        { start: 0, end: 3, newText: '' },
        { start: 2, end: 4, newText: '' },
      ]),
    ).toThrow(RangeError);
    expect(() => applyTextEdits('abc', [{ start: 2, end: 9, newText: '' }])).toThrow(RangeError);
    expect(() => applyTextEdits('abc', [{ start: -1, end: 1, newText: '' }])).toThrow(RangeError);
    expect(() => applyTextEdits('abc', [{ start: 2, end: 1, newText: '' }])).toThrow(RangeError);
  });

  it('counts offsets in UTF-16 code units, so a surrogate pair takes two', () => {
    expect(applyTextEdits('a😀b', [{ start: 3, end: 4, newText: 'B' }])).toBe('a😀B');
  });
});

describe('FileDocuments', () => {
  it('reads text with line endings normalised', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'one\r\ntwo\r\n' });
    expect(await new FileDocuments(fs).readText('/p/a.tex')).toBe('one\ntwo\n');
  });

  it('applies edits to a CRLF file and keeps its line endings', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'one\r\ntwo\r\nthree\r\n' });
    const docs = new FileDocuments(fs);
    const ok = await docs.applyEdits('/p/a.tex', [{ start: 4, end: 7, newText: 'TWO\nand more' }]);
    expect(ok).toBe(true);
    expect(await fs.readText('/p/a.tex')).toBe('one\r\nTWO\r\nand more\r\nthree\r\n');
  });

  it('leaves an LF file with LF', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'a\nb' });
    await new FileDocuments(fs).applyEdits('/p/a.tex', [{ start: 0, end: 1, newText: 'x\ny' }]);
    expect(await fs.readText('/p/a.tex')).toBe('x\ny\nb');
  });

  it('refuses when the text changed since it was read (expectedText) or the edits no longer fit', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'hello' });
    const docs = new FileDocuments(fs);
    expect(
      await docs.applyEdits('/p/a.tex', [{ start: 0, end: 1, newText: 'J' }], {
        expectedText: 'other',
      }),
    ).toBe(false);
    expect(await docs.applyEdits('/p/a.tex', [{ start: 0, end: 99, newText: 'J' }])).toBe(false);
    expect(await fs.readText('/p/a.tex')).toBe('hello');
  });

  it('rejects for a file that does not exist', async () => {
    const docs = new FileDocuments(new InMemoryFileSystem());
    await expect(docs.applyEdits('/p/none.tex', [])).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('replaces text keeping the file style and creates a missing file', async () => {
    const fs = new InMemoryFileSystem({ '/p/crlf.tex': 'a\r\nb' });
    const docs = new FileDocuments(fs);
    await docs.replaceText('/p/crlf.tex', 'x\ny\nz');
    expect(await fs.readText('/p/crlf.tex')).toBe('x\r\ny\r\nz');
    await docs.replaceText('/p/new/file.tex', 'n\nm');
    expect(await fs.readText('/p/new/file.tex')).toBe('n\nm');
  });

  it('never reports dirty documents and saves nothing', async () => {
    const docs = new FileDocuments(new InMemoryFileSystem({ '/p/a': 'x' }));
    expect(await docs.isDirty('/p/a')).toBe(false);
    await expect(docs.save('/p/a')).resolves.toBeUndefined();
  });

  it('writes atomically: a failing write leaves the file as it was', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'safe' });
    fs.failNext('rename');
    await expect(
      new FileDocuments(fs).applyEdits('/p/a.tex', [{ start: 0, end: 4, newText: 'changed' }]),
    ).rejects.toBeInstanceOf(Error);
    expect(await fs.readText('/p/a.tex')).toBe('safe');
    expect(fs.paths().filter((p) => p.endsWith('.tmp'))).toEqual([]);
  });
});
