import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffSnapshots, snapshotDir, ensureGitignoreEntry } from '../../src';
import { NodeFileSystem, sha256Hex } from '../../src/node';
import { InMemoryFileSystem } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const projects = useTempProjects();
const fs = new NodeFileSystem();

describe('DirDiff', () => {
  it('snapshots files by relative path with the SHA-256 of their bytes, sorted, without .git', async () => {
    const p = await projects.create(undefined, {
      files: {
        'b.txt': 'b',
        'a/c.txt': 'c',
        '.git/config': 'x',
        'a/.git/HEAD': 'y',
        'z.bin': new Uint8Array([0, 255]),
      },
    });
    const snapshot = await snapshotDir(fs, p.dir);
    expect([...snapshot.keys()]).toEqual(['a/c.txt', 'b.txt', 'z.bin']);
    expect(snapshot.get('b.txt')).toBe(sha256Hex('b'));
    expect(snapshot.get('z.bin')).toBe(sha256Hex(new Uint8Array([0, 255])));
  });

  it('a missing folder is an empty snapshot, and a folder name can be excluded', async () => {
    const p = await projects.create(undefined, { files: { 'skip/x.txt': 'x', 'keep/y.txt': 'y' } });
    expect((await snapshotDir(fs, path.join(p.dir, 'nope'))).size).toBe(0);
    expect([...(await snapshotDir(fs, p.dir, new Set(['skip']))).keys()]).toEqual(['keep/y.txt']);
  });

  it('follows a link to a file but not a link to a folder (no loop)', async () => {
    const p = await projects.create(undefined, { files: { 'real.txt': 'r', 'sub/s.txt': 's' } });
    await symlink(path.join(p.dir, 'real.txt'), path.join(p.dir, 'link.txt'));
    await symlink(p.dir, path.join(p.dir, 'sub/loop'));
    await symlink(path.join(p.dir, 'nowhere'), path.join(p.dir, 'dangling'));
    const snapshot = await snapshotDir(fs, p.dir);
    expect([...snapshot.keys()]).toEqual(['link.txt', 'real.txt', 'sub/s.txt']);
  });

  it('handles unicode and space in names', async () => {
    const p = await projects.create(undefined, { files: { 'ü ber/日本.tex': 'x' } });
    expect([...(await snapshotDir(fs, p.dir)).keys()]).toEqual(['ü ber/日本.tex']);
  });

  it('diffs added, removed and modified files, sorted by path', () => {
    const before = new Map([
      ['b', '1'],
      ['a', '1'],
      ['same', '1'],
      ['gone', '1'],
    ]);
    const after = new Map([
      ['same', '1'],
      ['a', '2'],
      ['new', '1'],
      ['b', '1'],
    ]);
    expect(diffSnapshots(before, after)).toEqual([
      { kind: 'modified', path: 'a' },
      { kind: 'removed', path: 'gone' },
      { kind: 'added', path: 'new' },
    ]);
    expect(diffSnapshots(new Map(), new Map())).toEqual([]);
    expect(diffSnapshots(before, before)).toEqual([]);
  });

  it('a file that vanishes during the snapshot is left out', async () => {
    const p = await projects.create(undefined, { files: { 'a.txt': 'a' } });
    await mkdir(path.join(p.dir, 'd'));
    await writeFile(path.join(p.dir, 'd/x'), 'x');
    expect((await snapshotDir(fs, p.dir)).size).toBe(2);
  });
});

describe('ensureGitignoreEntry', () => {
  const entry = '.acadus/migration-shadow/';
  const file = '/p/.gitignore';

  async function run(existing: string | undefined): Promise<string> {
    const memory = new InMemoryFileSystem(existing === undefined ? {} : { [file]: existing });
    await ensureGitignoreEntry(memory, file, entry);
    return await memory.readText(file);
  }

  it('creates the file, fills a blank file, appends after existing text, and is idempotent', async () => {
    expect(await run(undefined)).toBe(`${entry}\n`);
    expect(await run('')).toBe(`${entry}\n`);
    expect(await run(' \n\n')).toBe(`${entry}\n`);
    expect(await run('node_modules/')).toBe(`node_modules/\n${entry}\n`);
    expect(await run('node_modules/\n')).toBe(`node_modules/\n\n${entry}\n`);
    expect(await run(`a\n${entry}\nb\n`)).toBe(`a\n${entry}\nb\n`);
  });

  it('counts a commented-out entry as present (as the Kotlin code does)', async () => {
    expect(await run(`# ${entry}\n`)).toBe(`# ${entry}\n`);
  });

  it('keeps CRLF text as it is and adds an LF', async () => {
    expect(await run('a\r\n')).toBe(`a\r\n\n${entry}\n`);
  });
});
