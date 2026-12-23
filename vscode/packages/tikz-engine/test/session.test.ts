import { describe, expect, it } from 'vitest';
import { type GraphicAsset, TikzSession, parseFigures, pt, worldPoint } from '../src/index';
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
