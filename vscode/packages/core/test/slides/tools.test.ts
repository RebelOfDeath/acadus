import { describe, expect, it } from 'vitest';
import {
  registerLatexServices,
  registerSlidesServices,
  registerTikzServices,
  TOOL_HANDLERS,
  TOOL_SPECS,
} from '../../src';
import { slidesToMeasure, toOperation } from '../../src/slides/tools/operations';
import { createToolboxEnv } from '../ops/helpers';

const DECK = [
  '\\documentclass{beamer}',
  '\\begin{document}',
  '\\begin{frame}{One}',
  '  Hello',
  '\\end{frame}',
  '\\end{document}',
  '',
].join('\n');

/** Every program is missing, as on a computer without TeX. */
function setup() {
  const env = createToolboxEnv({
    files: {
      '/project/talk.tex': DECK,
      '/project/part.tex': '\\begin{frame}{Part}x\\end{frame}\n',
    },
    handlers: TOOL_HANDLERS,
    registrations: [registerLatexServices, registerTikzServices, registerSlidesServices],
  });
  return { ...env, text: () => env.platform.documents.readText('/project/talk.tex') };
}

describe('the slide tools without TeX', () => {
  it('still list and edit, and say that nothing was checked', async () => {
    const { toolbox, text } = setup();
    const listed = JSON.parse((await toolbox.call('acadus_slides_list', {})).text) as {
      decks: { file: string }[];
    };
    expect(listed.decks.map((d) => d.file)).toContain('talk.tex');
    const edited = await toolbox.call('acadus_slides_edit', {
      file: 'talk.tex',
      operations: [{ op: 'setTitle', slide: 0, text: 'Two' }],
    });
    expect(JSON.parse(edited.text)).toMatchObject({
      changed: true,
      changedSlides: [0],
      notChecked: expect.stringContaining('pdflatex') as string,
    });
    expect(await text()).toBe(DECK.replace('One', 'Two'));
  });

  it('refuse what needs positions, a path outside and an unknown template', async () => {
    const { toolbox, text } = setup();
    const move = await toolbox.call('acadus_slides_edit', {
      file: 'talk.tex',
      operations: [{ op: 'moveElements', elements: ['0/0'], by: { x: 1, y: 0 } }],
    });
    expect(move.text).toMatch(/^Operation 1 \(moveElements\) was refused: /);
    expect(await text()).toBe(DECK);
    for (const name of ['list', 'inspect', 'render', 'export']) {
      const outside = await toolbox.call(`acadus_slides_${name}`, {
        file: '../x/talk.tex',
        ...(name === 'render' ? { slide: 0 } : {}),
      });
      expect(outside.text, name).toContain('outside the project');
    }
    const inspect = await toolbox.call('acadus_slides_inspect', { file: 'talk.tex' });
    expect(inspect).toMatchObject({ isError: true });
    expect(inspect.text).toContain('pdflatex');
  });
});

describe('operations as agents write them', () => {
  it('become those of the engine', () => {
    expect(toOperation({ op: 'setTitle', slide: 0, text: ' ' })).toMatchObject({ text: null });
    expect(toOperation({ op: 'moveSlides', slides: [2], at: 0 })).toEqual({
      op: 'moveSlides',
      slides: [2],
      to: 0,
    });
    expect(
      toOperation({ op: 'addItem', element: '0/0', text: 'a', afterItem: -1, nested: null }),
    ).toEqual({ op: 'addItem', element: '0/0', text: 'a', after: -1 });
    expect(
      toOperation({
        op: 'insertElement',
        slide: 0,
        x: 1,
        y: 2,
        width: 3,
        content: { kind: 'table', rows: [['a']], columnSpec: 'l' },
      }),
    ).toEqual({
      op: 'insertElement',
      slide: 0,
      at: { x: 1, y: 2, width: 3 },
      element: { kind: 'table', rows: [['a']], columns: 'l' },
    });
    expect(toOperation({ op: 'setColumnWidth', element: '0/0.0', columnWidth: '3cm' })).toEqual({
      op: 'setColumnWidth',
      element: '0/0.0',
      width: '3cm',
    });
  });

  it('take at for the new number of a slide, a section, a row and a column', () => {
    for (const op of ['moveSection', 'moveRow', 'moveColumn']) {
      expect(toOperation({ op, at: 2, to: null })).toEqual({ op, to: 2 });
    }
    expect(toOperation({ op: 'moveItem', element: '0/0', item: 0, to: 'up' })).toMatchObject({
      to: 'up',
    });
  });

  it('are refused with what they lack', () => {
    const insert = (more: object) => () => toOperation({ op: 'insertElement', slide: 0, ...more });
    expect(insert({})).toThrow('content with a kind: icon, text, list');
    expect(insert({ content: { kind: 'table', rows: ['a'] } })).toThrow('a list of lists of texts');
    expect(insert({ content: { kind: 'text', text: 'a' }, x: 1 })).toThrow('x, y and width');
  });

  it('name the slides to compile first', () => {
    expect(
      slidesToMeasure([
        { op: 'alignElements', elements: ['4/0', '4/1.0'], edge: 'left' },
        { op: 'placeSlide', slide: 2 },
        { op: 'setText', element: '7/0', text: '' },
        { op: 'takeOut', element: '5/1.0.0' },
      ]),
    ).toEqual([2, 4, 5]);
  });

  it('are all described to the agent', () => {
    const spec = TOOL_SPECS.find((s) => s.name === 'acadus_slides_edit')!;
    const { properties } = (
      spec.inputSchema.properties['operations'] as unknown as {
        items: { properties: Record<string, { description: string }> };
      }
    ).items;
    const named = properties['op']!.description.match(/[a-z]+[A-Z]\w*/g)!;
    const { toolbox } = setup();
    return toolbox
      .call('acadus_slides_edit', { file: 'talk.tex', operations: [{ op: 'none' }] })
      .then(({ text }) => {
        const known = /There are (.*?)\. Nothing/.exec(text)![1]!.split(', ');
        // These two take offsets of the source, which only the editor page has.
        expect(known.filter((op) => !named.includes(op))).toEqual(['formatRange', 'insertValueAt']);
        // This one becomes a setSource before the engine sees it.
        expect(named.filter((op) => !known.includes(op))).toEqual(['setIcon']);
        for (const op of named) expect(spec.description).toContain(op);
      });
  });
});
