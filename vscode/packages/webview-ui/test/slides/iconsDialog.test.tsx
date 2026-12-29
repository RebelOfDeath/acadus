import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as commands from '../../src/slides/commands';
import { IconsDialog } from '../../src/slides/dialogs/IconsDialog';
import type { Store } from '../../src/slides/store';
import { click } from '../helpers';
import { fakeIcons, ICONS } from '../tikz/fakeIcons';

let root: HTMLElement;
const icons = fakeIcons();
const answers: Record<string, (params: never) => unknown> = {
  iconStatus: () => icons.status(),
  searchIcons: ({ query }: { query: string }) => icons.search(query),
  setOnlineIcons: ({ online }: { online: boolean }) => icons.setOnline(online),
};
const store = {
  editable: true,
  client: { request: (name: string, params: unknown) => answers[name]!(params as never) },
} as unknown as Store;
const button = (name: string) =>
  [...root.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
  )!;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  root = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
  render(null, root);
  root.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('searches through the host, closes, and replaces the picture it was opened for', async () => {
  const replaced = vi.spyOn(commands, 'replaceWithIcon').mockResolvedValue();
  const onClose = vi.fn();
  await act(() => render(<IconsDialog store={store} replace="0/1" onClose={onClose} />, root));
  await wait(0);
  await click(button('Turn on online search'));
  await wait(50);
  const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
  expect(document.activeElement).toBe(input);
  await act(() => {
    input.value = 'mail';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await wait(400);
  await click(button('Use lucide:mail'));
  expect(onClose).toHaveBeenCalled();
  expect(replaced).toHaveBeenCalledWith(store, '0/1', ICONS[1]);
});
