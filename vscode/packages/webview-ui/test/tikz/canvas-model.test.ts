import * as engine from '@acadus/tikz-engine';
import { describe, expect, it } from 'vitest';
import { simplify, smooth } from '../../src/tikz/model/freehand';
import {
  constrainAngle,
  fitCamera,
  toScreen,
  toWorld,
  zoomAt,
} from '../../src/tikz/model/geometry';
import { remapIds, shiftOffset } from '../../src/tikz/model/remap';
import { SceneIndex } from '../../src/tikz/model/scene';
import {
  addNodeName,
  addPictureStyles,
  missingLibraries,
  renameClashingStyles,
} from '../../src/tikz/model/source';

const picture = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\n`;

async function indexOf(body: string) {
  const session = new engine.TikzSession();
  return new SceneIndex(await session.update({ source: picture(body) }));
}

const CM = 28.4527559055;
const at = (x: number, y: number) => ({ x: x * CM, y: y * CM });

describe('camera', () => {
  const camera = { scale: 2, tx: 100, ty: 50 };

  it('converts both ways', () => {
    const p = { x: 12, y: -7 };
    const back = toWorld(camera, toScreen(camera, p));
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });

  it('keeps the point under the pointer while zooming', () => {
    const screen = { x: 300, y: 200 };
    const before = toWorld(camera, screen);
    const after = toWorld(zoomAt(camera, screen, 1.7), screen);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('centers what it fits', () => {
    const fitted = fitCamera({ minX: 0, minY: 0, maxX: 100, maxY: 50 }, 800, 600);
    const center = toScreen(fitted, { x: 50, y: 25 });
    expect(center.x).toBeCloseTo(400);
    expect(center.y).toBeCloseTo(300);
  });

  it('constrains a direction to steps of 45 degrees', () => {
    const p = constrainAngle({ x: 0, y: 0 }, { x: 10, y: 1 });
    expect(p.y).toBeCloseTo(0);
  });
});

describe('freehand', () => {
  it('keeps the corners of a stroke and drops the points between them', () => {
    const stroke = [0, 1, 2, 3, 4].map((x) => ({ x, y: 0 })).concat([{ x: 4, y: 4 }]);
    expect(simplify(stroke, 0.1)).toEqual([
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
    ]);
    expect(smooth(simplify(stroke, 0.1))).toHaveLength(2);
  });
});

describe('scene', () => {
  const BODY = String.raw`\node[draw] (a) at (0,0) {A};
\node[draw] (b) at (3,0) {B};
\draw[->] (a) -- (b);
\begin{scope}
  \draw (0,-2) -- (3,-2);
\end{scope}`;

  it('hits a thin line within the tolerance only', async () => {
    const index = await indexOf(BODY);
    const line = index.hit({ x: 1 * CM, y: -2 * CM + 2 }, 3);
    expect(line).toBeDefined();
    expect(index.hit({ x: 1 * CM, y: -2 * CM + 9 }, 3)).toBeUndefined();
  });

  it('selects the group at first and its contents once inside', async () => {
    const index = await indexOf(BODY);
    const leaf = index.hit(at(1, -2), 3)!;
    const group = index.target(leaf, undefined);
    expect(index.items.get(group)?.kind).toBe('scope');
    expect(index.target(leaf, group)).toBe(leaf);
  });

  it('can look for nodes under whatever is drawn over them', async () => {
    const index = await indexOf(`${BODY}\n\\draw (-1,0) -- (0,0);`);
    const point = { x: -0.15 * CM, y: 0 };
    const top = index.hit(point, 2)!;
    expect(index.items.get(top)?.kind).toBe('path');
    const node = index.hit(point, 2, (item) => item.kind === 'node')!;
    expect(index.items.get(node)?.name).toBe('a');
  });

  it('finds elements again after statements are added before them', async () => {
    const before = await indexOf(BODY);
    const after = await indexOf(`\\node (z) at (9,9) {Z};\n${BODY}`);
    const ids = [...before.items.values()].map((item) => item.id);
    const moved = remapIds(before, after, ids);
    expect(moved).toHaveLength(ids.length);
    expect(moved.map((id) => after.items.get(id)!.name ?? after.items.get(id)!.kind)).toEqual(
      ids.map((id) => before.items.get(id)!.name ?? before.items.get(id)!.kind),
    );
  });

  it('shifts an offset behind an edit and leaves one before it', () => {
    expect(shiftOffset('abc def', 'abc xx def', 0)).toBe(0);
    expect(shiftOffset('abc def', 'abc xx def', 4)).toBe(7);
  });
});

describe('source edits', () => {
  it('adds only the styles the picture does not define', () => {
    const source = '\\begin{tikzpicture}[a/.style={draw}]\n\\end{tikzpicture}\n';
    const next = addPictureStyles(source, 0, { a: 'fill', b: 'red' });
    expect(next).toContain('[a/.style={draw}, b/.style={red}]');
  });

  it('names a node after its options', () => {
    expect(addNodeName('\\node[draw] at (0,0) {A};', 0, 'n1')).toBe(
      '\\node[draw] (n1) at (0,0) {A};',
    );
  });

  it('ignores libraries in comments', () => {
    expect(missingLibraries(['fit'], '% \\usetikzlibrary{fit}\n')).toEqual(['fit']);
    expect(missingLibraries(['fit'], '\\usetikzlibrary{calc, fit}')).toEqual([]);
  });

  it('gives a style of a block another name when the document means something else by it', () => {
    const styles = { box: 'draw, fill=blue!12', link: 'draw=black' };
    const statements = '\\node[box] (a) {box};\n\\draw[link, ->] (a) -- (0,1);';
    const known = '\\begin{tikzpicture}[box/.style={fill=red}, link/.style = {draw = black}]';
    const renamed = renameClashingStyles(statements, styles, known);
    expect(renamed.styles).toEqual({ box2: 'draw, fill=blue!12', link: 'draw=black' });
    expect(renamed.statements).toBe('\\node[box2] (a) {box};\n\\draw[link, ->] (a) -- (0,1);');
  });

  it('uses the renamed style again for a second insert', () => {
    const known = '[box/.style={fill=red}, box2/.style={draw}]';
    const renamed = renameClashingStyles('\\node[box] {};', { box: 'draw' }, known);
    expect(renamed.statements).toBe('\\node[box2] {};');
  });
});
