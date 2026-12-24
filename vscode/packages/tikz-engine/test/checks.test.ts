import { describe, expect, it } from 'vitest';
import { checkPicture, type CheckOptions, describePicture, TikzSession } from '../src/index';

const STYLES = String.raw`[>=Stealth, box/.style={draw, fill=blue!12, minimum width=2cm, minimum height=8mm}]`;
const picture = (body: string, options = STYLES): string =>
  `\\begin{tikzpicture}${options}\n${body}\n\\end{tikzpicture}\n`;

async function described(source: string) {
  return describePicture(await new TikzSession().update({ source }));
}

async function findings(body: string, options: CheckOptions = {}) {
  return checkPicture(await described(picture(body)), options);
}

const kinds = async (body: string, options: CheckOptions = {}) =>
  (await findings(body, options)).map((f) => f.check);

describe('describePicture', () => {
  it('lists nodes, arrows, labels and loops with names, sizes, ends and lines', async () => {
    const found = await described(
      picture(String.raw`\node[box] (a) at (0,0) {Alpha};
\node[box] (b) at (4,0) {Beta};
\draw[->] (a) -- node[above] {$z$} (b.west);
\begin{scope}[yshift=-2cm]
  \foreach \i in {1,2} { \node[draw, circle] (n\i) at (\i,0) {\i}; }
\end{scope}`),
    );
    const [a, , arrow, label, loop] = found.elements;
    expect(a).toMatchObject({ kind: 'node', name: 'a', text: 'Alpha', line: 2 });
    expect(a!.box.maxX - a!.box.minX).toBeCloseTo(56.9, 0);
    expect(arrow).toMatchObject({ kind: 'arrow', from: 'a', to: 'b', line: 4 });
    expect(label).toMatchObject({ kind: 'label', text: '$z$' });
    expect(loop).toMatchObject({ kind: 'loop', members: ['n1', 'n2'] });
    expect(loop!.group).toBeDefined();
  });

  it('sees a node whose text or place uses a macro as a node, and what a macro makes as one thing', async () => {
    const source = picture(String.raw`\node[box] (a) at (0,0) {Acc \acadusvalue{acc}};
\node[box] (b) at (\x,0) {Beta};
\made{6}`);
    const context = String.raw`\newcommand{\acadusvalue}[1]{0.91}
\newcommand{\x}{3}
\newcommand{\made}[1]{\node[draw] (m) at (#1,0) {M};}
`;
    const found = describePicture(await new TikzSession().update({ source, context }));
    expect(found.elements).toMatchObject([
      { kind: 'node', name: 'a', text: String.raw`Acc \acadusvalue{acc}` },
      { kind: 'node', name: 'b', text: 'Beta' },
      { kind: 'loop', members: ['m'] },
    ]);
  });

  it.each(['context', 'picture'])(
    'reads a color with semicolons in \\tikzset in the %s',
    async (where) => {
      const styles = String.raw`\tikzset{one/.style={draw, fill={rgb,255:red,51;green,136;blue,187}}, two/.style={draw, fill=green}}
`;
      const nodes = String.raw`\node[one] (a) at (0,0) {A};
\node[two] (b) at (3,0) {B};`;
      const inside = where === 'picture';
      const snapshot = await new TikzSession().update({
        source: picture((inside ? styles : '') + nodes),
        context: inside ? '' : styles,
      });
      expect(snapshot.diagnostics).toEqual([]);
      expect(describePicture(snapshot).elements.map((e) => e.style.fill)).toEqual([
        '#3388bb',
        '#00ff00',
      ]);
    },
  );

  it('keeps lines and offsets when the text has CRLF endings and non-ASCII letters', async () => {
    const source =
      '% Überschrift\r\n\\begin{tikzpicture}\r\n\\node[draw] (ä) at (0,0) {Ünïcode 図};\r\n\\end{tikzpicture}\r\n';
    const [element] = (await described(source)).elements;
    expect(element).toMatchObject({ name: 'ä', line: 3 });
    expect(source.slice(element!.range.from, element!.range.to)).toContain('Ünïcode 図');
  });

  it('describes what it can of broken TikZ', async () => {
    const found = await described(picture('\\node[box] (a) {A};\n\\node[box (b) {'));
    expect(found.elements[0]).toMatchObject({ name: 'a' });
  });
});

describe('checkPicture', () => {
  it('is silent on a tidy figure', async () => {
    expect(
      await findings(
        String.raw`\node[box] (enc) at (0,0) {Encoder};
\node[box] (mid) at (3,0) {Latent};
\node[box] (dec) at (6,0) {Decoder};
\draw[->] (enc) -- node[above] {$x$} (mid);
\draw[->] (mid) -- (dec);
\draw[->] (enc.south) -- ++(0,-0.6) -| (dec.south);
\draw[dashed] (-1.3,0.8) rectangle (7.3,-1.4);`,
        { columnWidthPt: 397 },
      ),
    ).toEqual([]);
  });

  it('is silent on stacks, containers, badges and unequal nodes on a grid', async () => {
    expect(
      await findings(String.raw`\node[box] (s1) at (0,0) {};
\node[box] (s2) at (0.15,0.15) {};
\node[draw, minimum width=5cm, minimum height=3cm] (group) at (6,0) {};
\node[box] (inside) at (6,0) {In};
\node[box] (p) at (0,-4) {A};
\node[box, minimum width=1cm] (q) at (3,-4) {B};
\node[box, minimum width=2.6cm] (r) at (6,-4) {C};
\node[draw, circle, fill=white, inner sep=1pt] (badge) at (group.north east) {1};`),
    ).toEqual([]);
  });

  it('reports overlapping nodes with a move that separates them', async () => {
    const [found] = await findings(
      '\\node[box] (a) at (0,0) {A};\n\\node[box] (b) at (1.6,0.1) {B};',
    );
    expect(found).toMatchObject({
      check: 'overlap',
      elements: ['a', 'b'],
      fix: { op: 'move', element: 'b' },
    });
    expect(found!.message).toContain('overlap by');
  });

  it('reports an arrow through an unrelated node, not through its own ends', async () => {
    const found = await findings(
      String.raw`\node[box] (a) at (0,0) {A};
\node[box] (b) at (4,0) {B};
\node[box] (c) at (8,0) {C};
\draw[->] (a) -- (c);`,
    );
    expect(found).toMatchObject([{ check: 'line-through-node', elements: ['path:3', 'b'] }]);
  });

  it('reports nearly aligned nodes and uneven gaps with fixes', async () => {
    expect(
      await findings('\\node[box] (a) at (0,0) {A};\n\\node[box] (b) at (4,0.1) {B};'),
    ).toMatchObject([{ check: 'nearly-aligned', fix: { op: 'align', how: 'middle' } }]);
    expect(
      await findings(
        '\\node[box] (a) at (0,0) {A};\n\\node[box] (b) at (3,0) {B};\n\\node[box] (c) at (6.6,0) {C};',
      ),
    ).toMatchObject([{ check: 'uneven-gaps', fix: { op: 'distribute', axis: 'horizontal' } }]);
  });

  it('reports text below 6 pt at the printed size', async () => {
    expect(await kinds('\\node[font=\\tiny] (t) {x};')).toEqual(['small-text']);
    expect(await kinds('\\node[font=\\scriptsize] (t) {x};')).toEqual([]);
    expect(await kinds('\\node[font=\\scriptsize] (t) {x};', { printScale: 0.6 })).toEqual([
      'small-text',
    ]);
    expect(await kinds('\\node[scale=0.5] (t) {x};')).toEqual(['small-text']);
  });

  it('reports a picture wider than the column, only when the column is known', async () => {
    const body = '\\node[box] at (0,0) {A};\n\\node[box] at (15,0) {B};';
    expect(await kinds(body, { columnWidthPt: 241 })).toEqual(['too-wide']);
    expect(await kinds(body)).toEqual([]);
  });

  it('reports text wider than the rectangle it is in', async () => {
    expect(
      await kinds('\\draw (0,0) rectangle (1,1);\n\\node at (0.5,0.5) {A label that is too long};'),
    ).toEqual(['text-overflow']);
  });

  it('notes fills that are one grey', async () => {
    expect(
      await kinds(
        '\\node[box, fill=red!30] (a) at (0,0) {A};\n\\node[box, fill=blue!25] (b) at (2.2,0) {B};',
      ),
    ).toContain('greyscale');
    expect(
      await kinds(
        '\\node[box, fill=orange!30] (a) at (0,0) {A};\n\\node[box, fill=blue!45] (b) at (2.2,0) {B};',
      ),
    ).not.toContain('greyscale');
  });

  it('reports connectors thinner than 0.4 pt in print, but not TikZ defaults, borders or grids', async () => {
    expect(await kinds('\\draw[->, very thin] (0,0) -- (1,0);')).toEqual(['thin-line']);
    expect(await kinds('\\draw[->] (0,0) -- (1,0);')).toEqual([]);
    expect(await kinds('\\draw[->, very thin, gray!40] (0,0) -- (1,0);')).toEqual([]);
    expect(await kinds('\\draw[very thin] (0,0) grid (3,2);')).toEqual([]);
    expect(await kinds('\\node[draw, very thin] (a) {Text};')).toEqual([]);
    expect(await kinds('\\draw[->] (0,0) -- (1,0);', { printScale: 0.8 })).toEqual(['thin-line']);
  });

  it('reports text that almost touches its box', async () => {
    expect(await kinds('\\node[draw, inner sep=1pt] (a) {Text};')).toEqual(['tight-padding']);
    expect(await kinds('\\node[draw] (a) {Text};')).toEqual([]);
    expect(await kinds('\\node[inner sep=0pt] (a) {Text};')).toEqual([]);
  });

  it('reports neighbours less than 5 pt apart, but not equal or touching boxes', async () => {
    const row = (x: string, style = 'box, minimum width=3cm'): string =>
      `\\node[box] (a) at (0,0) {A};\n\\node[${style}] (b) at (${x},0) {B};`;
    expect(await findings(row('2.6'))).toMatchObject([{ check: 'crowded', elements: ['a', 'b'] }]);
    expect(await kinds(row('2.9'))).toEqual([]);
    expect(await kinds(row('2.5'))).toEqual([]);
    expect(await kinds(row('2.1', 'box'))).toEqual([]);
  });

  it('reports arrowheads shorter than 3 pt', async () => {
    const arrow = (head: string): string => `\\draw[-{${head}}] (0,0) -- (2,0);`;
    expect(await kinds(arrow('Latex[length=2pt]'))).toEqual(['small-arrowhead']);
    expect(await kinds(arrow('Latex[length=4pt]'))).toEqual([]);
    expect(await kinds('\\draw[-stealth] (0,0) -- (2,0);')).toEqual([]);
  });
});
