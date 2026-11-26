import { describe, expect, it } from 'vitest';
import { InMemoryDocuments, InMemoryFileSystem } from '../../src/testing';

describe('InMemoryFileSystem', () => {
  it('hashFile gives the SHA-256 of the bytes and fails like readFile', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.txt': 'abc', '/p/empty': '' });
    expect(await fs.hashFile('/p/a.txt')).toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(await fs.hashFile('/p/empty')).toBe(
      'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    await expect(fs.hashFile('/p/missing')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.hashFile('/p')).rejects.toMatchObject({ code: 'EISDIR' });
  });

  it('createExclusive creates once, makes parents, and fails with EEXIST afterwards', async () => {
    const fs = new InMemoryFileSystem();
    await fs.createExclusive('/p/a/claim.json', '');
    expect(await fs.readText('/p/a/claim.json')).toBe('');
    await expect(fs.createExclusive('/p/a/claim.json', 'x')).rejects.toMatchObject({
      code: 'EEXIST',
    });
    await expect(fs.createExclusive('/p/a', 'x')).rejects.toMatchObject({ code: 'EEXIST' });
    fs.failNext('writeFile');
    await expect(fs.createExclusive('/p/other', 'x')).rejects.toThrow('EIO');
    expect(await fs.stat('/p/other')).toBeUndefined();
  });

  it('reads what it was given, with CRLF and unicode intact', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.txt': 'ü\r\n项目' });
    expect(await fs.readText('/p/a.txt')).toBe('ü\r\n项目');
    expect([...(await fs.readFile('/p/a.txt'))].length).toBeGreaterThan(5);
  });

  it('creates parent folders on write unless told not to, and rejects missing paths with ENOENT', async () => {
    const fs = new InMemoryFileSystem();
    await fs.writeFile('/a/b/c.txt', 'x');
    expect(await fs.readText('/a/b/c.txt')).toBe('x');
    await expect(fs.writeFile('/nope/c.txt', 'x', { createParents: false })).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(fs.readText('/nope.txt')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects reading a folder and listing a file', async () => {
    const fs = new InMemoryFileSystem({ '/d/f.txt': 'x' });
    await expect(fs.readFile('/d')).rejects.toMatchObject({ code: 'EISDIR' });
    await expect(fs.readDir('/d/f.txt')).rejects.toMatchObject({ code: 'ENOTDIR' });
  });

  it('lists a folder with types and no grandchildren', async () => {
    const fs = new InMemoryFileSystem({ '/d/f.txt': 'x', '/d/sub/g.txt': 'y' });
    fs.symlink('f.txt', '/d/link');
    const entries = (await fs.readDir('/d')).sort((a, b) => a.name.localeCompare(b.name));
    expect(entries).toEqual([
      { name: 'f.txt', type: 'file' },
      { name: 'link', type: 'symlink' },
      { name: 'sub', type: 'directory' },
    ]);
  });

  it('follows symbolic links in stat and readFile but not in lstat, and handles loops and dangling links', async () => {
    const fs = new InMemoryFileSystem({ '/d/f.txt': 'content' });
    fs.symlink('f.txt', '/d/link');
    fs.symlink('/nowhere', '/d/dangling');
    fs.symlink('loop2', '/d/loop1');
    fs.symlink('loop1', '/d/loop2');
    expect(await fs.readText('/d/link')).toBe('content');
    expect((await fs.stat('/d/link'))?.type).toBe('file');
    expect((await fs.lstat('/d/link'))?.type).toBe('symlink');
    expect(await fs.stat('/d/dangling')).toBeUndefined();
    expect(await fs.stat('/d/loop1')).toBeUndefined();
  });

  it('renames files and folders with their content, and replaces a file', async () => {
    const fs = new InMemoryFileSystem({ '/d/a.txt': 'A', '/d/b.txt': 'B', '/src/x/y.txt': 'Y' });
    await fs.rename('/d/a.txt', '/d/b.txt');
    expect(await fs.readText('/d/b.txt')).toBe('A');
    await fs.rename('/src', '/moved');
    expect(await fs.readText('/moved/x/y.txt')).toBe('Y');
    expect(await fs.stat('/src')).toBeUndefined();
  });

  it('copies recursively and refuses a folder without recursive', async () => {
    const fs = new InMemoryFileSystem({ '/s/a/b.txt': 'b' });
    await fs.copy('/s', '/t', { recursive: true });
    expect(await fs.readText('/t/a/b.txt')).toBe('b');
    await expect(fs.copy('/s', '/u')).rejects.toMatchObject({ code: 'EISDIR' });
  });

  it('removes with the same rules as the real one', async () => {
    const fs = new InMemoryFileSystem({ '/d/f.txt': 'x' });
    await expect(fs.remove('/d')).rejects.toMatchObject({ code: 'ENOTEMPTY' });
    await fs.remove('/d', { recursive: true });
    await expect(fs.remove('/d')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.remove('/d', { force: true })).resolves.toBeUndefined();
  });

  it('refuses relative paths and accepts backslashes as separators', async () => {
    const fs = new InMemoryFileSystem();
    await expect(fs.readText('relative.txt')).rejects.toThrow(/absolute/);
    await fs.writeFile('/a\\b.txt', 'x');
    expect(await fs.readText('/a/b.txt')).toBe('x');
  });

  it('makes distinct temporary folders', async () => {
    const fs = new InMemoryFileSystem();
    const a = await fs.makeTempDir('acadus-');
    const b = await fs.makeTempDir('acadus-');
    expect(a).not.toBe(b);
    expect((await fs.stat(a))?.type).toBe('directory');
  });

  it('writes atomically through a temporary file that is removed afterwards', async () => {
    const fs = new InMemoryFileSystem({ '/p/f.txt': 'old' });
    await fs.writeFileAtomic('/p/f.txt', 'new');
    expect(await fs.readText('/p/f.txt')).toBe('new');
    expect(fs.paths()).toEqual(['/p', '/p/f.txt']);
    expect(fs.writes.some((w) => w.endsWith('.tmp'))).toBe(true);
  });

  it('injects a failure once: a failed write or rename leaves the target and no temporary file', async () => {
    const fs = new InMemoryFileSystem({ '/p/f.txt': 'old' });
    fs.failNext('writeFile');
    await expect(fs.writeFileAtomic('/p/f.txt', 'new')).rejects.toMatchObject({ code: 'EIO' });
    fs.failNext('rename', Object.assign(new Error('EXDEV'), { code: 'EXDEV' }));
    await expect(fs.writeFileAtomic('/p/f.txt', 'new')).rejects.toMatchObject({ code: 'EXDEV' });
    expect(await fs.readText('/p/f.txt')).toBe('old');
    expect(fs.paths()).toEqual(['/p', '/p/f.txt']);
    await fs.writeFileAtomic('/p/f.txt', 'works again');
    expect(await fs.readText('/p/f.txt')).toBe('works again');
  });

  it('keeps modification times from its own counter, and touch sets one', async () => {
    const fs = new InMemoryFileSystem({ '/p/a': 'x' });
    const before = (await fs.stat('/p/a'))?.mtimeMs ?? 0;
    await fs.writeFile('/p/a', 'y');
    expect((await fs.stat('/p/a'))?.mtimeMs).toBeGreaterThan(before);
    fs.touch('/p/a', 42);
    expect((await fs.stat('/p/a'))?.mtimeMs).toBe(42);
  });
});

describe('InMemoryDocuments', () => {
  it('reads an open document with its unsaved text and reports it dirty until saved', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'saved\r\ntext' });
    const docs = new InMemoryDocuments(fs);
    expect(await docs.readText('/p/a.tex')).toBe('saved\ntext');
    await docs.open('/p/a.tex');
    docs.typeInto('/p/a.tex', 'unsaved\ntext');
    expect(await docs.readText('/p/a.tex')).toBe('unsaved\ntext');
    expect(await docs.isDirty('/p/a.tex')).toBe(true);
    await docs.save('/p/a.tex');
    expect(await docs.isDirty('/p/a.tex')).toBe(false);
    expect(await fs.readText('/p/a.tex')).toBe('unsaved\r\ntext');
  });

  it('applies edits to the open document, not the file, until saved', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'hello world' });
    const docs = new InMemoryDocuments(fs);
    await docs.open('/p/a.tex');
    expect(await docs.applyEdits('/p/a.tex', [{ start: 0, end: 5, newText: 'HELLO' }])).toBe(true);
    expect(await docs.readText('/p/a.tex')).toBe('HELLO world');
    expect(await fs.readText('/p/a.tex')).toBe('hello world');
    expect(
      await docs.applyEdits('/p/a.tex', [{ start: 6, end: 11, newText: 'there' }], { save: true }),
    ).toBe(true);
    expect(await fs.readText('/p/a.tex')).toBe('HELLO there');
  });

  it('refuses edits when the expected text is stale', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'abc' });
    const docs = new InMemoryDocuments(fs);
    await docs.open('/p/a.tex');
    docs.typeInto('/p/a.tex', 'abcd');
    expect(
      await docs.applyEdits('/p/a.tex', [{ start: 0, end: 1, newText: 'X' }], {
        expectedText: 'abc',
      }),
    ).toBe(false);
  });

  it('writes to the file when the document is not open, and drops unsaved text on close', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'abc' });
    const docs = new InMemoryDocuments(fs);
    await docs.applyEdits('/p/a.tex', [{ start: 0, end: 1, newText: 'X' }]);
    expect(await fs.readText('/p/a.tex')).toBe('Xbc');
    await docs.open('/p/a.tex');
    docs.typeInto('/p/a.tex', 'typed');
    docs.close('/p/a.tex');
    expect(await docs.readText('/p/a.tex')).toBe('Xbc');
    expect(docs.edits).toHaveLength(1);
  });

  it('replaces the text of an open document and of a closed one', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'one' });
    const docs = new InMemoryDocuments(fs);
    await docs.open('/p/a.tex');
    await docs.replaceText('/p/a.tex', 'two');
    expect(await docs.isDirty('/p/a.tex')).toBe(true);
    await docs.replaceText('/p/b.tex', 'new file');
    expect(await fs.readText('/p/b.tex')).toBe('new file');
  });

  it('save does nothing for a document that is not open or not dirty', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'x' });
    const docs = new InMemoryDocuments(fs);
    await docs.save('/p/a.tex');
    await docs.open('/p/a.tex');
    fs.failNext('rename');
    await docs.save('/p/a.tex');
    expect(await fs.readText('/p/a.tex')).toBe('x');
    expect(() => docs.typeInto('/p/missing', 'x')).toThrow('not open');
  });
});
