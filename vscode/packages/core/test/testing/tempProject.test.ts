import { existsSync } from 'node:fs';
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fixturePath } from '@acadus/test-fixtures';
import { describe, expect, it } from 'vitest';
import { createTempProject, HOSTILE_DIR_PREFIX, TempProjects } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

describe('createTempProject', () => {
  const projects = useTempProjects();

  it('copies a fixture folder, including dot folders', async () => {
    const project = await projects.create(fixturePath('tiny-project'));
    expect(existsSync(project.resolve('.acadus', 'manifest.yaml'))).toBe(true);
    expect(await readFile(project.resolve('main.tex'), 'utf8')).toContain('acadusvalue');
  });

  it('does not touch the fixture when the copy changes', async () => {
    const project = await projects.create(fixturePath('tiny-project'));
    await writeFile(project.resolve('main.tex'), 'changed');
    expect(await readFile(fixturePath('tiny-project', 'main.tex'), 'utf8')).not.toBe('changed');
  });

  it('creates an empty directory when no fixture is given', async () => {
    const project = await projects.create();
    expect((await stat(project.dir)).isDirectory()).toBe(true);
  });

  it('writes extra files with their parent folders', async () => {
    const project = await projects.create(undefined, {
      files: { 'a/b/c.txt': 'text', 'bytes.bin': new Uint8Array([0, 255, 10]) },
    });
    expect(await readFile(project.resolve('a', 'b', 'c.txt'), 'utf8')).toBe('text');
    expect([...(await readFile(project.resolve('bytes.bin')))]).toEqual([0, 255, 10]);
  });

  it('works with spaces and unicode in the project path', async () => {
    const project = await projects.create(fixturePath('tiny-project'), { hostileName: true });
    expect(path.basename(project.dir).startsWith(HOSTILE_DIR_PREFIX)).toBe(true);
    expect(project.dir).toContain(' ');
    expect(project.dir).toContain('项目');
    expect(await readFile(project.resolve('main.tex'), 'utf8')).toContain('documentclass');
  });

  it('returns a path without symlinks', async () => {
    const project = await projects.create();
    expect(path.isAbsolute(project.dir)).toBe(true);
    expect(await realpath(project.dir)).toBe(project.dir);
  });

  it('honours a custom prefix', async () => {
    const project = await projects.create(undefined, { prefix: 'custom-' });
    expect(path.basename(project.dir).startsWith('custom-')).toBe(true);
    expect(project.dir.startsWith(await realpath(os.tmpdir()))).toBe(true);
  });

  it('deletes the directory on dispose, and dispose can be called twice', async () => {
    const project = await createTempProject(fixturePath('tiny-project'));
    await project.dispose();
    expect(existsSync(project.dir)).toBe(false);
    await expect(project.dispose()).resolves.toBeUndefined();
  });

  it('removes the directory and rethrows when the fixture is missing', async () => {
    const before = new Set(await readdir(os.tmpdir()));
    await expect(
      createTempProject(path.join(os.tmpdir(), 'no such fixture folder'), {
        prefix: 'acadus-leakcheck-',
      }),
    ).rejects.toThrow();
    const after = await readdir(os.tmpdir());
    const leaked = after.filter(
      (name) => !before.has(name) && name.startsWith('acadus-leakcheck-'),
    );
    expect(leaked).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('copies symlinks as symlinks', async () => {
    const source = await createTempProject();
    try {
      await mkdir(source.resolve('data'));
      await writeFile(source.resolve('data', 'file.txt'), 'x');
      await symlink(path.join('data', 'file.txt'), source.resolve('link.txt'));
      const copy = await projects.create(source.dir);
      expect((await lstat(copy.resolve('link.txt'))).isSymbolicLink()).toBe(true);
      expect(await readlink(copy.resolve('link.txt'))).toBe(path.join('data', 'file.txt'));
    } finally {
      await source.dispose();
    }
  });

  it.skipIf(process.platform === 'win32')(
    'keeps a dangling symlink instead of failing',
    async () => {
      const source = await createTempProject();
      try {
        await symlink('does-not-exist', source.resolve('dangling'));
        const copy = await projects.create(source.dir);
        expect((await lstat(copy.resolve('dangling'))).isSymbolicLink()).toBe(true);
      } finally {
        await source.dispose();
      }
    },
  );
});

describe('TempProjects', () => {
  it('disposeAll removes every project it created', async () => {
    const registry = new TempProjects();
    const a = await registry.create();
    const b = await registry.create(fixturePath('tiny-project'));
    expect(registry.size).toBe(2);
    await registry.disposeAll();
    expect(registry.size).toBe(0);
    expect(existsSync(a.dir)).toBe(false);
    expect(existsSync(b.dir)).toBe(false);
  });

  it('forgets a project that was disposed by hand', async () => {
    const registry = new TempProjects();
    const a = await registry.create();
    await a.dispose();
    expect(registry.size).toBe(0);
  });
});

describe('useTempProjects cleanup between tests', () => {
  const projects = useTempProjects();
  let first: string | undefined;

  it('first test creates a project', async () => {
    first = (await projects.create()).dir;
    expect(existsSync(first)).toBe(true);
  });

  it('second test sees the first one removed', () => {
    expect(first).toBeDefined();
    expect(existsSync(first as string)).toBe(false);
  });
});
