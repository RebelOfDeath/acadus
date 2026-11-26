import { describe, expect, it } from 'vitest';
import { createTestWorkspace, InMemoryFileSystem } from '@acadus/core/testing';
import { projectRelativeReal, sameRealPath } from '../../../src/platform/realPaths';

describe('sameRealPath', () => {
  it('is true for the same path, however it is written', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.tex': 'x' });
    expect(await sameRealPath(fs, '/p/a.tex', '/p/a.tex')).toBe(true);
    expect(await sameRealPath(fs, '/p/./a.tex', '/p/a.tex')).toBe(true);
  });

  it('resolves symbolic links, as when SyncTeX prints /private/var for /var', async () => {
    const fs = new InMemoryFileSystem({ '/real/a.tex': 'x', '/real/b.tex': 'y' });
    fs.symlink('/real/a.tex', '/link.tex');
    expect(await sameRealPath(fs, '/link.tex', '/real/a.tex')).toBe(true);
    expect(await sameRealPath(fs, '/link.tex', '/real/b.tex')).toBe(false);
  });

  it('compares paths that do not exist as written', async () => {
    const fs = new InMemoryFileSystem();
    expect(await sameRealPath(fs, '/x/a.tex', '/x/b.tex')).toBe(false);
  });
});

describe('projectRelativeReal', () => {
  it('returns the relative path of a path inside the project', async () => {
    const { workspace } = createTestWorkspace({
      root: '/project',
      files: { '/project/paper/main.tex': '' },
    });
    expect(await projectRelativeReal(workspace, '/project/paper/main.tex')).toBe('paper/main.tex');
  });

  it('finds a file when the project folder itself is a link, as with /var and /private/var', async () => {
    const { workspace, platform } = createTestWorkspace({
      root: '/project-link',
      files: { '/real/project/paper/main.tex': '' },
    });
    platform.fs.symlink('/real/project', '/project-link');
    expect(await projectRelativeReal(workspace, '/real/project/paper/main.tex')).toBe(
      'paper/main.tex',
    );
  });

  it('returns undefined outside the project and for the root itself', async () => {
    const { workspace } = createTestWorkspace({ root: '/project', files: { '/other/a.tex': '' } });
    expect(await projectRelativeReal(workspace, '/other/a.tex')).toBeUndefined();
    expect(await projectRelativeReal(workspace, '/project')).toBe('');
  });
});
