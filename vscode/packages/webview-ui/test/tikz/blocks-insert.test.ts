import { type SessionSnapshot, TikzSession, pt, worldPoint } from '@acadus/tikz-engine';
import { describe, expect, it } from 'vitest';
import { BLOCKS } from '../../src/tikz/blocks';
import { blockPicture } from '../../src/tikz/blocks/preview';
import type { Block } from '../../src/tikz/blocks';

const DX = 200;
const DY = -120;

/** Every drawn box moved back by (dx, dy), sorted, so that two pictures compare without regard to ids. */
function boxes(snapshot: SessionSnapshot, skip = 0, dx = 0, dy = 0): number[][] {
  const near = (a: number, b: number) => (Math.abs(a - b) < 0.5 ? 0 : a - b);
  return [...snapshot.bounds.values()]
    .slice(skip)
    .map((box) => [box.minX - dx, box.minY - dy, box.maxX - dx, box.maxY - dy])
    .sort((a, b) => a.map((n, i) => near(n, b[i]!)).find((n) => n !== 0) ?? 0);
}

/** Paste a block's statements twice into an empty picture, as the editor's insert does. */
async function insertTwice(block: Block) {
  const session = new TikzSession();
  const original = await session.update({ source: blockPicture(block) });
  const picture = blockPicture(block);
  const options = picture.slice(0, picture.indexOf(`\n${block.statements}`));
  const statements = original.parse.figure.body.map((statement) =>
    original.source.slice(statement.span.from, statement.span.to),
  );
  let source = `${options}\n\\end{tikzpicture}\n`;
  const snapshots: SessionSnapshot[] = [];
  for (const [x, y] of [
    [DX, DY],
    [-DX, -DY],
  ]) {
    await session.update({ source });
    const outcome = session.apply({
      kind: 'pasteStatements',
      snippets: statements,
      delta: worldPoint(pt(x!), pt(y!)),
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    source = outcome.source;
    snapshots.push(await session.update({ source }));
  }
  return { original, first: snapshots[0]!, second: snapshots[1]!, source };
}

describe('inserting a block', () => {
  it.each(BLOCKS.map((block) => [block.id, block] as const))(
    '%s keeps its layout where it is put, also a second time',
    async (_id, block) => {
      const { original, first, second, source } = await insertTwice(block);
      expect(second.diagnostics, source).toEqual([]);
      const expected = boxes(original);
      const moved = boxes(first, 0, DX, DY);
      const again = boxes(second, expected.length, -DX, -DY);
      for (const [label, actual] of [
        ['first', moved],
        ['second', again],
      ] as const) {
        expect(actual.length, label).toBe(expected.length);
        const worst = Math.max(
          0,
          ...actual.flatMap((box, i) => box.map((n, j) => Math.abs(n - expected[i]![j]!))),
        );
        expect(worst, `${label} copy\n${source}`).toBeLessThan(1);
      }
    },
  );
});
