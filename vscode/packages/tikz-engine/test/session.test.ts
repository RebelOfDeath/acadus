import { describe, expect, it } from 'vitest';
import {
  type EditAction,
  type GraphicAsset,
  TikzSession,
  parseFigures,
  pt,
  worldPoint,
} from '../src/index';
import { smallestChange } from '../src/session';

const FIGURE = String.raw`% keep   this comment
\begin{tikzpicture}[>=Stealth, box/.style={draw, fill=blue!15, rounded corners=3pt}]
  \node[box]   (enc) at (0,0)   {Encoder $f_\theta$};
  \node[box] (dec) at (4,0) {Decoder};   % trailing note
  \draw[->] (enc) -- node[above]{$z$} (dec);
\end{tikzpicture}
`;

async function open(source = FIGURE, extra = {}) {
  const session = new TikzSession();
  return { session, snapshot: await session.update({ source, ...extra }) };
}

describe('TikzSession', () => {
  it('renders a picture and reports its elements', async () => {
    const { snapshot } = await open();
    expect(snapshot.svg).toContain('<svg');
    expect(snapshot.diagnostics).toEqual([]);
    expect([...snapshot.bounds.keys()]).toEqual(
      expect.arrayContaining(['path:0', 'path:1', 'path:2']),
    );
  });

  it('changes only the coordinate when an element moves', async () => {
    const { session } = await open();
    const outcome = session.apply({
      kind: 'moveElement',
      elementId: 'path:1',
      delta: worldPoint(pt(28.4527559), pt(0)),
    });
    expect(outcome).toMatchObject({ ok: true, change: { text: '5' } });
    if (outcome.ok) expect(outcome.source).toBe(FIGURE.replace('(4,0)', '(5,0)'));
  });

  it('reads styles from the context and never edits it', async () => {
    const context = String.raw`\documentclass{article}\usepackage{tikz}\definecolor{brand}{RGB}{10,20,30}\tikzset{big/.style={minimum width=4cm,draw=brand}}`;
    const source = '\\begin{tikzpicture}\n\\node[big] (a) at (0,0) {A};\n\\end{tikzpicture}\n';
    const { session, snapshot } = await open(source, { context });
    expect(snapshot.svg.toLowerCase()).toContain('#0a141e');
    expect(snapshot.figures).toMatchObject([
      { index: 0, startLine: 1, endLine: 3, range: { from: 0 } },
    ]);
    const outcome = session.apply({
      kind: 'updateNodeText',
      elementId: [...snapshot.bounds.keys()][0]!,
      text: 'B',
    });
    expect(outcome).toMatchObject({ ok: true, source: source.replace('{A}', '{B}') });
  });

  it('asks for images it was not given and draws those it was', async () => {
    const source =
      '\\begin{tikzpicture}\n\\node (i) at (0,0) {\\includegraphics[width=2cm]{figures/cat.png}};\n\\end{tikzpicture}';
    expect((await open(source)).snapshot.missingGraphics).toEqual(['figures/cat.png']);
    const cat: GraphicAsset = {
      status: 'resolved',
      mimeType: 'image/png',
      dataBase64: 'iVBORw0KGgo=',
      widthPt: 100,
      heightPt: 50,
      revision: '1',
    };
    const { snapshot } = await open(source, { graphics: new Map([['figures/cat.png', cat]]) });
    expect(snapshot.missingGraphics).toEqual([]);
    expect(snapshot.svg).toContain('<image');
  });

  it('opens the picture asked for and leaves the others alone', async () => {
    const two = `\\begin{document}\n${FIGURE}\ntext\n${FIGURE}\\end{document}\n`;
    expect(parseFigures(two)).toHaveLength(2);
    const { session } = await open(two, { figureIndex: 1 });
    const outcome = session.apply({ kind: 'updateNodeText', elementId: 'path:1', text: 'Second' });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.source.indexOf('Second')).toBeGreaterThan(
      two.lastIndexOf('\\begin{tikzpicture}'),
    );
    expect(outcome.source.match(/Decoder/g)).toHaveLength(1);
  });

  it('survives a half-typed document', async () => {
    const { snapshot } = await open(FIGURE.slice(0, FIGURE.length - 40));
    expect(snapshot.diagnostics.length).toBeGreaterThan(0);
  });

  it('re-renders fast enough to drag', async () => {
    const { session } = await open();
    const start = performance.now();
    for (let i = 0; i < 20; i++)
      await session.update({ source: FIGURE.replace('(4,0)', `(4.${i},0)`) });
    expect((performance.now() - start) / 20).toBeLessThan(60);
  });
});

describe('smallestChange', () => {
  it('keeps surrogate pairs whole', () => {
    expect(smallestChange('a😀b', 'a😁b')).toEqual({ range: { from: 1, to: 3 }, text: '😁' });
  });
});

describe('moves that must not destroy source', () => {
  const move = async (body: string, id = 'path:0') => {
    const source = `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\n`;
    const { session } = await open(source);
    const cm = 28.4527559055;
    return session.apply({
      kind: 'moveElements',
      elementIds: [id],
      delta: worldPoint(pt(cm), pt(cm)),
    });
  };

  it.each([
    [
      'a decorated path',
      String.raw`  \draw decorate[decoration=zigzag] {(0,0) -- (2,0)};`,
      'path:0',
    ],
    [
      'a macro call',
      String.raw`  \newcommand{\mark}[1]{\node at (#1,0) {X};}` + '\n' + String.raw`  \mark{2}`,
      'unknown-statement:1',
    ],
    [
      'a fitted node',
      String.raw`  \node (a) {a};` + '\n' + String.raw`  \node[fit=(a)] (b) {};`,
      'path:1',
    ],
  ])('refuses %s', async (_, body, id) => {
    expect(await move(body, id)).toMatchObject({ ok: false });
  });

  it.each([
    String.raw`\node[draw,at={(1,2)}] {x};`,
    String.raw`\node[at=(1,2), draw] {x};`,
    String.raw`\node[node contents=x,at={(1,2)}];`,
  ])('keeps the at option of %s', async (statement) => {
    expect(await move(statement)).toMatchObject({
      ok: true,
      source: `\\begin{tikzpicture}\n${statement.replace('(1,2)', '(2,3)')}\n\\end{tikzpicture}\n`,
    });
  });
});

describe('edits that must keep the picture', () => {
  const picture = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\n`;
  const fill = async (source: string) => {
    const { session } = await open(source);
    return session.apply({
      kind: 'setProperty',
      elementId: 'path:0',
      level: 'command',
      key: 'fill',
      value: 'red',
    });
  };

  it.each([
    ['', String.raw`\matrix {`, String.raw`\matrix[fill=red] {`],
    ['', String.raw`\matrix (m) {`, String.raw`\matrix[fill=red] (m) {`],
    [
      '\\documentclass{article}\n\\begin{document}\n',
      String.raw`\matrix {`,
      String.raw`\matrix[fill=red] {`,
    ],
  ])('colors a matrix that has no option list', async (head, written, styled) => {
    const tail = head ? '\\end{document}\n' : '';
    const source = head + picture(`${written}\n  A & B \\\\\n};`) + tail;
    expect(await fill(source)).toMatchObject({ ok: true, source: source.replace(written, styled) });
  });

  it('changes the command of a path that gets a fill', async () => {
    const source = picture(String.raw`\path[draw] (0,0) rectangle (1,1);`);
    expect(await fill(source)).toMatchObject({ ok: true });
  });

  it('places a copy on its original when moving it would break its at option', async () => {
    const statement = String.raw`\node[at={(1,2)}] {x};`;
    const { session } = await open(picture(statement));
    const delta = worldPoint(pt(10), pt(-10));
    const actions: EditAction[] = [
      { kind: 'duplicateElements', elementIds: ['path:0'], delta },
      { kind: 'pasteStatements', snippets: [statement], delta },
    ];
    for (const action of actions) {
      const outcome = session.apply(action);
      expect(outcome.ok && outcome.source.match(/at=\{\(1,2\)\}/g)).toHaveLength(2);
    }
  });

  it('keeps the braces of a shift when it copies a scope, which TeX needs', async () => {
    const scope = String.raw`\begin{scope}[shift={(1,2)}, red]
  \draw (0,0) -- (1,1);
\end{scope}`;
    const { session, snapshot } = await open(picture(scope));
    const delta = worldPoint(pt(10), pt(-10));
    const id = snapshot.parse.figure.body[0]!.id;
    for (const action of [
      { kind: 'duplicateElements', elementIds: [id], delta },
      { kind: 'pasteStatements', snippets: [scope], delta },
    ] satisfies EditAction[]) {
      const outcome = session.apply(action);
      expect(outcome.ok && outcome.source.match(/shift=\{\([^()]*\)\}/g)).toHaveLength(2);
      expect(outcome.ok && outcome.source).not.toContain('shift=(');
    }
  });

  it('deletes a macro call, which only its position cannot be edited', async () => {
    const source = picture(
      String.raw`\newcommand{\mark}[1]{\node at (#1,0) {X};}` + '\n' + String.raw`\mark{2}`,
    );
    const { session } = await open(source);
    const outcome = session.apply({
      kind: 'deleteElements',
      elementIds: ['unknown-statement:1'],
    });
    expect(outcome.ok && outcome.source).not.toContain('\\mark{2}');
  });
});

describe('pictures in listings', () => {
  it('are not counted, so the numbers match those of the host', async () => {
    const one = '\\begin{tikzpicture}\\node{x};\\end{tikzpicture}';
    const two = '\\begin{tikzpicture}\\node{y};\\end{tikzpicture}';
    const source = `\\begin{minted}{latex}\n${one}\n\\end{minted}\n% \\begin{comment}\n${two}\n`;
    const snapshot = await new TikzSession().update({ source, figureIndex: 0 });
    expect(snapshot.figures.map((f) => source.slice(f.range.from, f.range.to))).toEqual([two]);
    expect(snapshot.semantic.scene.elements.some((e) => e.kind === 'Text' && e.text === 'y')).toBe(
      true,
    );
  });
});

describe('a move is drawn and compared with what was asked before it is written', () => {
  const CM = 28.4527559055;
  const picture = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\n`;
  async function move(body: string, ids: string[], dx: number, dy: number) {
    const session = new TikzSession();
    const before = await session.update({ source: picture(body) });
    const outcome = await session.applyChecked({
      kind: 'moveElements',
      elementIds: ids,
      delta: worldPoint(pt(dx * CM), pt(dy * CM)),
    });
    const after = outcome.ok ? await session.update({ source: outcome.source }) : undefined;
    return { outcome, before, after };
  }
  const shifted = (m: Awaited<ReturnType<typeof move>>, id: string) => {
    const a = m.before.bounds.get(id)!;
    const b = m.after!.bounds.get(id)!;
    return [(b.minX - a.minX) / CM, (b.minY - a.minY) / CM];
  };
  const lands = (at: number[], x: number, y: number) => {
    expect(at[0]).toBeCloseTo(x, 1);
    expect(at[1]).toBeCloseTo(y, 1);
  };

  it.each([
    ['relative positioning', '\\node (a) {A};\n\\node[right=of a] (b) {B};', 'path:1'],
    ['a shifted scope', '\\begin{scope}[xshift=1cm]\n\\node {A};\n\\end{scope}', 'scope:0'],
    ['the root of a tree with a position', '\\node at (0,0) {r} child {node {c}};', 'path:0'],
    ['the root of a tree on a path', '\\path (0,0) node {r} child {node {c}};', 'path:0'],
  ])('lands where it is dropped with %s', async (_, body, id) => {
    const m = await move(body, [id], 1, 1);
    expect(m.outcome).toMatchObject({ ok: true });
    if (m.outcome.ok) expect(m.outcome.source).not.toMatch(/at \([^)]*\) at \(/);
    // A scope has no bounds of its own: look at what it holds.
    lands(shifted(m, id.startsWith('scope:') ? [...m.before.bounds.keys()][0]! : id), 1, 1);
  });

  it('moves arrows along with the nodes they join', async () => {
    const m = await move(
      '\\node (a) at (0,0) {A};\n\\node (b) at (2,0) {B};\n\\draw[->] (a) -- (b);',
      ['path:0', 'path:1', 'path:2'],
      1,
      0,
    );
    expect(m.outcome).toMatchObject({ ok: true });
    lands(shifted(m, 'path:2'), 1, 0);
  });

  it.each([
    [
      'one end of an arrow is a node',
      '\\node (a) at (0,0) {A};\n\\draw (a) -- (2,0);',
      'path:1',
      'Only part',
    ],
    [
      'nothing but names',
      '\\node (a) {A};\n\\node (b) at (2,0) {B};\n\\draw (a) -- (b);',
      'path:2',
      'follows other elements',
    ],
    [
      'a scope holds a node placed outside it',
      '\\coordinate (A) at (0,0);\n\\begin{scope}[shift={(1,0)}]\n\\node at (A) {B};\n\\draw (0,1) -- (2,1);\n\\end{scope}',
      'scope:1',
      'Only part',
    ],
    [
      'plot data',
      '\\begin{axis}\n\\addplot coordinates {(0,0) (1,2)};\n\\end{axis}',
      'axis:0:plot:0',
      'plot data',
    ],
  ])('writes nothing when %s', async (_, body, id, why) => {
    const { outcome } = await move(body, [id], 1, 1);
    expect(outcome).toMatchObject({ ok: false, reason: expect.stringContaining(why) as string });
  });

  it('slides a label along its path', async () => {
    const source = picture('\\draw[->] (0,0) -- node[above] {x} (6,0);');
    const session = new TikzSession();
    const snapshot = await session.update({ source });
    const handle = snapshot.semantic.editHandles.find((h) => h.handleType === 'path-attachment')!;
    const dragged = await session.applyChecked({
      kind: 'moveHandle',
      handleId: handle.id,
      newWorld: worldPoint(pt(handle.world.x + 1.5 * CM), pt(handle.world.y)),
    });
    expect(dragged).toMatchObject({
      ok: true,
      source: expect.stringContaining('near end') as string,
    });
    const along = await move('\\draw (0,0) -- node[above] {x} (6,0);', ['node:0:2'], 1.5, 0);
    expect(along.outcome).toMatchObject({ ok: true });
    const across = await move('\\draw (0,0) -- node[above] {x} (6,0);', ['node:0:2'], 0, 1);
    expect(across.outcome).toMatchObject({
      ok: false,
      reason: expect.stringContaining('slides') as string,
    });
  });

  it('lines up nodes, one of them placed by another', async () => {
    const session = new TikzSession();
    await session.update({
      source: picture(
        '\\node (a) at (0,0) {A};\n\\node[above right=of a] (b) {B};\n\\node (c) at (4,0.3) {C};',
      ),
    });
    const outcome = await session.applyChecked({
      kind: 'alignElements',
      elementIds: ['path:1', 'path:2'],
      mode: 'top',
    });
    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok) return;
    const after = await session.update({ source: outcome.source });
    expect(after.bounds.get('path:1')!.maxY).toBeCloseTo(after.bounds.get('path:2')!.maxY, 0);
  });
});

describe('grouping', () => {
  const group = async (body: string, pick: number[]) => {
    const session = new TikzSession();
    const snapshot = await session.update({
      source: `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\n`,
    });
    const ids = snapshot.parse.figure.body.map((statement) => statement.id);
    return session.apply({ kind: 'groupElements', elementIds: pick.map((i) => ids[i]!) });
  };
  const line = (y: number) => `\\draw (0,${y}) -- (1,${y});`;

  it.each([
    ['two arguments of a macro', `\\alt<2>{${line(0)}}{${line(1)}}`, [1, 2]],
    [
      'a macro argument and what follows it',
      `\\only<2>{${line(0)}\n${line(1)}}\n${line(2)}`,
      [2, 3],
    ],
    ['statements around a macro', `${line(0)}\n\\only<2>{${line(1)}}\n${line(2)}`, [0, 3]],
  ])('refuses to pull braces apart: %s', async (_, body, pick) => {
    expect(await group(body, pick)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('braces') as string,
    });
  });

  it('groups statements beside a macro', async () => {
    const outcome = await group(`${line(0)}\n${line(1)}\n\\only<2>{${line(2)}}`, [0, 1]);
    expect(outcome).toMatchObject({ ok: true });
  });
});

describe('aligning', () => {
  it('goes by the sizes the picture was drawn with', async () => {
    const source = `\\begin{tikzpicture}
\\node[circle,draw,minimum size=7mm,inner sep=0pt] (a) at (0,0) {$\\theta$};
\\node[circle,draw,minimum size=7mm,inner sep=0pt] (b) at (2,0) {$z_n$};
\\end{tikzpicture}
`;
    const session = new TikzSession();
    await session.update({ source });
    const outcome = await session.applyChecked({
      kind: 'alignElements',
      elementIds: ['path:0', 'path:1'],
      mode: 'top',
    });
    expect(outcome).toMatchObject({
      ok: false,
      reason: expect.stringContaining('already') as string,
    });
  });
});
