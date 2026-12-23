import { describe, expect, it } from 'vitest';
import { colorHex, joinMix, rgbSpec, splitMix } from '../../src/tikz/panels/colors';
import { moveAction, resizeAction } from '../../src/tikz/panels/geometry';
import {
  type FieldValue,
  fieldAction,
  paintAction,
  sectionsOf,
  targetsOf,
} from '../../src/tikz/panels/model';
import { styleDefinitions } from '../../src/tikz/panels/picture';
import { dropAction, layerTree, plainText } from '../../src/tikz/panels/tree';
import { parseQuantity, toFieldUnit } from '../../src/tikz/panels/units';
import { FakeEditor } from './fakeEditor';

const FIGURE = String.raw`\begin{tikzpicture}[box/.style={draw, fill=blue!20, rounded corners=2pt}]
  \node[box] (enc) at (0,0) {Encoder};
  \node[box, fill=red!10] (dec) at (4,0) {Decoder};
  \draw[->] (enc) -- node[above] {$z$} (dec);
  \node (plain) at (0,-2) {Plain};
\end{tikzpicture}
`;

async function setup(source = FIGURE, context = '') {
  const editor = await FakeEditor.open(source, context);
  const fields = (...texts: string[]) => {
    const targets = targetsOf(
      editor.engine,
      editor.snapshot,
      texts.map((t) => editor.byText(t)),
    );
    const sections = sectionsOf(editor.engine, editor.snapshot, targets);
    return {
      targets,
      sections,
      field: (key: string) => {
        const found = sections.flatMap((s) => s.fields).find((f) => f.key === key);
        if (!found) throw new Error(`No field ${key}.`);
        return found;
      },
    };
  };
  /** Writes one field and returns the new source. */
  const write = async (texts: string[], key: string, value: FieldValue, toStyle = false) => {
    const action = fieldAction(editor.engine, fields(...texts).field(key), value, toStyle);
    expect(action).toBeDefined();
    expect(await editor.run(action!, 'test'), editor.messages.join()).toBe(true);
    expect(editor.snapshot.diagnostics).toEqual([]);
    return editor.source;
  };
  return { editor, fields, write };
}

describe('inspector fields', () => {
  it('say where a value comes from and keep the notation of the author', async () => {
    const { fields } = await setup();
    const one = fields('Encoder').field('fill-color');
    expect(one.value).toBe('blue!20');
    expect(one.style).toMatchObject({ name: 'box' });
    expect(one.style?.targetId).toBeDefined();
    expect(fields('Decoder').field('fill-color')).toMatchObject({
      value: 'red!10',
      origin: { kind: 'own' },
    });
  });

  it('shows the lengths a style sets, not the defaults of TikZ', async () => {
    const { fields } = await setup(
      String.raw`\begin{tikzpicture}[big/.style={draw, inner sep=1mm, minimum width=2.4cm, minimum size=1cm}]
\node[big] {A};
\end{tikzpicture}`,
    );
    const one = fields('A');
    expect(one.field('node-minimum-width').value).toBeCloseTo(28.45, 1);
    expect(one.field('node-minimum-height').value).toBeCloseTo(28.45, 1);
    expect(one.field('node-inner-sep').value).toBeCloseTo(2.845, 2);
  });

  it('lets an option written before the style lose to it', async () => {
    const { fields } = await setup(
      String.raw`\begin{tikzpicture}[box/.style={fill=blue}]
\node[fill=red, box] {A};
\end{tikzpicture}`,
    );
    expect(fields('A').field('fill-color').origin).toMatchObject({ kind: 'style', name: 'box' });
  });

  it('marks values that differ and writes all of them in one action', async () => {
    const { editor, fields, write } = await setup();
    expect(fields('Encoder', 'Decoder').field('fill-color').mixed).toBe(true);
    expect(fields('Encoder', 'Decoder').field('stroke-color').mixed).toBe(false);
    const source = await write(['Encoder', 'Decoder'], 'fill-color', 'green!30');
    expect(editor.runs).toHaveLength(1);
    expect(editor.runs[0]!.action.kind).toBe('setProperties');
    expect(source.match(/fill=green!30/g)).toHaveLength(2);
    expect(source).toContain('box/.style={draw, fill=blue!20');
  });

  it('changes the shared style when asked to', async () => {
    const { write } = await setup();
    const source = await write(['Encoder'], 'fill-color', 'orange!40', true);
    expect(source).toContain('box/.style={draw, fill=orange!40, rounded corners=2pt}');
    expect(source).toContain(String.raw`\node[box] (enc)`);
  });

  it('does not offer to change a style of the preamble', async () => {
    const { fields } = await setup(
      '\\begin{tikzpicture}\n\\node[big] {A};\n\\end{tikzpicture}\n',
      '\\tikzset{big/.style={fill=red}}',
    );
    const field = fields('A').field('fill-color');
    expect(field.style).toMatchObject({ name: 'big' });
    expect(field.style?.targetId).toBeUndefined();
    expect(field.style?.reason).toContain('preamble');
  });

  it.each([
    ['line-width', 1.5, 'line width=1.5pt'],
    ['dash-style', 'dashed', 'dashed'],
    ['node-shape', 'circle', 'circle'],
    ['node-minimum-width', 56.9, 'minimum width=56.9pt'],
    ['node-inner-sep', 2, 'inner sep=2pt'],
    ['node-font:size', 'footnotesize', 'font=\\footnotesize'],
    ['node-font:weight', 'bold', '\\bfseries'],
    ['node-text-color', 'blue', 'text=blue'],
    ['rounded-corners', 5, 'rounded corners=5pt'],
    ['fill-opacity', 0.5, 'fill opacity=0.5'],
    ['rotate', 30, 'rotate=30'],
    ['xshift', 10, 'xshift=10pt'],
  ] as [string, FieldValue, string][])('writes %s', async (key, value, expected) => {
    const { write } = await setup();
    const source = await write(['Encoder'], key, value);
    expect(source.split('\n')[1]).toContain(expected);
    // Nothing else moved.
    expect(source.split('\n')[2]).toBe(FIGURE.split('\n')[2]);
  });

  it('writes arrow tips on a line', async () => {
    const { editor } = await setup();
    const id = layerTree(editor.snapshot).find((layer) => layer.kind === 'arrow')!.id;
    const targets = targetsOf(editor.engine, editor.snapshot, [id]);
    const field = sectionsOf(editor.engine, editor.snapshot, targets)
      .flatMap((section) => section.fields)
      .find((f) => f.key === 'arrow-tip-start')!;
    await editor.run(fieldAction(editor.engine, field, 'arrow')!, 'test');
    expect(editor.source).toContain(String.raw`\draw[<->] (enc)`);
  });

  it('switches a fill off and on', async () => {
    const { editor, fields } = await setup();
    await editor.run(paintAction(fields('Plain').targets, 'fill', true)!, 'test');
    expect(editor.source).toMatch(/\\node\[fill\] \(plain\)/);
    await editor.run(paintAction(fields('Plain').targets, 'fill', false)!, 'test');
    expect(fields('Plain').sections.find((s) => s.id === 'fill')?.paint?.enabled).toBe(false);
  });

  it('lists the styles of the picture with their targets', async () => {
    const { editor } = await setup();
    const [box] = styleDefinitions(editor.engine, editor.snapshot);
    expect(box).toMatchObject({ name: 'box' });
    expect(box!.options.get('fill')).toBe('blue!20');
    expect(box!.targetId).toBeDefined();
  });
});

describe('position and size', () => {
  it('moves the selection so that its center lands where typed', async () => {
    const { editor } = await setup();
    const id = editor.byText('Encoder');
    await editor.run(moveAction(editor.engine, editor.snapshot, [id], 'x', 1)!, 'move');
    expect(editor.source).toContain('(enc) at (1,0)');
  });

  it('sets a minimum size on a node and resizes a shape', async () => {
    const { editor } = await setup(
      '\\begin{tikzpicture}\n\\draw (0,0) rectangle (2,1);\n\\end{tikzpicture}\n',
    );
    const id = [...editor.snapshot.bounds.keys()][0]!;
    const action = resizeAction(editor.engine, editor.snapshot, id, 'width', 3, undefined)!;
    await editor.run(action, 'resize');
    expect(editor.source).toContain('rectangle (3,1)');
  });
});

describe('layers', () => {
  it('names elements for people', async () => {
    const { editor } = await setup();
    expect(layerTree(editor.snapshot).map((layer) => layer.name)).toEqual([
      'Encoder',
      'Decoder',
      'Arrow from enc to dec',
      'Plain',
    ]);
    expect(layerTree(editor.snapshot)[2]!.children.map((child) => child.name)).toEqual(['z']);
    expect(plainText(String.raw`Encoder\\$f_\theta$`)).toBe('Encoder f_theta');
  });

  const nodes = `\\begin{tikzpicture}\n${['a', 'b', 'c', 'd']
    .map((n, i) => `  \\node (${n}) at (${i},0) {${n}};`)
    .join('\n')}\n\\end{tikzpicture}\n`;

  it.each([
    [0, 2, 'after', 'bcad'],
    [0, 3, 'after', 'bcda'],
    [3, 1, 'before', 'adbc'],
    [2, 0, 'before', 'cabd'],
    [1, 3, 'before', 'acbd'],
  ] as const)('drags item %i %s %i in one action', async (from, onto, place, order) => {
    const { editor } = await setup(nodes);
    const tree = layerTree(editor.snapshot);
    const action = dropAction(tree, tree[from]!.id, tree[onto]!.id, place)!;
    expect(await editor.run(action, 'drag')).toBe(true);
    expect(
      layerTree(editor.snapshot)
        .map((layer) => layer.name)
        .join(''),
    ).toBe(order);
  });

  it('ignores a drop that changes nothing', async () => {
    const { editor } = await setup(nodes);
    const tree = layerTree(editor.snapshot);
    expect(dropAction(tree, tree[1]!.id, tree[0]!.id, 'after')).toBeUndefined();
    expect(dropAction(tree, tree[1]!.id, tree[1]!.id, 'before')).toBeUndefined();
  });
});

describe('colors and units', () => {
  it('reads mixes, document colors and custom values', () => {
    expect(colorHex('blue!20')).toBe('#ccccff');
    expect(colorHex('red!50!blue')).toBe('#800080');
    expect(colorHex('brand!100', new Map([['brand', '#0a141e']]))).toBe('#0a141e');
    expect(colorHex(rgbSpec('#0a141e')!)).toBe('#0a141e');
    expect(colorHex('nosuchcolor')).toBeUndefined();
    expect(splitMix('blue!20')).toEqual({ base: 'blue', percent: 20 });
    expect(joinMix('blue', 100)).toBe('blue');
  });

  it('accepts units', () => {
    expect(parseQuantity(' 2,5 cm ', 'pt')).toEqual({ value: 2.5, unit: 'cm' });
    expect(toFieldUnit('10mm', 'cm')).toBeCloseTo(1);
    expect(toFieldUnit('3', 'pt')).toBe(3);
    expect(toFieldUnit('3deg', 'cm')).toBeUndefined();
    expect(toFieldUnit('abc', 'pt')).toBeUndefined();
  });
});
