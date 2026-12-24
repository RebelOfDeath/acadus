import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Icons } from '../../src/tikz/panels';
import { click } from '../helpers';
import { FakeEditor } from './fakeEditor';

const FIGURE = '\\begin{tikzpicture}\n  \\node (a) at (0,0) {A};\n\\end{tikzpicture}\n';
let root: HTMLElement;
let editor: FakeEditor;

const button = (name: string) =>
  [...root.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
  )!;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

async function search(text: string): Promise<void> {
  const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(() => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  editor = await FakeEditor.open(FIGURE);
  vi.useFakeTimers();
  root = document.body.appendChild(document.createElement('div'));
  await act(() => render(<Icons editor={editor} />, root));
  await wait(0);
});

afterEach(() => {
  render(null, root);
  root.remove();
  vi.useRealTimers();
});

describe('Icons', () => {
  it('searches nothing before online search is on or a pack is there', async () => {
    expect(root.querySelector<HTMLInputElement>('input')!.disabled).toBe(true);
    expect(root.textContent).toContain('sent to api.iconify.design');
    await click(button('Download Essentials'));
    await wait(0);
    expect(root.querySelector<HTMLInputElement>('input')!.disabled).toBe(false);
    expect(button('Delete Essentials')).toBeTruthy();
  });

  it('searches once for a word typed in steps, and shows what TikZ can draw', async () => {
    await click(button('Turn on online search'));
    await wait(0);
    await search('ser');
    await wait(100);
    await search('server');
    await wait(400);
    expect(editor.icons.searches).toEqual(['server']);
    const names = [...root.querySelectorAll('.tikz-icons__icon')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(names).toEqual(['Insert lucide:server', 'Insert lucide:mail']);
  });

  it('inserts an icon as TikZ with its source and license', async () => {
    await click(button('Turn on online search'));
    await wait(0);
    await search('mail');
    await wait(400);
    await click(button('Insert lucide:mail'));
    await wait(0);
    expect(editor.inserted).toHaveLength(1);
    expect(editor.inserted[0]!.label).toBe('Insert mail icon');
    expect(editor.inserted[0]!.statements).toContain('% Icon lucide:mail (Lucide, ISC license)');
    expect(editor.inserted[0]!.statements).toContain('(mail) at (0,0) {};');
  });

  it('says when nothing matches and when a download fails', async () => {
    await click(button('Turn on online search'));
    await wait(0);
    await search('nothing');
    await wait(400);
    expect(root.textContent).toContain('No icon matches.');
    await click(button('Download Medicine and health'));
    await wait(0);
    expect(root.querySelector('[role=alert]')!.textContent).toBe('There is no connection.');
  });
});
