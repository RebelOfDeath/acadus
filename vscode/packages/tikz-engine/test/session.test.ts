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
