import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { InMemoryFileSystem } from '@acadus/core/testing';
import { FocusRefresher } from '../../../src/platform/watchers/FocusRefresher';

function create(extra: string[] = []) {
  const fs = new InMemoryFileSystem({
    '/p/a.py': 'a',
    '/p/paper/main.tex': 'tex',
    '/p/.acadus/manifest.yaml': 'version: 1',
    '/p/data/one.csv': '1',
    '/p/node_modules/x/y.js': 'js',
  });
  const refresher = new FocusRefresher(
    fs,
    '/p',
    () => ['', '.acadus', ...extra],
    (root, relative) => path.posix.join(root, relative),
  );
  return { fs, refresher };
}

describe('FocusRefresher', () => {
  it('reports nothing when no snapshot was taken', async () => {
    const { refresher } = create();
    expect(await refresher.changesSince()).toEqual([]);
  });

  it('reports nothing when nothing changed while the window was away', async () => {
    const { refresher } = create();
    await refresher.snapshot();
    expect(await refresher.changesSince()).toEqual([]);
  });

  it('reports files that were added, changed and removed in the watched folders', async () => {
    const { fs, refresher } = create();
    await refresher.snapshot();
    fs.setFile('/p/new.py', 'n');
    fs.setFile('/p/a.py', 'changed');
    fs.touch('/p/a.py', Date.now() + 10_000);
    await fs.remove('/p/.acadus/manifest.yaml');
    fs.setFile('/p/.acadus/plans/x.md', 'plan');
    expect(await refresher.changesSince()).toEqual([
      '.acadus/manifest.yaml',
      '.acadus/plans',
      'a.py',
      'new.py',
    ]);
  });

  it('does not read below the listed folders and skips ignored names and folders', async () => {
    const { fs, refresher } = create();
    await refresher.snapshot();
    fs.setFile('/p/paper/main.tex', 'edited');
    fs.touch('/p/paper/main.tex', Date.now() + 10_000);
    fs.setFile('/p/node_modules/x/z.js', 'z');
    fs.setFile('/p/.DS_Store', 'x');
    fs.setFile('/p/__pycache__/m.pyc', 'x');
    const changes = await refresher.changesSince();
    expect(changes).not.toContain('paper/main.tex');
    expect(changes.some((c) => c.includes('node_modules'))).toBe(false);
    expect(changes.some((c) => c.includes('DS_Store') || c.includes('pycache'))).toBe(false);
  });

  it('reads extra folders such as the folder of an input glob', async () => {
    const { fs, refresher } = create(['data']);
    await refresher.snapshot();
    fs.setFile('/p/data/two.csv', '2');
    expect(await refresher.changesSince()).toContain('data/two.csv');
  });

  it('survives a folder that disappeared', async () => {
    const { fs, refresher } = create(['gone']);
    await refresher.snapshot();
    fs.setFile('/p/b.py', 'b');
    expect(await refresher.changesSince()).toEqual(['b.py']);
  });

  it('takes a new snapshot for each focus cycle', async () => {
    const { fs, refresher } = create();
    await refresher.snapshot();
    fs.setFile('/p/one.py', '1');
    expect(await refresher.changesSince()).toEqual(['one.py']);
    expect(await refresher.changesSince()).toEqual([]);
    await refresher.snapshot();
    expect(await refresher.changesSince()).toEqual([]);
  });
});
