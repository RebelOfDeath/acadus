import { createHash } from 'node:crypto';
import * as realFs from 'node:fs/promises';
import { symlink, utimes } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { isIgnoredFileName } from '../../src/contracts';
import { createDiskTree, FileSystemTree, NodeFileSystem, sha256Hash } from '../../src/node';
import { InMemoryFileSystem } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

async function collect(tree: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const item of tree) out.push(item);
  return out;
}

describe('sha256Hash', () => {
  it('matches the known digest of "abc"', () => {
    expect(sha256Hash('abc')).toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('hashes bytes and text the same way', () => {
    expect(sha256Hash(new TextEncoder().encode('ü'))).toBe(sha256Hash('ü'));
    expect(sha256Hash('')).toBe(`sha256:${createHash('sha256').update('').digest('hex')}`);
  });
});

describe('isIgnoredFileName', () => {
  it('ignores version control folders, caches and editor leftovers', () => {
    for (const name of [
      '.git',
      '__pycache__',
      '.DS_Store',
      'a.pyc',
      'b.pyo',
      'notes.txt~',
      'CVS',
    ]) {
      expect(isIgnoredFileName(name), name).toBe(true);
    }
    for (const name of ['main.tex', '.gitignore', 'git', 'pyc', '.acadus']) {
      expect(isIgnoredFileName(name), name).toBe(false);
    }
  });
});

describe('FileSystemTree on the disk', () => {
  const projects = useTempProjects();

  it('hashes a file, and returns null for a folder and for a missing path', async () => {
    const p = await projects.create(undefined, { files: { 'a/b.txt': 'abc' } });
    const tree = createDiskTree(p.dir);
    expect(await tree.fileHash('a/b.txt')).toBe(sha256Hash('abc'));
    expect(await tree.fileHash('a')).toBeNull();
    expect(await tree.fileHash('missing.txt')).toBeNull();
  });

  it('reports existence of files and folders', async () => {
    const p = await projects.create(undefined, { files: { 'a/b.txt': 'x' } });
    const tree = createDiskTree(p.dir);
    expect(await tree.exists('a')).toBe(true);
    expect(await tree.exists('a/b.txt')).toBe(true);
    expect(await tree.exists('a/c.txt')).toBe(false);
  });

  it('walks files in sorted order with / separators, skipping ignored names', async () => {
    const p = await projects.create(undefined, {
      files: {
        'z.txt': '1',
        'a/b.txt': '2',
        'a/deep/c.tex': '3',
        '.git/config': 'x',
        '__pycache__/m.pyc': 'x',
        'a/.DS_Store': 'x',
        'a/old.pyc': 'x',
        'backup.txt~': 'x',
        'ünï/файл 🧪.txt': '4',
      },
    });
    expect(await collect(createDiskTree(p.dir).walk())).toEqual([
      'a/b.txt',
      'a/deep/c.tex',
      'z.txt',
      'ünï/файл 🧪.txt',
    ]);
  });

  it.skipIf(process.platform === 'win32')(
    'does not enter symbolic links to folders but lists links to files',
    async () => {
      const p = await projects.create(undefined, {
        files: { 'real/inner.txt': 'x', 'f.txt': 'y' },
      });
      await symlink(p.resolve('real'), p.resolve('linkdir'));
      await symlink(p.resolve('f.txt'), p.resolve('linkfile'));
      await symlink(p.resolve('nowhere'), p.resolve('dangling'));
      expect(await collect(createDiskTree(p.dir).walk())).toEqual([
        'f.txt',
        'linkfile',
        'real/inner.txt',
      ]);
    },
  );

  it('walks an empty folder and a missing root without failing', async () => {
    const p = await projects.create();
    expect(await collect(createDiskTree(p.dir).walk())).toEqual([]);
    expect(await collect(createDiskTree(p.resolve('missing')).walk())).toEqual([]);
  });

  it('walks a project with thousands of files', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 3000; i++) files[`d${i % 30}/f${i}.txt`] = String(i);
    const p = await projects.create(undefined, { files });
    expect((await collect(createDiskTree(p.dir).walk())).length).toBe(3000);
  });

  it('keeps the cached hash for an old file and hashes a changed one again', async () => {
    const p = await projects.create(undefined, { files: { 'f.txt': 'one' } });
    const file = p.resolve('f.txt');
    const old = new Date(Date.now() - 60_000);
    await utimes(file, old, old);
    let reads = 0;
    const counting = new NodeFileSystem({
      ops: {
        // Hashing opens the file once and reads it in chunks.
        async open(...args: Parameters<typeof realFs.open>) {
          reads++;
          return await realFs.open(...args);
        },
      },
    });
    const tree = new FileSystemTree(counting, p.dir);
    const first = await tree.fileHash('f.txt');
    await tree.fileHash('f.txt');
    expect(reads).toBe(1);
    await new NodeFileSystem().writeFile(file, 'two!');
    await utimes(file, old, old);
    expect(await tree.fileHash('f.txt')).toBe(sha256Hash('two!'));
    expect(first).toBe(sha256Hash('one'));
    expect(reads).toBe(2);
  });

  it('does not cache a file written within the racy window', async () => {
    const p = await projects.create(undefined, { files: { 'f.txt': 'fresh' } });
    let reads = 0;
    const fs = new NodeFileSystem({
      ops: {
        // Hashing opens the file once and reads it in chunks.
        async open(...args: Parameters<typeof realFs.open>) {
          reads++;
          return await realFs.open(...args);
        },
      },
    });
    const tree = new FileSystemTree(fs, p.dir);
    await tree.fileHash('f.txt');
    await tree.fileHash('f.txt');
    expect(reads).toBe(2);
  });
});

describe('FileSystemTree over the in-memory file system', () => {
  it('gives the same answers as on disk', async () => {
    const fs = new InMemoryFileSystem({
      '/p/a.txt': 'abc',
      '/p/sub/b.txt': 'x',
      '/p/.git/HEAD': 'ref',
      '/p/m.pyc': 'x',
    });
    const tree = new FileSystemTree(fs, '/p');
    expect(await collect(tree.walk())).toEqual(['a.txt', 'sub/b.txt']);
    expect(await tree.fileHash('a.txt')).toBe(sha256Hash('abc'));
    expect(await tree.fileHash('sub')).toBeNull();
  });

  it('treats a file that vanishes between stat and read as missing', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.txt': 'abc' });
    fs.failNext('readFile', Object.assign(new Error('gone'), { code: 'ENOENT' }));
    expect(await new FileSystemTree(fs, '/p').fileHash('a.txt')).toBeNull();
  });
});
