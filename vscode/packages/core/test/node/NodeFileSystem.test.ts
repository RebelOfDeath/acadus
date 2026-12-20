import { createHash } from 'node:crypto';
import { readdir, symlink, writeFile as nodeWriteFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeFileSystem } from '../../src/node';
import { useTempProjects } from '../../src/testing/vitest';

describe('NodeFileSystem', () => {
  const projects = useTempProjects();
  const fs = new NodeFileSystem();

  async function dir(hostile = false) {
    return await projects.create(undefined, { hostileName: hostile });
  }

  it('reads and writes text and bytes, keeping CRLF and a BOM as they are', async () => {
    const p = await dir();
    await fs.writeFile(p.resolve('a.txt'), '﻿line1\r\nline2\r\n');
    expect(await fs.readText(p.resolve('a.txt'))).toBe('﻿line1\r\nline2\r\n');
    await fs.writeFile(p.resolve('b.bin'), new Uint8Array([0, 255, 13, 10]));
    expect([...(await fs.readFile(p.resolve('b.bin')))]).toEqual([0, 255, 13, 10]);
  });

  it('works in a folder with spaces and unicode, and with unicode file names', async () => {
    const p = await dir(true);
    const file = p.resolve('données 数据 🧪.txt');
    await fs.writeFileAtomic(file, 'ok');
    expect(await fs.readText(file)).toBe('ok');
    expect((await fs.readDir(p.dir)).map((e) => e.name)).toEqual(['données 数据 🧪.txt']);
  });

  it('creates missing parent folders unless told not to', async () => {
    const p = await dir();
    await fs.writeFile(p.resolve('x/y/z.txt'), 'deep');
    expect(await fs.readText(p.resolve('x/y/z.txt'))).toBe('deep');
    await expect(
      fs.writeFile(p.resolve('missing/z.txt'), 'no', { createParents: false }),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reports ENOENT for a missing file', async () => {
    const p = await dir();
    await expect(fs.readText(p.resolve('nope.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  describe('hashFile', () => {
    const sha = (bytes: Uint8Array): string =>
      `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

    it('gives the SHA-256 of the bytes for sizes around the chunk size', async () => {
      const project = await dir(true);
      for (const size of [0, 1, 65535, 65536, 65537, 131072, 5_000_001]) {
        const bytes = Buffer.alloc(size);
        for (let i = 0; i < size; i += 4099) bytes[i] = (i * 31) % 251;
        const file = path.join(project.dir, `f${size}.bin`);
        await nodeWriteFile(file, bytes);
        expect(await fs.hashFile(file), String(size)).toBe(sha(bytes));
      }
    });

    it('hashes text with CRLF, a BOM and invalid UTF-8 as bytes', async () => {
      const project = await dir();
      const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a, 0xff, 0x0d]);
      const file = path.join(project.dir, 'odd.txt');
      await nodeWriteFile(file, bytes);
      expect(await fs.hashFile(file)).toBe(sha(bytes));
    });

    it('follows a link to a file and rejects a missing file and a folder', async () => {
      const project = await dir();
      const file = path.join(project.dir, 'real.txt');
      await nodeWriteFile(file, 'abc');
      await symlink(file, path.join(project.dir, 'link.txt'));
      expect(await fs.hashFile(path.join(project.dir, 'link.txt'))).toBe(sha(Buffer.from('abc')));
      await expect(fs.hashFile(path.join(project.dir, 'missing'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await expect(fs.hashFile(project.dir)).rejects.toMatchObject({ code: 'EISDIR' });
    });

    it('hashes a large file without one long block: the event loop runs between chunks', async () => {
      const project = await dir();
      const file = path.join(project.dir, 'large.bin');
      const size = 64 * 1024 * 1024;
      await nodeWriteFile(file, Buffer.alloc(size, 7));
      let ticks = 0;
      let longestGap = 0;
      let last = performance.now();
      let running = true;
      const ticker = (async () => {
        while (running) {
          await new Promise<void>((resolve) => setImmediate(resolve));
          const now = performance.now();
          longestGap = Math.max(longestGap, now - last);
          last = now;
          ticks++;
        }
      })();
      const hash = await fs.hashFile(file);
      running = false;
      await ticker;
      expect(hash).toBe(sha(Buffer.alloc(size, 7)));
      // 1024 chunks of 64 KiB: the loop turned many times, and no turn waited for the whole file.
      expect(ticks).toBeGreaterThan(200);
      expect(longestGap).toBeLessThan(150);
    }, 60_000);
  });

  describe('createExclusive', () => {
    it('creates the file and its parents, and fails with EEXIST when the path exists', async () => {
      const project = await dir(true);
      const file = path.join(project.dir, 'a', 'b', 'claim.json');
      await fs.createExclusive(file, '');
      expect(await fs.readText(file)).toBe('');
      await expect(fs.createExclusive(file, 'other')).rejects.toMatchObject({ code: 'EEXIST' });
      expect(await fs.readText(file)).toBe('');
      await expect(fs.createExclusive(path.join(project.dir, 'a'), 'x')).rejects.toMatchObject({
        code: 'EEXIST',
      });
    });

    it('lets exactly one of many concurrent callers win', async () => {
      const project = await dir();
      const file = path.join(project.dir, 'claim');
      const results = await Promise.allSettled(
        Array.from({ length: 30 }, (_, i) => fs.createExclusive(file, `caller ${i}`)),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await fs.readText(file)).toMatch(/^caller \d+$/);
    });

    it('does not follow a dangling link', async () => {
      const project = await dir();
      const link = path.join(project.dir, 'link');
      await symlink(path.join(project.dir, 'missing'), link);
      await expect(fs.createExclusive(link, 'x')).rejects.toMatchObject({ code: 'EEXIST' });
    });
  });

  describe('writeFileAtomic', () => {
    it('creates the target folder when it is missing', async () => {
      const p = await dir();
      await fs.writeFileAtomic(p.resolve('new/dir/file.json'), '{}');
      expect(await fs.readText(p.resolve('new/dir/file.json'))).toBe('{}');
    });

    it('replaces an existing file and leaves no temporary file', async () => {
      const p = await dir();
      await fs.writeFileAtomic(p.resolve('f.txt'), 'one');
      await fs.writeFileAtomic(p.resolve('f.txt'), 'two');
      expect(await fs.readText(p.resolve('f.txt'))).toBe('two');
      expect(await readdir(p.dir)).toEqual(['f.txt']);
    });

    it('keeps the old content and removes the temporary file when the write fails half way', async () => {
      const p = await dir();
      await fs.writeFileAtomic(p.resolve('f.txt'), 'old content');
      const failing = new NodeFileSystem({
        ops: {
          async writeFile(target, data) {
            // Half of the data reaches the disk, then the disk gives up.
            await nodeWriteFile(target, String(data as string).slice(0, 3));
            throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
          },
        },
      });
      await expect(
        failing.writeFileAtomic(p.resolve('f.txt'), 'new content'),
      ).rejects.toMatchObject({
        code: 'ENOSPC',
      });
      expect(await fs.readText(p.resolve('f.txt'))).toBe('old content');
      expect(await readdir(p.dir)).toEqual(['f.txt']);
    });

    it('keeps the old content and removes the temporary file when the rename fails', async () => {
      const p = await dir();
      await fs.writeFileAtomic(p.resolve('f.txt'), 'old');
      const failing = new NodeFileSystem({
        ops: {
          async rename() {
            throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
          },
        },
      });
      await expect(failing.writeFileAtomic(p.resolve('f.txt'), 'new')).rejects.toMatchObject({
        code: 'EXDEV',
      });
      expect(await fs.readText(p.resolve('f.txt'))).toBe('old');
      expect(await readdir(p.dir)).toEqual(['f.txt']);
    });

    it('fails and cleans up when the target is a folder', async () => {
      const p = await dir();
      await fs.mkdir(p.resolve('target'));
      await fs.writeFile(p.resolve('target/inner.txt'), 'x');
      await expect(fs.writeFileAtomic(p.resolve('target'), 'data')).rejects.toBeInstanceOf(Error);
      expect((await readdir(p.dir)).sort()).toEqual(['target']);
    });

    it('fails when a parent path component is a file', async () => {
      const p = await dir();
      await fs.writeFile(p.resolve('afile'), 'x');
      await expect(fs.writeFileAtomic(p.resolve('afile/child.txt'), 'y')).rejects.toBeInstanceOf(
        Error,
      );
    });

    it('never exposes a partial file to a concurrent reader', async () => {
      const p = await dir();
      const target = p.resolve('big.txt');
      const a = 'a'.repeat(200_000);
      const b = 'b'.repeat(200_000);
      await fs.writeFileAtomic(target, a);
      const seen = new Set<string>();
      let done = false;
      const reader = (async () => {
        while (!done) {
          const text = await fs.readText(target);
          seen.add(text === a ? 'a' : text === b ? 'b' : `partial:${text.length}`);
        }
      })();
      for (let i = 0; i < 20; i++) await fs.writeFileAtomic(target, i % 2 === 0 ? b : a);
      done = true;
      await reader;
      expect([...seen].filter((s) => s.startsWith('partial'))).toEqual([]);
    });

    it('survives many concurrent writers to one file', async () => {
      const p = await dir();
      const target = p.resolve('shared.txt');
      await Promise.all(
        Array.from({ length: 30 }, (_, i) => fs.writeFileAtomic(target, `writer ${i}`)),
      );
      expect(await fs.readText(target)).toMatch(/^writer \d+$/);
      expect(await readdir(p.dir)).toEqual(['shared.txt']);
    });

    it('writes an empty file and a large one', async () => {
      const p = await dir();
      await fs.writeFileAtomic(p.resolve('empty'), '');
      expect(await fs.readText(p.resolve('empty'))).toBe('');
      const big = 'x'.repeat(5_000_000);
      await fs.writeFileAtomic(p.resolve('big'), big);
      expect((await fs.stat(p.resolve('big')))?.size).toBe(5_000_000);
    });
  });

  it('stat returns undefined for missing paths, including under a file', async () => {
    const p = await dir();
    await fs.writeFile(p.resolve('f'), 'x');
    expect(await fs.stat(p.resolve('missing'))).toBeUndefined();
    expect(await fs.stat(p.resolve('f/under'))).toBeUndefined();
    expect(await fs.lstat(p.resolve('missing'))).toBeUndefined();
    expect(await fs.stat(p.resolve('f'))).toMatchObject({ type: 'file', size: 1 });
    expect(await fs.stat(p.dir)).toMatchObject({ type: 'directory' });
  });

  it.skipIf(process.platform === 'win32')(
    'distinguishes stat and lstat for symbolic links',
    async () => {
      const p = await dir();
      await fs.writeFile(p.resolve('target.txt'), 'x');
      await symlink('target.txt', p.resolve('link.txt'));
      await symlink('missing.txt', p.resolve('dangling'));
      expect(await fs.lstat(p.resolve('link.txt'))).toMatchObject({ type: 'symlink' });
      expect(await fs.stat(p.resolve('link.txt'))).toMatchObject({ type: 'file' });
      expect(await fs.stat(p.resolve('dangling'))).toBeUndefined();
      expect(await fs.lstat(p.resolve('dangling'))).toMatchObject({ type: 'symlink' });
      const types = Object.fromEntries((await fs.readDir(p.dir)).map((e) => [e.name, e.type]));
      expect(types).toEqual({ 'target.txt': 'file', 'link.txt': 'symlink', dangling: 'symlink' });
    },
  );

  it('copies folders recursively, links as links', async () => {
    const p = await dir();
    await fs.writeFile(p.resolve('src/a/b.txt'), 'b');
    if (process.platform !== 'win32') await symlink('a/b.txt', p.resolve('src/link'));
    await fs.copy(p.resolve('src'), p.resolve('dst'), { recursive: true });
    expect(await fs.readText(p.resolve('dst/a/b.txt'))).toBe('b');
    if (process.platform !== 'win32') {
      expect(await fs.lstat(p.resolve('dst/link'))).toMatchObject({ type: 'symlink' });
    }
    await expect(fs.copy(p.resolve('src'), p.resolve('dst2'))).rejects.toBeInstanceOf(Error);
  });

  it('removes with force and recursive', async () => {
    const p = await dir();
    await fs.writeFile(p.resolve('d/f.txt'), 'x');
    await expect(fs.remove(p.resolve('d'))).rejects.toBeInstanceOf(Error);
    await fs.remove(p.resolve('d'), { recursive: true });
    expect(await fs.stat(p.resolve('d'))).toBeUndefined();
    await expect(fs.remove(p.resolve('d'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.remove(p.resolve('d'), { force: true })).resolves.toBeUndefined();
  });

  it('renames over an existing file', async () => {
    const p = await dir();
    await fs.writeFile(p.resolve('a'), 'A');
    await fs.writeFile(p.resolve('b'), 'B');
    await fs.rename(p.resolve('a'), p.resolve('b'));
    expect(await fs.readText(p.resolve('b'))).toBe('A');
    expect(await fs.stat(p.resolve('a'))).toBeUndefined();
  });

  it('resolves real paths and makes temporary folders under the temp dir', async () => {
    const p = await dir();
    expect(await fs.realpath(p.dir)).toBe(p.dir);
    const own = new NodeFileSystem({ tempDir: p.dir });
    const made = await own.makeTempDir('acadus-test-');
    expect(path.dirname(made)).toBe(p.dir);
    expect(path.basename(made).startsWith('acadus-test-')).toBe(true);
    expect((await fs.stat(made))?.type).toBe('directory');
  });
});
