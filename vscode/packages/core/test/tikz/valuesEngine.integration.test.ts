// The values as the diagram engine reads them. Needs the built engine (`npm run build`), else it is skipped.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type * as Engine from '../../../tikz-engine/src/index';
import { valueDefinitions } from '../../src/tikz/values';

const file = path.resolve(import.meta.dirname, '../../../tikz-engine/dist/engine.mjs');

const SOURCE = `\\begin{tikzpicture}
\\node[draw] (a) {Accuracy \\acadusvalue{test_acc}};
\\node at (0,2) {$\\acadusvalue{loss}$ \\acadusvalue {unknown}};
\\end{tikzpicture}
`;

describe.skipIf(!existsSync(file))('generated values on the canvas', () => {
  it('draws the current values and keeps the macros in the node text', async () => {
    const engine = (await import(pathToFileURL(file).href)) as typeof Engine;
    const context = valueDefinitions(
      ['loss', 'test_acc', 'unknown'],
      new Map([
        ['loss', '0.12'],
        ['test_acc', '93.3\\%'],
      ]),
    );
    const snapshot = await new engine.TikzSession().update({ source: SOURCE, context });
    const drawn = JSON.stringify(snapshot.semantic);
    expect(drawn).toContain('Accuracy 93.3\\\\%');
    expect(drawn).toContain('$0.12$ ??');

    // What the editor offers to edit is the source, with the macro.
    const spans: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value !== 'object' || value === null) return;
      const span = (value as { textSpan?: { from: number; to: number } }).textSpan;
      if (span) spans.push(snapshot.parse.source.slice(span.from, span.to));
      Object.values(value).forEach(walk);
    };
    walk(snapshot.parse.figure);
    expect(spans).toContain('Accuracy \\acadusvalue{test_acc}');
  });
});
