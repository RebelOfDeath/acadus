import { describe, expect, it } from 'vitest';
import {
  ignoredFolderNamesFromExcludes,
  isInIgnoredFolder,
  isRelevantChange,
} from '../../../src/platform/watchers/ignore';

describe('isRelevantChange', () => {
  it('keeps ordinary project files, the manifest and the project config', () => {
    for (const path of [
      'scripts/train.py',
      'paper/main.tex',
      'results/summary.json',
      '.acadus/manifest.yaml',
      '.acadus/acadus.conf',
      '.acadus/plans/x.md',
      'データ/結果 1.csv',
    ]) {
      expect(isRelevantChange(path), path).toBe(true);
    }
  });

  it('drops files that Acadus writes itself under .acadus/', () => {
    for (const path of [
      '.acadus/graph.json',
      '.acadus/latex-state.json',
      '.acadus/runs/2026-01-01T00-00-00.json',
      '.acadus/exports/r.json',
      '.acadus/agent-jobs/j.json',
    ]) {
      expect(isRelevantChange(path), path).toBe(false);
    }
  });

  it('drops node_modules, virtual environments, caches and the folders themselves', () => {
    for (const path of [
      'node_modules/pkg/index.js',
      'node_modules',
      'a/node_modules/b.js',
      '.venv/lib/python3.12/site.py',
      '.venv',
      'venv/bin/python',
      '.git/HEAD',
      '.git',
      'x/__pycache__/m.pyc',
      '.mypy_cache/3.12/a.json',
      '.idea/workspace.xml',
    ]) {
      expect(isRelevantChange(path), path).toBe(false);
    }
  });

  it('drops the temporary files of atomic writes and .DS_Store', () => {
    expect(isRelevantChange('.acadus/.manifest.yaml.a1B2c3.tmp')).toBe(false);
    expect(isRelevantChange('results/.summary.json.x_y-z.tmp')).toBe(false);
    expect(isRelevantChange('results/DS/.DS_Store')).toBe(false);
    expect(isRelevantChange('results/data.tmp')).toBe(true);
  });

  it('drops paths outside the project and the project root itself', () => {
    expect(isRelevantChange('')).toBe(false);
    expect(isRelevantChange('..')).toBe(false);
    expect(isRelevantChange('../other/file.py')).toBe(false);
  });

  it('honours extra ignored folders from files.watcherExclude', () => {
    const extra = new Set(['build', 'cache']);
    expect(isRelevantChange('build/out.txt', extra)).toBe(false);
    expect(isRelevantChange('src/cache/x', extra)).toBe(false);
    expect(isRelevantChange('src/build.py', extra)).toBe(true);
  });
});

describe('isInIgnoredFolder', () => {
  it('looks at every segment but the last', () => {
    expect(isInIgnoredFolder('a/node_modules/b')).toBe(true);
    expect(isInIgnoredFolder('a/b/node_modules')).toBe(false);
    expect(isInIgnoredFolder('file.py')).toBe(false);
  });
});

describe('ignoredFolderNamesFromExcludes', () => {
  it('takes the folder names of enabled watcher exclude patterns', () => {
    const names = ignoredFolderNamesFromExcludes({
      '**/build/**': true,
      '**/node_modules/*/**': false,
      '**/dist': true,
      '**/.git/objects/**': true,
      '**/*.log': true,
      'plain/path': true,
    });
    // Only whole folders count; `**/.git/objects/**` names a subfolder, and `.git` is ignored anyway.
    expect([...names].sort()).toEqual(['build', 'dist']);
    expect(ignoredFolderNamesFromExcludes(undefined).size).toBe(0);
  });
});
