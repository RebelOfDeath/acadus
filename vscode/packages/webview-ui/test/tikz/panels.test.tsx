import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { BLOCKS, insertBlock } from '../../src/tikz/blocks';
import { BLOCK_DRAG_TYPE } from '../../src/tikz/editor';
import { Inspector, Layers, Palette } from '../../src/tikz/panels';
import { click, press } from '../helpers';
import { FakeEditor } from './fakeEditor';

const FIGURE = String.raw`\begin{tikzpicture}[box/.style={draw, fill=blue!20}]
  \node[box] (enc) at (0,0) {Encoder};
  \node[box] (dec) at (4,0) {Decoder};
  \draw[->] (enc) -- (dec);
\end{tikzpicture}
`;

let root: HTMLElement | undefined;

afterEach(() => {
  if (root) render(null, root);
  root?.remove();
  root = undefined;
});

/** Renders one panel and lets its effects and the engine work finish. */
async function show(Panel: typeof Inspector, editor: FakeEditor): Promise<HTMLElement> {
  root = document.body.appendChild(document.createElement('div'));
  const host = root;
  await act(() => render(<Panel editor={editor} />, host));
  return host;
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

function field(host: HTMLElement, label: string): HTMLInputElement {
  const found = [...host.querySelectorAll('label')].find((l) => l.textContent === label);
  const control = found && host.querySelector(`[id="${found.htmlFor}"]`);
  if (!control) throw new Error(`No field ${label}.`);
  return control as HTMLInputElement;
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Inspector', () => {
  it('shows the picture when nothing is selected', async () => {
    const host = await show(Inspector, await FakeEditor.open(FIGURE));
    expect(host.querySelector('h2')!.textContent).toBe('Picture');
    expect(host.textContent).toContain('column width');
    expect(host.textContent).toContain('box');
  });

  it('writes a typed value with its unit and follows the selection', async () => {
    const editor = await FakeEditor.open(FIGURE);
    const host = await show(Inspector, editor);
    await act(() => editor.select([editor.byText('Encoder')]));
    expect(host.querySelector('h2')!.textContent).toBe('Encoder');
    expect(host.textContent).toContain('From style box.');
    const x = field(host, 'X');
    await type(x, '10mm');
    await press(x, 'Enter');
    await settle();
    expect(editor.source).toContain('(enc) at (1,0)');
    expect(field(host, 'X').value).toBe('1 cm');
  });

  it('steps with the arrow keys and marks mixed values', async () => {
    const editor = await FakeEditor.open(FIGURE);
    const host = await show(Inspector, editor);
    await act(() => editor.select([editor.byText('Encoder'), editor.byText('Decoder')]));
    expect(host.querySelector('h2')!.textContent).toBe('2 elements');
    await press(field(host, 'Line width'), 'ArrowUp');
    await settle();
    expect(editor.runs).toHaveLength(1);
    expect(editor.source.match(/line width=/g)).toHaveLength(2);
  });

  it('scrubs with previews and runs once', async () => {
    const editor = await FakeEditor.open(FIGURE);
    const host = await show(Inspector, editor);
    await act(() => editor.select([editor.byText('Encoder')]));
    const label = [...host.querySelectorAll('label')].find((l) => l.textContent === 'X')!;
    const pointer = (name: string, clientX: number) =>
      act(() => {
        label.dispatchEvent(
          new PointerEvent(name, { clientX, button: 0, bubbles: true, pointerId: 1 }),
        );
      });
    await pointer('pointerdown', 0);
    await pointer('pointermove', 20);
    await pointer('pointermove', 40);
    expect(editor.runs).toHaveLength(0);
    expect(editor.previews.filter(Boolean)).toHaveLength(2);
    await pointer('pointerup', 40);
    await settle();
    expect(editor.previews.at(-1)).toBeNull();
    expect(editor.runs).toHaveLength(1);
    expect(editor.source).toContain('(enc) at (1,0)');
  });

  it('commits the text on leaving the field', async () => {
    const editor = await FakeEditor.open(FIGURE);
    const host = await show(Inspector, editor);
    await act(() => editor.select([editor.byText('Encoder')]));
    const text = host.querySelector('textarea')!;
    await type(text as unknown as HTMLInputElement, 'Query encoder');
    await act(() => {
      text.dispatchEvent(new FocusEvent('blur'));
    });
    await settle();
    expect(editor.source).toContain('{Query encoder}');
  });

  it('changes the shared style when that is chosen', async () => {
    const editor = await FakeEditor.open(FIGURE);
    const host = await show(Inspector, editor);
    await act(() => editor.select([editor.byText('Encoder')]));
    const scope = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Style box')!;
    await click(scope);
    await click(field(host, 'Fill color'));
    await click(host.querySelector('[aria-label="teal!20"]')!);
    await settle();
    expect(editor.source).toContain('box/.style={draw, fill=teal!20}');
  });
});

describe('Layers', () => {
  it('lists the elements and reorders them with the keyboard', async () => {
    const editor = await FakeEditor.open(FIGURE);
    const host = await show(Layers, editor);
    const names = () => [...host.querySelectorAll('.tikz-layer__name')].map((n) => n.textContent);
    expect(names()).toEqual(['Encoder', 'Decoder', 'Arrow from enc to dec']);
    const tree = host.querySelector('[role="tree"]')!;
    await press(tree, 'ArrowDown');
    expect(editor.state.selection).toEqual([editor.byText('Encoder')]);
    await press(tree, 'ArrowDown', { altKey: true });
    await settle();
    expect(names()).toEqual(['Decoder', 'Encoder', 'Arrow from enc to dec']);
  });

  it('groups and ungroups the selection', async () => {
    const editor = await FakeEditor.open(FIGURE);
    const host = await show(Layers, editor);
    const tree = host.querySelector('[role="tree"]')!;
    await press(tree, 'ArrowDown');
    await press(tree, 'ArrowDown', { shiftKey: true });
    await press(tree, 'g', { metaKey: true });
    await settle();
    expect(editor.source).toContain('\\begin{scope}');
    expect(host.textContent).toContain('Group of 2');
    await press(tree, 'g', { metaKey: true, shiftKey: true });
    await settle();
    expect(editor.source).not.toContain('\\begin{scope}');
  });

  it('renders only the rows in view', async () => {
    const lines = Array.from({ length: 400 }, (_, i) => `\\node at (${i},0) {n${i}};`);
    const editor = await FakeEditor.open(
      `\\begin{tikzpicture}\n${lines.join('\n')}\n\\end{tikzpicture}\n`,
    );
    const host = await show(Layers, editor);
    expect(host.querySelectorAll('[role="treeitem"]').length).toBeLessThan(60);
  });
});

describe('Palette', () => {
  it('searches, draws previews and inserts', async () => {
    const editor = await FakeEditor.open(FIGURE);
    const host = await show(Palette, editor);
    expect(host.querySelectorAll('.tikz-block')).toHaveLength(BLOCKS.length);
    await type(host.querySelector('input')!, 'dataset');
    const buttons = host.querySelectorAll<HTMLButtonElement>('.tikz-block');
    expect(buttons.length).toBeGreaterThan(0);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 500)));
    expect(buttons[0]!.querySelector('img')!.src).toMatch(/^data:image\/svg\+xml/);
    const data = new Map<string, string>();
    const drag = new Event('dragstart', { bubbles: true });
    Object.defineProperty(drag, 'dataTransfer', {
      value: { setData: (kind: string, value: string) => data.set(kind, value) },
    });
    buttons[0]!.dispatchEvent(drag);
    expect(data.get(BLOCK_DRAG_TYPE)).toBe('dataset');
    await click(buttons[0]!);
    expect(editor.inserted).toHaveLength(1);
  });
});

describe('insertBlock', () => {
  it('asks for the libraries the document lacks', async () => {
    const editor = await FakeEditor.open(FIGURE, '\\usetikzlibrary{arrows.meta}');
    const asked: string[][] = [];
    const loader = Object.assign(editor, {
      addLibraries: (libraries: string[]) => Promise.resolve(void asked.push(libraries)),
    });
    await insertBlock(loader, 'dataset');
    await insertBlock(loader, 'add');
    // `add` needs only arrows.meta, which the preamble loads.
    expect(asked).toEqual([['shapes.geometric']]);
  });
});
