import { describe, expect, it } from 'vitest';
import { applyOperations, COMPONENTS, flattenElements, parseDeck, searchComponents } from '../src';

const DECK =
  '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{T}\n  Text\n\\end{frame}\n\\end{document}\n';
const add = (name: string, more = {}) =>
  applyOperations(DECK, [
    { op: 'insertElement', slide: 0, element: { kind: 'component', name }, ...more },
  ]);

describe('components', () => {
  it('have ids of their own', () => {
    expect(new Set(COMPONENTS.map(({ id }) => id)).size).toBe(COMPONENTS.length);
  });

  it.each(COMPONENTS.map(({ id }) => id))(
    '%s goes on a slide as elements that can be edited',
    (id) => {
      const { source } = add(id);
      const [slide] = parseDeck(source).slides;
      expect(slide!.elements.length).toBeGreaterThan(1);
      expect(flattenElements(slide!.elements).map(({ kind }) => kind)).not.toContain('raw');
      const placed = parseDeck(add(id, { at: { x: 1, y: 2, width: 10 } }).source).slides[0]!;
      expect(placed.elements.at(-1)!.placement).toMatchObject({ x: 1, y: 2, width: 10 });
    },
  );

  it('take only colors of the theme', () => {
    for (const { source } of COMPONENTS)
      expect(source).not.toMatch(/\b(red|blue|green|orange|gray|HTML)\b/);
  });

  it('take their colors and fonts from commands that the PowerPoint export knows', () => {
    for (const { source } of COMPONENTS) expect(source).not.toMatch(/\\usebeamer/);
  });

  it('do not start with a group, which Beamer would take for the subtitle', () => {
    for (const { source } of COMPONENTS) expect(source).toMatch(/^\\/);
  });

  it('bring the packages they need', () => {
    expect(add('results-table').source).toContain('\\usepackage{booktabs}');
    expect(add('flowchart').source).toMatch(/\\usetikzlibrary\{[^}]*shapes\.geometric/);
  });

  it('name themselves when an id is wrong', () => {
    expect(() => add('nothing')).toThrow(/The components are key-message, /);
  });

  it('are found by name, by category and by other words for them', () => {
    const ids = (query: string) => searchComponents(query).map(({ id }) => id);
    expect(ids('takeaway')).toContain('key-message');
    expect(ids('prisma')).toEqual(['funnel']);
    expect(ids('results table')).toContain('results-table');
    expect(ids('')).toHaveLength(COMPONENTS.length);
    expect(ids('zebra')).toEqual([]);
  });
});
