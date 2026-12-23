import { describe, expect, it } from 'vitest';
import { TikzSession } from '../src/index';

/** The first and last points of the path drawn by the last statement of the picture, in pt. */
async function ends(body: string) {
  const source = `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\n`;
  const snapshot = await new TikzSession().update({ source });
  const paths = snapshot.semantic.scene.elements.filter((e) => e.kind === 'Path');
  const commands = paths.at(-1)!.commands;
  const first = commands[0]!;
  const last = commands.at(-1)!;
  if (first.kind !== 'M' || last.kind !== 'C') throw new Error('not a curve');
  return { from: first.to, to: last.to };
}

const CM = 28.4527559055;
const NODES = String.raw`\node[draw, circle, minimum size=1cm] (a) at (0,0) {};
\node[draw, minimum width=2cm, minimum height=1cm] (b) at (4,0) {};`;

describe('curves to nodes', () => {
  it('stop at the border of a circle and of a rectangle named without an anchor', async () => {
    const { from, to } = await ends(`${NODES}\n\\draw (a) .. controls (1,0) and (2,0) .. (b);`);
    expect(from.x / CM).toBeGreaterThan(0.45);
    expect(from.x / CM).toBeLessThan(0.6);
    expect(to.x / CM).toBeGreaterThan(2.9);
    expect(to.x / CM).toBeLessThan(3.01);
  });

  it('leave the border in the direction of the control points', async () => {
    const { from, to } = await ends(`${NODES}\n\\draw (a) .. controls (0,2) and (4,2) .. (b);`);
    expect(from.x).toBeCloseTo(0, 3);
    expect(from.y / CM).toBeGreaterThan(0.45);
    expect(to.x / CM).toBeCloseTo(4, 3);
    expect(to.y / CM).toBeGreaterThan(0.45);
  });

  it('keep the points that are written when an anchor or a coordinate is given', async () => {
    const { from, to } = await ends(
      `${NODES}\n\\draw (a.center) .. controls (1,1) and (2,1) .. (3.5,0);`,
    );
    expect(from.x).toBeCloseTo(0, 3);
    expect(to.x / CM).toBeCloseTo(3.5, 3);
  });

  it('continue from a node that a curve has just reached', async () => {
    const source = `${NODES}\n\\draw (0,2) .. controls (0,1) .. (a) -- (b);`;
    const snapshot = await new TikzSession().update({
      source: `\\begin{tikzpicture}\n${source}\n\\end{tikzpicture}\n`,
    });
    const commands = snapshot.semantic.scene.elements
      .filter((e) => e.kind === 'Path')
      .at(-1)!.commands;
    const line = commands.at(-1)!;
    expect(line.kind).toBe('L');
    if (line.kind === 'L') expect(line.to.x / CM).toBeLessThan(3.01);
  });
});
