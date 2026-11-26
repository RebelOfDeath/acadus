import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, CancelledError } from '../../src/contracts/cancellation';
import {
  isManifestFile,
  listProjectFiles,
  MANIFEST_KIND_COMPLETIONS,
  manifestCompletionKind,
  manifestCompletionsAt,
} from '../../src/manifest';
import { InMemoryFileSystem } from '../../src/testing';

/** The Kotlin contributor has no test; these cases come from the rules of PRV-15. */

function project(files: string[]): InMemoryFileSystem {
  const fs = new InMemoryFileSystem();
  fs.setFile('/p/.keep', '');
  for (const file of files) fs.setFile(`/p/${file}`, 'x');
  return fs;
}

describe('manifestCompletionKind', () => {
  it('offers kinds after kind: and files after script:, path:, inputs: and a list dash', () => {
    expect(manifestCompletionKind('        kind: ')).toBe('kind');
    expect(manifestCompletionKind('kind:')).toBe('kind');
    expect(manifestCompletionKind('    script: ')).toBe('path');
    expect(manifestCompletionKind('        path: fig')).toBe('path');
    expect(manifestCompletionKind('    inputs: [')).toBe('path');
    expect(manifestCompletionKind('      - ')).toBe('path');
  });

  it('offers nothing elsewhere', () => {
    for (const line of [
      '',
      '    id: ',
      'version: ',
      '  producers:',
      '#kind: x',
      'prefix: kind:',
      '-id',
    ]) {
      expect(manifestCompletionKind(line), line).toBeNull();
    }
  });

  it('keeps the plugin rule that any list item offers files, also - id: and - kind:', () => {
    expect(manifestCompletionKind('  - id: ')).toBe('path');
    expect(manifestCompletionKind('  - kind: ')).toBe('path');
  });
});

describe('isManifestFile', () => {
  it('is true for the manifest of any project and false for other files', () => {
    expect(isManifestFile('/home/u/proj/.acadus/manifest.yaml')).toBe(true);
    expect(isManifestFile('C:\\proj\\.acadus\\manifest.yaml')).toBe(true);
    expect(isManifestFile('/home/u/proj/manifest.yaml')).toBe(false);
    expect(isManifestFile('/home/u/proj/.acadus/acadus.conf')).toBe(false);
  });
});

describe('listProjectFiles', () => {
  it('lists root-relative paths with their extension, sorted, and skips hidden and virtualenv folders', async () => {
    const fs = project([
      'scripts/train.py',
      'data/raw.csv',
      'README',
      'archive.tar.gz',
      '.git/config',
      '.venv/lib/m.py',
      '.hidden',
      '.acadus/manifest.yaml',
      '.acadus/runs/r.json',
      '.acadus/.secret',
      'venv/pyvenv.cfg',
      'venv/lib/x.py',
      'node_modules/pkg/index.js',
      'pkg/__pycache__/m.pyc',
      'lib/site-packages/p/m.py',
      'build/out.txt',
      'sub/node_modules/q.js',
    ]);
    const files = await listProjectFiles(fs, '/p', { isExcluded: (folder) => folder === 'build' });
    expect(files.map((f) => f.path)).toEqual([
      '.acadus/manifest.yaml',
      '.acadus/runs/r.json',
      'README',
      'archive.tar.gz',
      'data/raw.csv',
      'scripts/train.py',
    ]);
    expect(files.find((f) => f.path === 'archive.tar.gz')!.extension).toBe('gz');
    expect(files.find((f) => f.path === 'README')!.extension).toBe('');
    expect(files.find((f) => f.path === 'scripts/train.py')!.extension).toBe('py');
  });

  it('does not enter .acadus below the root, and copes with names with spaces and unicode', async () => {
    const fs = project(['a/.acadus/x.txt', 'größe 1/bild 2.png']);
    const files = await listProjectFiles(fs, '/p');
    expect(files.map((f) => f.path)).toEqual(['größe 1/bild 2.png']);
  });

  it('stops at the limit and when cancelled', async () => {
    const fs = project(Array.from({ length: 50 }, (_, i) => `f/${String(i).padStart(2, '0')}.txt`));
    expect(await listProjectFiles(fs, '/p', { limit: 7 })).toHaveLength(7);
    const source = new CancellationTokenSource();
    source.cancel();
    await expect(listProjectFiles(fs, '/p', { token: source.token })).rejects.toBeInstanceOf(
      CancelledError,
    );
  });

  it('gives nothing for a project that does not exist', async () => {
    expect(await listProjectFiles(new InMemoryFileSystem(), '/nowhere')).toEqual([]);
  });
});

describe('manifestCompletionsAt', () => {
  it('offers the three kinds in the manifest and files for a script, and nothing elsewhere', async () => {
    const fs = project(['scripts/train.py', '.git/x', '.venv/pyvenv.cfg']);
    const manifest = '/p/.acadus/manifest.yaml';
    expect(await manifestCompletionsAt(fs, '/p', manifest, 'kind: ')).toEqual({
      kind: 'kind',
      items: MANIFEST_KIND_COMPLETIONS,
    });
    expect(MANIFEST_KIND_COMPLETIONS).toEqual(['figure', 'value', 'values']);
    const files = await manifestCompletionsAt(fs, '/p', manifest, '    script: ');
    expect(files.kind).toBe('path');
    expect(files.kind === 'path' && files.items.map((f) => f.path)).toEqual(['scripts/train.py']);
    expect(await manifestCompletionsAt(fs, '/p', manifest, '    id: ')).toEqual({ kind: 'none' });
    expect(await manifestCompletionsAt(fs, '/p', '/p/notes.yaml', 'kind: ')).toEqual({
      kind: 'none',
    });
  });
});
