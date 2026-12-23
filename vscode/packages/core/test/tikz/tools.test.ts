import { describe, expect, it } from 'vitest';
import {
  registerLatexServices,
  registerTikzServices,
  type TikzEngine,
  TikzEngineKey,
  TOOL_SPECS,
  TOOL_HANDLERS,
} from '../../src';
import { createToolboxEnv } from '../ops/helpers';

const FIGURE = [
  '\\documentclass{article}',
  '\\usepackage{tikz}',
  '\\usetikzlibrary{positioning}',
  '\\begin{document}',
  '\\begin{figure}',
  '  \\begin{tikzpicture}[box/.style={draw, minimum width=2cm, minimum height=1cm}]',
  '    \\node[box] (enc) at (0,0) {Encoder};',
  '    \\node[box] (z) at (3,0.05) {$z$}; % latent',
  '    \\node[box] (dec) at (7,0) {Decoder};',
  '    \\draw[->] (enc) -- (z);',
  '    \\draw[->] (z) -- (dec);',
  '  \\end{tikzpicture}',
  '  \\caption{An {autoencoder}.}\\label{fig:ae}',
  '\\end{figure}',
  '\\end{document}',
  '',
].join('\n');

const FILE = '/project/main.tex';

interface Seen {
  id: string;
  kind: string;
  name?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  members?: string[];
}

/** What the tools answer, as far as these tests read it. */
interface Answer {
  elements: Seen[];
  findings: { check: string }[];
  pictures: { widthCm: number }[];
  changes: unknown[];
  newFindings: unknown[];
  fixedFindings: number;
  changed: boolean;
  hash: string;
  includePath: string;
}

function setup(files: Record<string, string> = {}) {
  const env = createToolboxEnv({
    files: { [FILE]: FIGURE, ...files },
    handlers: TOOL_HANDLERS,
    registrations: [
      registerLatexServices,
      registerTikzServices,
      (registry) =>
        registry.register(TikzEngineKey, () => ({
          // The source, so that the tests need no build. Its declarations are a copy, hence the cast.
          load: async () =>
            (await import('../../../tikz-engine/src/index')) as unknown as TikzEngine,
        })),
    ],
  });
  const call = async (name: string, args: Record<string, unknown>) => {
    const outcome = await env.toolbox.call(name, args);
    return {
      ...outcome,
      json: outcome.isError ? undefined : (JSON.parse(outcome.text) as Answer),
    };
  };
  const edit = (operations: unknown[], more: Record<string, unknown> = {}) =>
    call('acadus_tikz_edit', { file: 'main.tex', operations, ...more });
  const text = (file = FILE) => env.platform.documents.readText(file);
  const inspect = async () => (await call('acadus_tikz_inspect', { file: 'main.tex' })).json!;
  const element = async (name: string): Promise<Seen> =>
    (await inspect()).elements.find((e) => e.name === name || e.id === name)!;
  return { ...env, call, edit, text, inspect, element };
}

describe('acadus_tikz_list', () => {
  it('lists the pictures of the project with caption, label and size', async () => {
    const { call } = setup({
      '/project/two.tikz': '\\begin{tikzpicture}\\node{a};\\end{tikzpicture}',
    });
    const { json } = await call('acadus_tikz_list', {});
    expect(json!.pictures).toEqual([
      expect.objectContaining({
        file: 'main.tex',
        picture: 0,
        caption: 'An {autoencoder}.',
        label: 'fig:ae',
      }),
      expect.objectContaining({ file: 'two.tikz', picture: 0 }),
    ]);
    expect(json!.pictures[0]!.widthCm).toBeGreaterThan(8);
  });

  it('refuses a path outside the project', async () => {
    const { call } = setup({ '/outside/x.tex': FIGURE });
    for (const name of ['acadus_tikz_list', 'acadus_tikz_inspect', 'acadus_tikz_render']) {
      const outcome = await call(name, { file: '../outside/x.tex' });
      expect(outcome.isError, name).toBe(true);
    }
    const edit = await call('acadus_tikz_edit', {
      file: '/outside/x.tex',
      operations: [{ op: 'delete', element: 'enc' }],
    });
    expect(edit.isError).toBe(true);
  });
});

describe('acadus_tikz_inspect', () => {
  it('measures the elements and reports what is slightly off', async () => {
    const { inspect } = setup();
    const seen = await inspect();
    expect(seen.elements.map((e) => e.name ?? e.kind)).toEqual([
      'enc',
      'z',
      'dec',
      'arrow',
      'arrow',
    ]);
    expect(seen.elements[0]).toMatchObject({ x: 0, y: 0, width: 2, line: 7 });
    expect(seen.findings.map((f) => f.check)).toContain('nearly-aligned');
    expect(seen.hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('asks which picture when there are several, and says that there is none', async () => {
    const two = '\\begin{tikzpicture}\\node{a};\\end{tikzpicture}\n';
    const { call } = setup({ '/project/two.tex': two + two, '/project/none.tex': 'Words.\n' });
    expect((await call('acadus_tikz_inspect', { file: 'two.tex' })).text).toContain('2 pictures');
    expect((await call('acadus_tikz_inspect', { file: 'two.tex', picture: 1 })).isError).toBe(
      false,
    );
    expect((await call('acadus_tikz_inspect', { file: 'two.tex', picture: 2 })).isError).toBe(true);
    expect((await call('acadus_tikz_inspect', { file: 'none.tex' })).text).toContain(
      'no tikzpicture',
    );
  });

  it('answers for broken TikZ, a loop and unicode', async () => {
    const { call } = setup({
      '/project/bad.tikz':
        '\\begin{tikzpicture}\n\\node (a) {Größe 漢字;\n\\draw (a) -- (b;\n\\end{tikzpicture}\n',
      '/project/loop.tikz':
        '\\begin{tikzpicture}\n\\foreach \\i in {1,2,3} \\node[draw] (n\\i) at (\\i,0) {λ\\i};\n\\end{tikzpicture}\n',
    });
    const bad = await call('acadus_tikz_inspect', { file: 'bad.tikz' });
    expect(bad.text).not.toContain('Unexpected');
    const loop = (await call('acadus_tikz_inspect', { file: 'loop.tikz' })).json!;
    expect(loop.elements).toHaveLength(1);
    expect(loop.elements[0]!).toMatchObject({ kind: 'loop', members: ['n1', 'n2', 'n3'] });
  });
});

describe('acadus_tikz_edit', () => {
  it('applies operations in order as one change and reports what moved', async () => {
    const { edit, text, platform } = setup();
    const writes: unknown[] = [];
    const apply = platform.documents.applyEdits.bind(platform.documents);
    platform.documents.applyEdits = (...args) => {
      writes.push(args);
      return apply(...args);
    };
    const { json } = await edit([
      { op: 'align', elements: ['enc', 'z', 'dec'], how: 'middle' },
      { op: 'distribute', elements: ['enc', 'z', 'dec'], axis: 'horizontal' },
      { op: 'setStyle', element: 'z', set: { fill: 'blue!10' } },
      { op: 'setText', element: 'dec', text: 'Décodeur' },
    ]);
    expect(writes).toHaveLength(1);
    expect(json!.changed).toBe(true);
    const after = await text();
    expect(after).toContain('fill=blue!10');
    expect(after).toContain('{Décodeur}');
    expect(after).toContain('% latent');
    expect(json!.fixedFindings).toBeGreaterThan(0);
    expect(json!.newFindings).toEqual([]);
    const moved = json!.elements.find((e) => e.name === 'z');
    expect(moved!.y).toBe(0);
  });

  it('keeps every other line as it was', async () => {
    const { edit, text } = setup();
    await edit([{ op: 'setStyle', element: 'z', set: { thick: '' } }]);
    const before = FIGURE.split('\n');
    const after = (await text()).split('\n');
    expect(after.filter((line, i) => line !== before[i])).toEqual([
      '    \\node[box, thick] (z) at (3,0.05) {$z$}; % latent',
    ]);
  });

  it('writes nothing when one operation is refused, and names it', async () => {
    const { edit, text } = setup();
    const outcome = await edit([
      { op: 'setText', element: 'enc', text: 'changed' },
      { op: 'delete', element: 'nobody' },
    ]);
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('Operation 2 (delete)');
    expect(outcome.text).toContain('Nothing was changed');
    expect(await text()).toBe(FIGURE);
  });

  it('refuses text that would break the file', async () => {
    const { edit, text } = setup();
    for (const operation of [
      { op: 'setText', element: 'enc', text: '}{' },
      { op: 'addNode', text: 'x', options: 'draw] (q) {', name: 'q' },
      { op: 'addNode', text: 'x', name: 'a)b' },
      { op: 'addRaw', tikz: '\\end{tikzpicture}' },
      { op: 'addRaw', tikz: '\\input{/etc/passwd}' },
      { op: 'addImage', image: 'a}\\input{b' },
      { op: 'explode' },
    ]) {
      expect((await edit([operation])).isError, JSON.stringify(operation)).toBe(true);
    }
    expect(await text()).toBe(FIGURE);
  });

  it('can be tried without writing, and notices that the file changed', async () => {
    const { edit, text, inspect, platform } = setup();
    const { hash } = await inspect();
    const tried = await edit([{ op: 'move', element: 'z', by: { y: 1 } }], { dryRun: true });
    expect(tried.json!.changes).toHaveLength(1);
    expect(await text()).toBe(FIGURE);

    await platform.documents.replaceText(FILE, FIGURE.replace('Encoder', 'Encoder 2'));
    const stale = await edit([{ op: 'move', element: 'z', by: { y: 1 } }], { expectedHash: hash });
    expect(stale.text).toContain('changed since you read it');
    expect(await text()).toContain('(3,0.05)');
  });

  it('does not overwrite a change made while it computes', async () => {
    const { edit, text, platform } = setup();
    const apply = platform.documents.applyEdits.bind(platform.documents);
    platform.documents.applyEdits = async (...args) => {
      await platform.documents.replaceText(FILE, `% mine\n${FIGURE}`);
      return apply(...args);
    };
    const outcome = await edit([{ op: 'move', element: 'z', by: { y: 1 } }]);
    expect(outcome.text).toContain('changed while');
    expect(await text()).toBe(`% mine\n${FIGURE}`);
  });

  it('keeps ids of the start of the call valid through the edits', async () => {
    const source = [
      '\\begin{tikzpicture}',
      '\\draw (0,0) rectangle (1,1);',
      '\\draw (2,0) rectangle (3,1);',
      '\\draw (4,0) rectangle (5,1);',
      '\\end{tikzpicture}',
      '',
    ].join('\n');
    const { call, text } = setup({ '/project/r.tikz': source });
    const ids = (await call('acadus_tikz_inspect', { file: 'r.tikz' })).json!.elements.map(
      (e) => e.id,
    );
    const outcome = await call('acadus_tikz_edit', {
      file: 'r.tikz',
      operations: [
        { op: 'delete', element: ids[0] },
        { op: 'setStyle', element: ids[2], set: { red: '' } },
      ],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(await text('/project/r.tikz')).toBe(
      '\\begin{tikzpicture}\n\\draw (2,0) rectangle (3,1);\n\\draw[red] (4,0) rectangle (5,1);\n\\end{tikzpicture}\n',
    );
  });

  it('places, adds, connects, duplicates and deletes nodes', async () => {
    const { edit, text, element } = setup();
    const added = await edit([
      {
        op: 'addNode',
        name: 'loss',
        text: 'Loss',
        options: 'box',
        relativeTo: 'z',
        side: 'below',
        gap: 1,
      },
      { op: 'connect', from: 'z', to: 'loss', label: 'train' },
    ]);
    expect(added.isError, added.text).toBe(false);
    expect(await text()).toContain('below=1cm of z');
    expect((await element('loss')).x).toBeCloseTo((await element('z')).x, 1);

    const refused = await edit([{ op: 'delete', element: 'loss' }]);
    expect(refused.text).toContain('withConnections');
    const deleted = await edit([{ op: 'delete', element: 'loss', withConnections: true }]);
    expect(deleted.isError, deleted.text).toBe(false);
    expect(await text()).toBe(FIGURE);

    const copied = await edit([{ op: 'duplicate', element: 'dec', by: { x: 0, y: -2 } }]);
    expect(copied.isError, copied.text).toBe(false);
    expect((await element('dec2')).y).toBeCloseTo((await element('dec')).y - 2, 1);
  });

  it('moves and resizes, and refuses to move an arrow between nodes', async () => {
    const { edit, element, inspect } = setup();
    expect((await edit([{ op: 'move', element: 'z', position: { x: 3, y: 2 } }])).isError).toBe(
      false,
    );
    expect(await element('z')).toMatchObject({ x: 3, y: 2 });
    await edit([{ op: 'resize', element: 'z', width: 3 }]);
    expect((await element('z')).width).toBeCloseTo(3, 1);
    const arrow = (await inspect()).elements.find((e) => e.kind === 'arrow')!.id;
    expect((await edit([{ op: 'move', element: arrow, by: { x: 1 } }])).text).toContain(
      'between nodes',
    );
  });

  it('holds a move to what was asked, and refuses what it cannot write exactly', async () => {
    const source = `\\begin{tikzpicture}
\\node (a) at (0,0) {a};
\\node[right=of a] (b) {b};
\\draw (a) -- (3,1);
\\begin{axis}
\\addplot coordinates {(0,0) (1,2)};
\\end{axis}
\\end{tikzpicture}
`;
    const { call } = setup({ '/project/v.tikz': source });
    const seen = (await call('acadus_tikz_inspect', { file: 'v.tikz' })).json!.elements;
    const b = seen.find((e) => e.name === 'b')!;
    const move = (element: string, by: { x?: number; y?: number }) =>
      call('acadus_tikz_edit', { file: 'v.tikz', operations: [{ op: 'move', element, by }] });
    const line = seen.find((e) => e.id === 'path:3')!;
    expect((await move(line.id, { x: 1 })).text).toContain('Only part of this would move');
    const plot = seen.find((e) => e.id.includes(':plot:'))!;
    expect((await move(plot.id, { x: 1 })).text).toContain('plot data');
    const moved = await move(b.id, { x: 1, y: 1 });
    expect(moved.isError, moved.text).toBe(false);
    const after = moved.json!.elements.find((e) => e.name === 'b')!;
    expect(after.x).toBeCloseTo(b.x + 1, 1);
    expect(after.y).toBeCloseTo(b.y + 1, 1);
  });

  it('gives a node without a position one', async () => {
    const { call } = setup({
      '/project/u.tikz': '\\begin{tikzpicture}\n\\node {x};\n\\end{tikzpicture}\n',
    });
    const id = (await call('acadus_tikz_inspect', { file: 'u.tikz' })).json!.elements[0]!.id;
    const moved = await call('acadus_tikz_edit', {
      file: 'u.tikz',
      operations: [{ op: 'move', element: id, by: { x: 2, y: 1 } }],
    });
    expect(moved.isError, moved.text).toBe(false);
    expect(moved.json!.elements[0]!).toMatchObject({ x: 2, y: 1 });
  });

  it('keeps CRLF line ends', async () => {
    const { edit, platform } = setup({ [FILE]: FIGURE.replace(/\n/g, '\r\n') });
    const outcome = await edit([
      { op: 'addNode', name: 'q', text: 'Q', position: { x: 0, y: -2 } },
      { op: 'move', element: 'z', by: { y: 1 } },
    ]);
    expect(outcome.isError, outcome.text).toBe(false);
    const bytes = Buffer.from(await platform.fs.readFile(FILE)).toString('utf8');
    expect(bytes.replace(/\r\n/g, '')).not.toContain('\n');
    expect(bytes).toContain('(q) at (0,-2) {Q};\r\n');
  });

  it('refuses a member of a loop and edits the loop as a whole', async () => {
    const { call } = setup({
      '/project/loop.tikz':
        '\\begin{tikzpicture}\n\\foreach \\i in {1,2,3} \\node[draw] (n\\i) at (\\i,0) {\\i};\n\\end{tikzpicture}\n',
    });
    const outcome = await call('acadus_tikz_edit', {
      file: 'loop.tikz',
      operations: [{ op: 'setText', element: 'n2', text: 'x' }],
    });
    expect(outcome.text).toContain('foreach:1');
  });
});

describe('acadus_tikz_render', () => {
  it('returns the PNG as an image', async () => {
    const { toolbox, platform } = setup();
    platform.process.when(['pdflatex', '**'], async (spec) => {
      const dir = spec.argv.find((a) => a.startsWith('-output-directory='))?.split('=')[1];
      if (dir) await platform.fs.writeFile(`${dir}/acadus-tikz-preview.pdf`, '%PDF');
      return {};
    });
    platform.process.when(['pdftocairo', '**'], async (spec) => {
      await platform.fs.writeFile(`${spec.argv[spec.argv.length - 1]}.png`, 'PNG');
      return {};
    });
    const outcome = await toolbox.call('acadus_tikz_render', { file: 'main.tex' });
    expect(JSON.parse(outcome.text)).toMatchObject({ ok: true, compiledWith: 'TeX' });
    expect(outcome.images?.map((image) => image.mimeType)).toEqual(['image/png']);
  });
});

describe('acadus_tikz_import_image', () => {
  const PNG =
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGP8z4AATAxEcQAz0QEHOoQ+uAAAAABJRU5ErkJggg==';

  it('copies an image and places it', async () => {
    const { call, edit, text, platform, element } = setup();
    platform.fs.setFile('/project/plot.png', Buffer.from(PNG, 'base64'));
    const imported = await call('acadus_tikz_import_image', {
      image: 'plot.png',
      file: 'main.tex',
    });
    expect(imported.isError, imported.text).toBe(false);
    const path = imported.json!.includePath;
    const placed = await edit([
      { op: 'addImage', image: path, name: 'img', width: 2, relativeTo: 'enc', side: 'above' },
    ]);
    expect(placed.isError, placed.text).toBe(false);
    // The edit measures the image as a later look does.
    const added = placed.json!.elements.find((e) => e.name === 'img')!;
    expect(added.height).toBeCloseTo((await element('img')).height, 2);
    expect(await text()).toContain(`\\includegraphics[width=2cm]{${path}}`);
    expect((await element('img')).width).toBeCloseTo(2, 1);
    await edit([{ op: 'resize', element: 'img', width: 3 }]);
    expect(await text()).toContain('width=3cm');
  });

  it('asks before it reads a file outside the project', async () => {
    const { call, platform, state } = setup();
    platform.fs.setFile('/elsewhere/plot.png', Buffer.from(PNG, 'base64'));
    const args = { image: '/elsewhere/plot.png', file: 'main.tex' };
    expect((await call('acadus_tikz_import_image', args)).isError).toBe(true);
    state.brave = true;
    expect((await call('acadus_tikz_import_image', args)).isError).toBe(false);
  });

  it('refuses what is not an image and writes nothing outside the project', async () => {
    const { call } = setup({ '/project/notes.txt': 'hello' });
    const outcome = await call('acadus_tikz_import_image', {
      image: 'notes.txt',
      file: 'main.tex',
      name: '../../x.png',
    });
    expect(outcome.isError).toBe(true);
  });
});

it('every diagram tool has a handler', () => {
  const names = TOOL_SPECS.map((s) => s.name).filter((n) => n.startsWith('acadus_tikz_'));
  expect(names.filter((name) => !TOOL_HANDLERS[name])).toEqual([]);
});

describe('option lists', () => {
  it('keeps one entry per line and the comma after the last', async () => {
    const source =
      '\\begin{tikzpicture}[\n  thick,\n  box/.style={draw},\n]\n\\node[box] (a) {a};\n\\end{tikzpicture}\n';
    const { call, text } = setup({ '/project/s.tikz': source });
    const outcome = await call('acadus_tikz_edit', {
      file: 's.tikz',
      operations: [
        {
          op: 'setStyle',
          element: 'picture',
          set: { 'box/.style': '{draw, red}', font: '\\small' },
        },
      ],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(await text('/project/s.tikz')).toBe(
      source.replace('{draw},\n', '{draw, red},\n  font=\\small,\n'),
    );
  });
});

describe('spacing a row', () => {
  it('writes the gap that was asked for', async () => {
    const { edit, text } = setup();
    await edit([{ op: 'distribute', elements: ['enc', 'z', 'dec'], axis: 'horizontal', gap: 0.5 }]);
    expect(await text()).toContain('right=0.5cm of enc');
    expect(await text()).toContain('right=0.5cm of z');
  });
});
