import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyGenerated } from '../../src/contributes/generate';
import { duplicateIds, type Fragment, mergeFragments } from '../../src/contributes/fragments';
import { readFragments } from '../../src/contributes/readFragments';

const base = {
  commands: [{ command: 'acadus.a', title: 'A' }],
  menus: { 'view/title': [{ command: 'acadus.a' }] },
  views: { acadus: [{ id: 'acadus.v1', name: 'One' }] },
  viewsContainers: { activitybar: [{ id: 'acadus', title: 'Acadus' }] },
};

function fragment(area: string, contributes: Record<string, unknown>): Fragment {
  return { area, contributes };
}

describe('mergeFragments', () => {
  it('returns the base when there are no fragments', () => {
    expect(mergeFragments(base, [])).toEqual(base);
  });

  it('concatenates arrays, base first, and merges menus and views per key', () => {
    const merged = mergeFragments(base, [
      fragment('pdf', {
        commands: [{ command: 'acadus.pdf', title: 'PDF' }],
        menus: {
          'view/title': [{ command: 'acadus.pdf' }],
          'editor/title': [{ command: 'acadus.pdf' }],
        },
        views: { acadus: [{ id: 'acadus.v2', name: 'Two' }] },
        customEditors: [{ viewType: 'acadus.pdfViewer' }],
      }),
    ]) as typeof base & { customEditors: unknown[] };
    expect(merged.commands.map((c) => c.command)).toEqual(['acadus.a', 'acadus.pdf']);
    expect(merged.menus['view/title']).toEqual([
      { command: 'acadus.a' },
      { command: 'acadus.pdf' },
    ]);
    expect(Object.keys(merged.menus)).toEqual(['view/title', 'editor/title']);
    expect(merged.views['acadus']?.map((v) => v.id)).toEqual(['acadus.v1', 'acadus.v2']);
    expect(merged.customEditors).toEqual([{ viewType: 'acadus.pdfViewer' }]);
  });

  it('merges in the order of the area names, whatever the order given', () => {
    const merged = mergeFragments(base, [
      fragment('views', { commands: [{ command: 'acadus.z', title: 'Z' }] }),
      fragment('forms', { commands: [{ command: 'acadus.f', title: 'F' }] }),
      fragment('pdf', { commands: [{ command: 'acadus.p', title: 'P' }] }),
    ]) as typeof base;
    expect(merged.commands.map((c) => c.command)).toEqual([
      'acadus.a',
      'acadus.f',
      'acadus.p',
      'acadus.z',
    ]);
  });

  it('does not change its inputs', () => {
    const before = JSON.stringify(base);
    mergeFragments(base, [
      fragment('pdf', { commands: [{ command: 'acadus.pdf', title: 'PDF' }] }),
    ]);
    expect(JSON.stringify(base)).toBe(before);
  });

  it('fails when a fragment repeats a command of the base, and names both sides', () => {
    expect(() =>
      mergeFragments(base, [
        fragment('pdf', { commands: [{ command: 'acadus.a', title: 'again' }] }),
      ]),
    ).toThrow(
      /command "acadus\.a" is declared twice: by the E1 data .* and by contributions\/pdf\.json/,
    );
  });

  it('fails when two fragments repeat a command or a view id', () => {
    const command = { commands: [{ command: 'acadus.x', title: 'X' }] };
    expect(() => mergeFragments(base, [fragment('a', command), fragment('b', command)])).toThrow(
      /contributions\/a\.json and by contributions\/b\.json/,
    );
    const view = { views: { acadus: [{ id: 'acadus.v1', name: 'Dup' }] } };
    expect(() => mergeFragments(base, [fragment('a', view)])).toThrow(/view "acadus\.v1"/);
  });

  it('fails on a scalar that both sides set, instead of letting one win', () => {
    expect(() => mergeFragments({ title: 'x' }, [fragment('a', { title: 'y' })])).toThrow(
      /contributions\/a\.json sets "title"/,
    );
  });

  it('fails when a view container, submenu, walkthrough or setting id repeats', () => {
    const rich = {
      ...base,
      submenus: [{ id: 'acadus.menu', label: 'A' }],
      walkthroughs: [{ id: 'w' }],
      configuration: [{ title: 'S', properties: { 'acadus.s': {} } }],
    };
    for (const [what, extra] of [
      ['view container', { viewsContainers: { activitybar: [{ id: 'acadus', title: 'again' }] } }],
      ['submenu', { submenus: [{ id: 'acadus.menu', label: 'B' }] }],
      ['walkthrough', { walkthroughs: [{ id: 'w' }] }],
      ['setting', { configuration: [{ title: 'T', properties: { 'acadus.s': {} } }] }],
    ] as const) {
      expect(() => mergeFragments(rich, [fragment('x', extra)]), what).toThrow(
        new RegExp(`The ${what} `),
      );
    }
  });

  it('accepts a single configuration object as well as an array', () => {
    const merged = mergeFragments(
      { configuration: [{ title: 'S', properties: { 'acadus.s': {} } }] },
      [fragment('x', { configuration: [{ title: 'T', properties: { 'acadus.t': {} } }] })],
    ) as { configuration: unknown[] };
    expect(merged.configuration).toHaveLength(2);
    expect(duplicateIds({ configuration: { title: 'S', properties: { 'acadus.s': {} } } })).toEqual(
      [],
    );
  });
});

describe('applyGenerated with fragments', () => {
  it('adds the fragment commands after the E1 commands and keeps the capability block', () => {
    const pkg = applyGenerated({ name: 'acadus' }, [
      fragment('pdf', { commands: [{ command: 'acadus.pdf.test', title: 'PDF test' }] }),
    ]) as { contributes: { commands: { command: string }[] }; capabilities: unknown };
    const commands = pkg.contributes.commands.map((c) => c.command);
    expect(commands.at(-1)).toBe('acadus.pdf.test');
    expect(commands).toContain('acadus.initializeProject');
    expect(pkg.capabilities).toHaveProperty('untrustedWorkspaces.restrictedConfigurations');
  });

  it('fails when a fragment declares a command that E1 already declares', () => {
    expect(() =>
      applyGenerated({}, [
        fragment('views', { commands: [{ command: 'acadus.overview', title: 'x' }] }),
      ]),
    ).toThrow(/acadus\.overview/);
  });
});

describe('readFragments', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  async function extensionDir(files: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'acadus-fragments-'));
    dirs.push(dir);
    await mkdir(path.join(dir, 'contributions'));
    for (const [name, text] of Object.entries(files)) {
      await writeFile(path.join(dir, 'contributions', name), text);
    }
    return dir;
  }

  it('returns nothing when there is no contributions folder', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'acadus-fragments-'));
    dirs.push(dir);
    expect(await readFragments(dir)).toEqual([]);
  });

  it('reads the json files in name order and ignores other files', async () => {
    const dir = await extensionDir({
      'views.json': '{"commands":[]}',
      'pdf.json': '{"commands":[]}',
      'README.md': 'x',
    });
    expect((await readFragments(dir)).map((f) => f.area)).toEqual(['pdf', 'views']);
  });

  it('reports invalid JSON and non-object content with the file name', async () => {
    await expect(readFragments(await extensionDir({ 'a.json': '{oops' }))).rejects.toThrow(
      /contributions\/a\.json is not valid JSON/,
    );
    await expect(readFragments(await extensionDir({ 'b.json': '[]' }))).rejects.toThrow(
      /contributions\/b\.json must be an object/,
    );
  });
});
