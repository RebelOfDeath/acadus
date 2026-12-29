import { afterAll, describe, expect, it } from 'vitest';
import { applyOperations, COMPONENTS, type SlideOperation } from '../src';
import { hasFile, hasProgram, Workdir } from './tex';

const work = new Workdir();
afterAll(() => work.dispose());

/** Beside and above the slide there may be rounding, nothing more. */
const MARGIN = 0.05;

describe.skipIf(
  !hasProgram('pdflatex') || !hasFile('booktabs.sty') || !hasFile('example-image.pdf'),
)('components', () => {
  it.each([
    ['169', 'default'],
    ['43', 'default'],
    ['43', 'Madrid'],
  ])('compile and fit on a %s slide with %s', { timeout: 120_000 }, (ratio, theme) => {
    const frames = COMPONENTS.map(({ name }) => `\\begin{frame}{${name}}\n\\end{frame}`).join('\n');
    const deck = `\\documentclass[aspectratio=${ratio}]{beamer}\n\\usetheme{${theme}}\n\\begin{document}\n\\section{One}\n${frames}\n\\end{document}\n`;
    const { source } = applyOperations(
      deck,
      COMPONENTS.map(({ id }, slide): SlideOperation => ({
        op: 'insertElement',
        slide,
        element: { kind: 'component', name: id },
      })),
    );
    const { measurements } = work.measure('pdflatex', 'components', source, {}, 2);
    const { widthCm, heightCm } = measurements;
    expect(measurements.pages).toHaveLength(COMPONENTS.length);
    const outside = measurements.pages.flatMap(({ slide, boxes }) =>
      Object.entries(boxes)
        .filter(
          ([, box]) =>
            box.x < -MARGIN ||
            box.y < -MARGIN ||
            box.x + box.width > widthCm + MARGIN ||
            box.y + box.height > heightCm + MARGIN,
        )
        .map(([id, box]) => ({ component: COMPONENTS[slide]!.id, id, box })),
    );
    expect(outside).toEqual([]);
  });
});
