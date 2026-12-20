import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KbTabApp } from '../../src/kbtab/KbTabApp';
import type { KbTabState } from '../../src/kbtab/protocol';
import { fakeHost, mount, type FakeHost, type Mounted } from '../helpers';

const ready: KbTabState = {
  phase: 'ready',
  src: 'http://127.0.0.1:5000/tok/?acadus-theme=dark#/',
  origin: 'http://127.0.0.1:5000',
  generation: 1,
  name: 'iris',
  hosted: false,
};

describe('KbTabApp (KB-34, KB-35, KB-36)', () => {
  let view: Mounted | undefined;
  let host: FakeHost;

  const event = (name: string, payload: unknown) =>
    act(() => host.receive({ type: 'event', name, payload }));
  const start = async (state?: KbTabState): Promise<void> => {
    view = await mount(<KbTabApp />, host);
    if (state) await event('state', state);
  };
  const button = (label: string): HTMLButtonElement | undefined =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes(label),
    );
  const frame = () => document.querySelector<HTMLIFrameElement>('iframe');
  const notified = (name: string) =>
    host.sent
      .filter((m) => m.type === 'notify' && m.name === name)
      .map((m) => (m as { payload?: unknown }).payload);

  beforeEach(() => {
    document.body.replaceChildren();
    host = fakeHost();
  });
  afterEach(() => {
    view?.unmount();
    view = undefined;
  });

  it('asks for the state again once it listens, since the first answer may come before that', async () => {
    await start();
    expect(notified('ready')).toHaveLength(1);
  });

  it('shows Starting the knowledge base before the host says anything, with no frame', async () => {
    await start();
    expect(document.body.textContent).toContain('Starting the knowledge base…');
    expect(frame()).toBeNull();
  });

  it('shows the message of the host while it starts', async () => {
    await start({ phase: 'starting', message: 'Opening the hosted knowledge base…' });
    expect(document.body.textContent).toContain('Opening the hosted knowledge base…');
  });

  it('loads the page in a frame that may run scripts and nothing else risky', async () => {
    await start(ready);
    const element = frame();
    expect(element?.getAttribute('src')).toBe(ready.src);
    const sandbox = element?.getAttribute('sandbox')?.split(' ');
    expect(sandbox).toEqual([
      'allow-scripts',
      'allow-same-origin',
      'allow-forms',
      'allow-downloads',
    ]);
    expect(element?.getAttribute('title')).toBe('iris');
  });

  it('labels the toolbar buttons and shows Sync only for a local knowledge base', async () => {
    await start(ready);
    expect(
      [...document.querySelectorAll('.acadus-toolbar button')].map((b) => b.textContent?.trim()),
    ).toEqual(['Sync', 'Plan from idea', 'Trajectory', 'Reload', 'Open in Browser', 'Help']);
    await event('state', { ...ready, hosted: true, name: 'hall' });
    expect(button('Sync')).toBeUndefined();
    expect(document.body.textContent).toContain('hall');
  });

  it('runs the commands of the buttons through the host', async () => {
    await start(ready);
    await act(() => button('Sync')?.click());
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.knowledgeBase.sync',
      args: [],
    });
    await act(() => button('Help')?.click());
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.openDocs',
      args: ['knowledge-base'],
    });
    await act(() => button('Reload')?.click());
    await act(() => button('Open in Browser')?.click());
    expect(notified('toolbar')).toEqual([{ id: 'reload' }, { id: 'openInBrowser' }]);
  });

  /** Gives the frame a window the test controls, since the test DOM loads no page into it. */
  const withFrameWindow = (): { postMessage: ReturnType<typeof vi.fn> } => {
    const win = { postMessage: vi.fn() };
    Object.defineProperty(frame(), 'contentWindow', { value: win, configurable: true });
    return win;
  };
  const fromFrame = (win: object, data: unknown, origin = ready.origin) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data, origin, source: win as MessageEventSource }),
      );
    });

  it('passes the idea the page shows to Plan from idea and Trajectory, and none before that', async () => {
    await start(ready);
    await act(() => button('Plan from idea')?.click());
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.implementation.planFromIdea',
      args: [undefined],
    });
    const win = withFrameWindow();
    await fromFrame(win, {
      type: 'acadus-location',
      hash: '#/x/ideation/idea/idea-trust-probe-l5hip2',
    });
    expect(notified('location')).toEqual([{ hash: '#/x/ideation/idea/idea-trust-probe-l5hip2' }]);
    await act(() => button('Plan from idea')?.click());
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.implementation.planFromIdea',
      args: ['idea-trust-probe-l5hip2'],
    });
    await act(() => button('Trajectory')?.click());
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.trajectory.show',
      args: ['idea-trust-probe-l5hip2'],
    });
    await fromFrame(win, { type: 'acadus-location', hash: '#/paper/lovelace2024' });
    await act(() => button('Trajectory')?.click());
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.trajectory.show',
      args: [undefined],
    });
  });

  it('hands a link that leaves the knowledge base to the host, from the frame only', async () => {
    await start(ready);
    const win = withFrameWindow();
    await fromFrame(win, { type: 'acadus-open-external', url: 'https://example.org/paper.pdf' });
    await fromFrame({}, { type: 'acadus-open-external', url: 'https://evil.example/' });
    await fromFrame(
      win,
      { type: 'acadus-open-external', url: 'https://other.example/' },
      'https://evil.example',
    );
    await fromFrame(win, { type: 'acadus-open-external', url: 'javascript:alert(1)' });
    expect(notified('openExternal')).toEqual([{ url: 'https://example.org/paper.pdf' }]);
  });

  it('passes a route and a theme change to the frame, for its origin only, without loading it again', async () => {
    await start(ready);
    const win = withFrameWindow();
    await event('route', { route: 'paper/lovelace2024' });
    await event('theme', { theme: 'light' });
    expect(win.postMessage.mock.calls).toEqual([
      [{ type: 'acadus-route', route: 'paper/lovelace2024' }, ready.origin],
      [{ type: 'acadus-theme', theme: 'light' }, ready.origin],
    ]);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('shows the failure with its actions, the first one as the main button, and reports a click', async () => {
    await start({
      phase: 'failed',
      title: 'The server rejected the access token',
      message: 'https://kb.example.org rejected the access token.',
      actions: [
        { id: 'signIn', label: 'Sign In…' },
        { id: 'retry', label: 'Retry' },
      ],
    });
    expect(document.body.textContent).toContain('The server rejected the access token');
    expect(document.body.textContent).toContain(
      'https://kb.example.org rejected the access token.',
    );
    expect(frame()).toBeNull();
    const buttons = [...document.querySelectorAll('vscode-button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Sign In…', 'Retry']);
    expect(buttons[0]?.hasAttribute('secondary')).toBe(false);
    expect(buttons[1]?.hasAttribute('secondary')).toBe(true);
    await act(() => (buttons[1] as HTMLElement).click());
    expect(notified('action')).toEqual([{ id: 'retry' }]);
  });

  it('tells a frame the route it was asked for while it was still loading, once it has loaded', async () => {
    await start(ready);
    const win = withFrameWindow();
    await event('route', { route: 'x/ideation/idea/idea-a-abcdef' });
    win.postMessage.mockClear();
    await act(() => void frame()?.dispatchEvent(new Event('load')));
    expect(win.postMessage).toHaveBeenCalledWith(
      { type: 'acadus-route', route: 'x/ideation/idea/idea-a-abcdef' },
      ready.origin,
    );
  });

  it('loads the page again when the generation changes, and keeps one frame', async () => {
    await start(ready);
    const first = frame();
    await event('state', { ...ready, generation: 2 });
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(frame()).not.toBe(first);
  });
});
