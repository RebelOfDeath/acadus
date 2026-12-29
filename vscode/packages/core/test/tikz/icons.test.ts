import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type IconHttp,
  IconHttpKey,
  ICON_PACKS,
  ICON_SETS,
  readIconSet,
  registerLatexServices,
  registerTikzServices,
  registerSlidesServices,
  type TikzEngine,
  TikzEngineKey,
  TikzIconServiceKey,
  TOOL_HANDLERS,
} from '../../src';
import { createToolboxEnv } from '../ops/helpers';

const SQUARE = '<path fill="currentColor" d="M0 0h24v24H0z"/>';
const setOf = (...names: string[]) => ({
  icons: Object.fromEntries(names.map((name) => [name, { body: SQUARE }])),
  width: 24,
  height: 24,
});

/** Answers like Iconify and the package mirror, and records what was asked. */
function fakeHttp(answers: Record<string, unknown>): IconHttp & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    get(url) {
      asked.push(url);
      const key = Object.keys(answers).find((part) => url.includes(part));
      return key === undefined
        ? Promise.reject(new TypeError('fetch failed'))
        : Promise.resolve(JSON.stringify(answers[key]));
    },
  };
}

const ONLINE = {
  '/search?': { icons: ['lucide:database', 'tabler:database', 'evil:../x', 'lucide:gone'] },
  '/lucide.json?icons=': setOf('database'),
  '/tabler.json?icons=': setOf('database'),
};
const FILE = [
  '\\documentclass{article}',
  '\\usepackage{tikz}',
  '\\begin{document}',
  '\\begin{tikzpicture}',
  '  \\node[draw] (a) at (0,0) {A};',
  '\\end{tikzpicture}',
  '\\end{document}',
  '',
].join('\n');

const TALK = [
  '\\documentclass{beamer}',
  '\\begin{document}',
  '\\begin{frame}{One}',
  '  \\includegraphics[width=2cm]{a.png}',
  '\\end{frame}',
  '\\end{document}',
  '',
].join('\n');

function setup(answers: Record<string, unknown> = ONLINE) {
  const http = fakeHttp(answers);
  const env = createToolboxEnv({
    files: { '/project/main.tex': FILE, '/project/talk.tex': TALK },
    handlers: TOOL_HANDLERS,
    registrations: [
      registerLatexServices,
      registerTikzServices,
      registerSlidesServices,
      (registry) => {
        registry.register(IconHttpKey, () => http);
        registry.register(TikzEngineKey, () => ({
          load: async () =>
            (await import('../../../tikz-engine/src/index')) as unknown as TikzEngine,
        }));
      },
    ],
  });
  const service = env.workspace.get(TikzIconServiceKey);
  return { env, http, service };
}

describe('TikzIconService', () => {
  it('sends nothing anywhere until online search is on, and remembers the choice', async () => {
    const { service, http } = setup();
    expect(await service.isOnline()).toBe(false);
    expect(await service.search('database', { online: false })).toEqual({
      icons: [],
      offlineOnly: true,
    });
    expect(http.asked).toEqual([]);
    await service.setOnline(true);
    expect(await service.isOnline()).toBe(true);
  });

  it('asks only its own sets, once for each, and drops what they do not have', async () => {
    const { service, http } = setup();
    const { icons } = await service.search('  Database! ', { online: true });
    expect(icons.map((i) => [i.id, i.license, i.offline])).toEqual([
      ['lucide:database', 'ISC', false],
      ['tabler:database', 'MIT', false],
    ]);
    const search = new URL(http.asked[0]!);
    expect(search.searchParams.get('query')).toBe('database');
    expect(search.searchParams.get('prefixes')!.split(',')).toHaveLength(ICON_SETS.length);
    expect(http.asked).toHaveLength(3);
  });

  it('says why when Iconify cannot be reached', async () => {
    const { service } = setup({});
    expect((await service.search('robot', { online: true })).problem).toBe(
      'Iconify did not answer: there is no connection.',
    );
  });

  it('downloads a pack, searches it without a connection and deletes it', async () => {
    const { service, http } = setup({
      '/lucide@1/': setOf('database', 'database-zap', 'metadata'),
      '/tabler@1/': setOf('server'),
    });
    await service.install('essentials');
    expect((await service.status()).packs.find((p) => p.id === 'essentials')!.installed).toBe(true);
    const asked = http.asked.length;
    const { icons } = await service.search('data', { online: false });
    expect(icons.map((i) => i.id)).toEqual([
      'lucide:database',
      'lucide:database-zap',
      'lucide:metadata',
    ]);
    expect(icons.every((i) => i.offline)).toBe(true);
    expect(http.asked).toHaveLength(asked);
    await service.remove('essentials');
    expect((await service.search('data', { online: false })).icons).toEqual([]);
  });

  it('keeps nothing of a pack that could not be downloaded in full', async () => {
    const { service } = setup({ '/lucide@1/': setOf('database') });
    await expect(service.install('essentials')).rejects.toThrow(
      'Essentials could not be downloaded: there is no connection.',
    );
    expect((await service.search('database', { online: false })).icons).toEqual([]);
  });

  it('has the sets and packs the JetBrains plugin has', () => {
    const shared = JSON.parse(
      readFileSync(join(__dirname, '../../../test-fixtures/fixtures/tikz/icon-packs.json'), 'utf8'),
    ) as unknown;
    expect({ sets: ICON_SETS, packs: ICON_PACKS }).toEqual(shared);
  });

  it('has packs only of sets it knows', () => {
    const known = new Set(ICON_SETS.map((s) => s.id));
    for (const pack of ICON_PACKS) for (const id of pack.sets) expect(known).toContain(id);
  });

  it('follows names that mean another icon, and leaves out turned and hidden ones', () => {
    const file = {
      ...setOf('mail'),
      aliases: { envelope: { parent: 'mail' }, flipped: { parent: 'mail', hFlip: true } },
    };
    (file.icons as Record<string, unknown>).old = { body: SQUARE, hidden: true };
    expect([...readIconSet(file).keys()]).toEqual(['mail', 'envelope']);
    expect(readIconSet(null).size).toBe(0);
  });
});

describe('the icon tools', () => {
  const call = async (env: ReturnType<typeof setup>['env'], name: string, args: object) => {
    const outcome = await env.toolbox.call(name, args as Record<string, unknown>);
    return {
      ...outcome,
      json: outcome.isError ? undefined : (JSON.parse(outcome.text) as { icons: unknown[] }),
    };
  };

  it('finds an icon, places it next to a node, connects, moves, recolors and deletes it', async () => {
    const { env, service } = setup();
    await service.setOnline(true);
    const found = await call(env, 'acadus_tikz_search_icons', { query: 'database' });
    expect(found.json!.icons[0]).toEqual({
      icon: 'lucide:database',
      set: 'Lucide',
      license: 'ISC',
    });
    const edit = (operations: object[]) =>
      call(env, 'acadus_tikz_edit', { file: 'main.tex', operations });
    const added = await edit([
      {
        op: 'addIcon',
        icon: 'lucide:database',
        name: 'db',
        relativeTo: 'a',
        side: 'right',
        gap: 1,
      },
      { op: 'connect', from: 'a', to: 'db' },
    ]);
    expect(added.text).not.toContain('refused');
    const read = () => env.workspace.platform.documents.readText('/project/main.tex');
    let text = await read();
    expect(text).toContain('% Icon lucide:database (Lucide, ISC license)');
    expect(text).toContain('\\draw[->] (a) -- (db);');
    const x = () => Number(/shift=\{\((-?[\d.]+),/.exec(text)![1]);
    const before = x();
    expect(before).toBeGreaterThan(1.5);

    const inspected = await call(env, 'acadus_tikz_inspect', { file: 'main.tex' });
    expect(inspected.json!.icons).toEqual([{ name: 'db', icon: 'lucide:database' }]);

    await edit([
      { op: 'move', element: 'db', by: { x: 1, y: 0 } },
      { op: 'setStyle', element: 'db', set: { color: 'blue' } },
    ]);
    text = await read();
    expect(x()).toBeCloseTo(before + 1, 2);
    expect(text).toContain(', color=blue]');

    await edit([{ op: 'delete', element: 'db', withConnections: true }]);
    text = await read();
    expect(text).not.toContain('scope');
    expect(text).not.toContain('(db)');
  });

  it('refuses an icon that does not exist and a color that is not one', async () => {
    const { env, service } = setup();
    await service.setOnline(true);
    const add = (operation: object) =>
      call(env, 'acadus_tikz_edit', {
        file: 'main.tex',
        operations: [{ op: 'addIcon', ...operation }],
      });
    expect((await add({ icon: 'lucide:gone' })).text).toContain('there is no icon lucide:gone');
    expect((await add({ icon: 'lucide:database', color: 'a}\\input{x' })).text).toContain(
      '`color` is a color name',
    );
  });
});

describe('icons on a slide', () => {
  const edit = async (env: ReturnType<typeof setup>['env'], ...operations: unknown[]) => {
    const answer = await env.toolbox.call('acadus_slides_edit', { file: 'talk.tex', operations });
    return { answer, text: await env.platform.documents.readText('/project/talk.tex') };
  };
  const mail = { kind: 'icon', icon: 'lucide:database', width: 2, color: 'red' };

  it('are inserted, and take the place of a picture', async () => {
    const { env, service } = setup();
    await service.setOnline(true);
    const { answer, text } = await edit(
      env,
      { op: 'setIcon', element: '0/0', icon: 'tabler:database' },
      { op: 'insertElement', slide: 0, content: mail },
    );
    expect(answer.isError, answer.text).toBeFalsy();
    expect(text).toContain('\\usepackage{tikz}');
    expect(text).not.toContain('includegraphics');
    expect(text).toContain(
      'color=structure.fg] % Icon tabler:database (Tabler Icons, MIT license)',
    );
    expect(text).toContain('color=red] % Icon lucide:database (Lucide, ISC license)');
    expect(text).toContain('minimum width=2cm');
  });

  it('refuse an unknown icon, a bad size and a color that could be LaTeX', async () => {
    const { env, service } = setup();
    await service.setOnline(true);
    for (const [change, reason] of [
      [{ icon: 'lucide:gone' }, 'there is no icon lucide:gone'],
      [{ icon: '' }, 'it needs `icon`'],
      [{ width: 0 }, 'size of the icon in cm'],
      [{ color: 'red] \\input{x}' }, '`color` is a color'],
    ] as const) {
      const operation = { op: 'insertElement', slide: 0, content: { ...mail, ...change } };
      const { answer, text } = await edit(env, operation);
      expect(answer.text).toContain('Operation 1 (insertElement) was refused');
      expect(answer.text).toContain(reason);
      expect(text).toBe(TALK);
    }
  });
});
