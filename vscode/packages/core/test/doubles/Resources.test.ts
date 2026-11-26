import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resourceSegments } from '../../src/contracts';
import { DirectoryResources } from '../../src/node';
import {
  createTestWorkspace,
  InMemoryResources,
  sourceResources,
  sourceResourcesRoot,
} from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

describe('resourceSegments', () => {
  it('accepts plain, dotted-start and slash-heavy paths', () => {
    expect(resourceSegments('prompts/rewrite/v1.txt')).toEqual(['prompts', 'rewrite', 'v1.txt']);
    expect(resourceSegments('./templates//acm/')).toEqual(['templates', 'acm']);
    expect(resourceSegments('')).toEqual([]);
    expect(resourceSegments('ünï/项目 x.txt')).toEqual(['ünï', '项目 x.txt']);
  });

  it('rejects absolute, drive, backslashed and escaping paths', () => {
    for (const bad of ['/etc/passwd', 'C:/x', 'a\\b', '../x', 'a/../../x', 'a/..']) {
      expect(() => resourceSegments(bad), bad).toThrow(RangeError);
    }
  });
});

describe('DirectoryResources', () => {
  const projects = useTempProjects();

  it('reads text unchanged, lists sorted entries with types, and gives absolute paths', async () => {
    const p = await projects.create(undefined, {
      hostileName: true,
      files: {
        'prompts/b/v1.txt': 'B\r\n',
        'prompts/a/v2.txt': 'A',
        'reference.conf': 'acadus {}',
      },
    });
    const resources = new DirectoryResources(p.dir);
    expect(await resources.readText('prompts/b/v1.txt')).toBe('B\r\n');
    expect(await resources.list('prompts')).toEqual([
      { name: 'a', type: 'directory' },
      { name: 'b', type: 'directory' },
    ]);
    expect(await resources.list('')).toEqual([
      { name: 'prompts', type: 'directory' },
      { name: 'reference.conf', type: 'file' },
    ]);
    expect(resources.path('prompts/a')).toBe(path.join(p.dir, 'prompts', 'a'));
  });

  it('rejects ENOENT for missing files and folders and refuses paths outside the root', async () => {
    const p = await projects.create();
    const resources = new DirectoryResources(p.dir);
    await expect(resources.readText('nope.txt')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(resources.list('nope')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(() => resources.path('../outside')).toThrow(RangeError);
    await expect(resources.readText('/etc/hosts')).rejects.toBeInstanceOf(RangeError);
  });
});

describe('InMemoryResources', () => {
  const resources = new InMemoryResources({
    'templates/acm/main.tex': 'acm',
    'templates/ieee/main.tex': 'ieee',
    'templates/ieee/sub/x.bib': 'x',
    'reference.conf': 'conf',
  });

  it('reads and lists like the directory version', async () => {
    expect(await resources.readText('templates/acm/main.tex')).toBe('acm');
    expect(await resources.list('templates')).toEqual([
      { name: 'acm', type: 'directory' },
      { name: 'ieee', type: 'directory' },
    ]);
    expect(await resources.list('templates/ieee')).toEqual([
      { name: 'main.tex', type: 'file' },
      { name: 'sub', type: 'directory' },
    ]);
    expect((await resources.list('')).map((e) => e.name)).toEqual(['reference.conf', 'templates']);
  });

  it('rejects ENOENT and bad paths', async () => {
    await expect(resources.readText('templates/none')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(resources.list('missing')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(resources.readText('../x')).rejects.toBeInstanceOf(RangeError);
    expect(path.isAbsolute(resources.path('a/b'))).toBe(true);
  });
});

describe('source resources', () => {
  it('are rooted at packages/core/resources, which has the README', async () => {
    expect(path.basename(sourceResourcesRoot())).toBe('resources');
    const text = await sourceResources().readText('README.md');
    expect(text).toBe(await readFile(path.join(sourceResourcesRoot(), 'README.md'), 'utf8'));
    expect(text).toContain('git ls-files');
  });

  it('are available in a test workspace when asked for', async () => {
    const { workspace, platform } = createTestWorkspace({
      platform: { resources: sourceResources() },
    });
    expect(workspace.platform.resources).toBe(platform.resources);
    expect(await workspace.platform.resources.readText('README.md')).toContain('Bundled resources');
  });
});
