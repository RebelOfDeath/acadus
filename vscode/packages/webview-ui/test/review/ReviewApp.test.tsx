import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReviewApp } from '../../src/review/ReviewApp';
import type { ReviewInit } from '../../src/review/protocol';
import { fakeHost, mount as mountView, type FakeHost, type Mounted } from '../helpers';

function init(overrides: Partial<ReviewInit> = {}): ReviewInit {
  return {
    title: 'Acadus: Review Changes',
    summary: 'Two files changed.',
    applyLabel: 'Apply Selected Changes',
    discardLabel: 'Discard',
    readOnly: false,
    layout: 'side-by-side',
    selectedFile: 0,
    files: [
      {
        id: 0,
        path: 'paper/main.tex',
        kind: 'modified',
        prefix: '[~]',
        currentLineCount: 6,
        incomingLineCount: 6,
        hunkCount: 2,
        coarse: false,
        blocks: [
          {
            kind: 'change',
            hunk: 0,
            currentStart: 1,
            incomingStart: 1,
            current: [{ t: 'the quick fox' }],
            incoming: [{ t: 'the slow fox' }],
            moreCurrent: 0,
            moreIncoming: 0,
            eolOnly: false,
          },
          {
            kind: 'equal',
            currentStart: 2,
            incomingStart: 2,
            lines: [{ t: 'same' }, { t: 'same too' }],
          },
          {
            kind: 'change',
            hunk: 1,
            currentStart: 4,
            incomingStart: 4,
            current: [{ t: 'old tail' }],
            incoming: [{ t: 'new tail' }, { t: 'extra' }],
            moreCurrent: 0,
            moreIncoming: 0,
            eolOnly: false,
          },
        ],
      },
      {
        id: 1,
        path: 'notes.txt',
        kind: 'removed',
        prefix: '[-]',
        currentLineCount: 1,
        incomingLineCount: 0,
        hunkCount: 0,
        coarse: false,
        blocks: [],
        whole: { label: 'Delete this file', lines: [{ t: 'old notes' }], more: 0 },
      },
      {
        id: 2,
        path: 'fig.png',
        kind: 'binary',
        prefix: '',
        currentLineCount: 0,
        incomingLineCount: 0,
        hunkCount: 0,
        coarse: false,
        blocks: [],
      },
    ],
    state: [
      { hunks: [false, false], whole: false },
      { hunks: [], whole: false },
      { hunks: [], whole: false },
    ],
    ...overrides,
  };
}

describe('ReviewApp', () => {
  let view: Mounted | undefined;
  let host: FakeHost;

  /** The notifications the page sent, as `{ type: name, ...payload }`. */
  const posted = (): { type: string; [key: string]: unknown }[] =>
    host.sent.flatMap((m) =>
      m.type === 'notify' ? [{ type: m.name, ...((m.payload as object | undefined) ?? {}) }] : [],
    );

  const mount = async (data: ReviewInit = init()): Promise<void> => {
    view = await mountView(<ReviewApp />, host);
    await act(() => host.receive({ type: 'event', name: 'init', payload: data }));
  };

  const root = (): HTMLElement => (view as Mounted).root;

  const press = async (key: string, extra: KeyboardEventInit = {}): Promise<void> => {
    await act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...extra }));
    });
  };

  const click = async (element: Element | null | undefined): Promise<void> => {
    expect(element).toBeTruthy();
    await act(() => {
      (element as HTMLElement).click();
    });
  };

  const lastState = (): { type: string; state?: unknown } | undefined =>
    [...posted()].reverse().find((m) => m.type === 'state');

  beforeEach(() => {
    document.body.replaceChildren();
    host = fakeHost();
  });

  afterEach(() => {
    view?.unmount();
    view = undefined;
  });

  it('lists the files with the plugin prefixes in their accessible names', async () => {
    await mount();
    const items = [...root().querySelectorAll('.file-item')];
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual([
      '[~] paper/main.tex, 0 of 2 accepted',
      '[-] notes.txt, 0 of 1 accepted',
      'fig.png',
    ]);
  });

  it('shows the hunks of the selected file with accept and reject controls', async () => {
    await mount();
    expect(root().querySelectorAll('.block.change')).toHaveLength(2);
    expect(root().querySelector('.hunk-title')?.textContent).toBe('Change 1 of 2');
    expect(root().querySelectorAll('.seg-btn.accept')).toHaveLength(2);
    expect(root().querySelector('.tally')?.textContent).toBe('0 of 3 changes accepted');
  });

  it('accepts a hunk by click and reports the new state', async () => {
    await mount();
    await click(root().querySelectorAll('.seg-btn.accept')[1]);
    expect(lastState()).toEqual({
      type: 'state',
      state: [
        { hunks: [false, true], whole: false },
        { hunks: [], whole: false },
        { hunks: [], whole: false },
      ],
    });
    expect(root().querySelectorAll('.block.change.accepted')).toHaveLength(1);
    expect(root().querySelector('.tally')?.textContent).toBe('1 of 3 changes accepted');
  });

  it('moves with the keyboard, accepts and rejects the focused hunk', async () => {
    await mount();
    expect(root().querySelector('.block.change.focused')?.getAttribute('data-hunk')).toBe('0');
    await press('j');
    expect(root().querySelector('.block.change.focused')?.getAttribute('data-hunk')).toBe('1');
    await press('a');
    expect(root().querySelectorAll('.block.change.accepted')).toHaveLength(1);
    await press('k');
    await press('a');
    expect(root().querySelectorAll('.block.change.accepted')).toHaveLength(2);
    await press('r');
    expect(root().querySelectorAll('.block.change.accepted')).toHaveLength(1);
  });

  it('moves on to the next file when the hunks of the first are done, and wraps around', async () => {
    await mount();
    await press('j');
    await press('j');
    expect(root().querySelector('.file-item.selected')?.getAttribute('aria-label')).toContain(
      'notes.txt',
    );
    expect(posted()).toContainEqual({ type: 'select', file: 1 });
    await press('j');
    expect(root().querySelector('.file-item.selected')?.getAttribute('aria-label')).toContain(
      'main.tex',
    );
  });

  it('accepts everything in a file with Shift+A and rejects it again with Shift+R', async () => {
    await mount();
    await press('A', { shiftKey: true });
    expect(root().querySelectorAll('.block.change.accepted')).toHaveLength(2);
    await press('R', { shiftKey: true });
    expect(root().querySelectorAll('.block.change.accepted')).toHaveLength(0);
  });

  it('switches files with the bracket keys', async () => {
    await mount();
    await press(']');
    expect(root().querySelector('.file-item.selected')?.getAttribute('aria-label')).toContain(
      'notes.txt',
    );
    await press('[');
    expect(root().querySelector('.file-item.selected')?.getAttribute('aria-label')).toContain(
      'main.tex',
    );
    await press('[');
    expect(root().querySelector('.file-item.selected')?.getAttribute('aria-label')).toContain(
      'main.tex',
    );
  });

  it('accepts everything with Accept All and clears it with Reject All', async () => {
    await mount();
    const buttons = [...root().querySelectorAll('vscode-button')];
    await click(buttons.find((b) => b.textContent === 'Accept All'));
    expect(lastState()).toMatchObject({
      state: [{ hunks: [true, true] }, { whole: true }, { hunks: [], whole: false }],
    });
    await click(
      [...root().querySelectorAll('vscode-button')].find((b) => b.textContent === 'Reject All'),
    );
    expect(lastState()).toMatchObject({
      state: [{ hunks: [false, false] }, { whole: false }, { hunks: [], whole: false }],
    });
  });

  it('shows the checkbox of a removed file and sets it', async () => {
    await mount();
    await press(']');
    const checkbox = root().querySelector<HTMLInputElement>('.whole-check input');
    expect(root().querySelector('.whole-check')?.textContent).toBe('Delete this file');
    expect(checkbox?.checked).toBe(false);
    await act(() => {
      checkbox!.checked = true;
      checkbox!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(lastState()).toMatchObject({ state: [{}, { whole: true }, {}] });
  });

  it('shows a binary file as not reviewable', async () => {
    await mount();
    await press(']');
    await press(']');
    expect(root().querySelector('.acadus-empty__title')?.textContent).toBe('Binary file');
    expect(root().querySelector('.seg-btn.accept')).toBeNull();
  });

  it('sends the state with Apply and with Ctrl+Enter, and discard with the Discard button', async () => {
    await mount();
    await press('a');
    await click(
      [...root().querySelectorAll('vscode-button')].find(
        (b) => b.textContent === 'Apply Selected Changes',
      ),
    );
    expect(posted().at(-1)).toMatchObject({
      type: 'apply',
      state: [{ hunks: [true, false] }, {}, {}],
    });
    await press('Enter', { ctrlKey: true });
    expect(posted().at(-1)?.type).toBe('apply');
    await click(
      [...root().querySelectorAll('vscode-button')].find((b) => b.textContent === 'Discard'),
    );
    expect(posted().at(-1)).toEqual({ type: 'discard' });
  });

  it('switches between side by side and inline and remembers the choice with the host', async () => {
    await mount();
    expect(root().querySelector('.diff')?.className).toContain('side-by-side');
    await press('i');
    expect(root().querySelector('.diff')?.className).toContain('inline');
    expect(posted()).toContainEqual({ type: 'layout', layout: 'inline' });
    expect(root().querySelectorAll('.row.inline.removed')).toHaveLength(2);
    await press('i');
    expect(root().querySelector('.diff')?.className).toContain('side-by-side');
  });

  it('highlights the part of a line that changed', async () => {
    await mount();
    const marks = [...root().querySelectorAll('mark')].map(
      (m) => `${m.className}:${m.textContent}`,
    );
    expect(marks).toContain('removed:quick');
    expect(marks).toContain('added:slow');
  });

  it('hides the controls of a read-only review', async () => {
    await mount(init({ readOnly: true }));
    expect(root().querySelector('.seg-btn.accept')).toBeNull();
    expect(root().querySelector('.tally')).toBeNull();
    const labels = [...root().querySelectorAll('vscode-button')].map((b) => b.textContent);
    expect(labels).toEqual(['Close']);
    await press('a');
    expect(posted().filter((m) => m.type === 'state')).toHaveLength(0);
  });

  it('asks for hidden lines and shows them when the host answers', async () => {
    const data = init();
    data.files[0]!.blocks.unshift({ kind: 'hidden', currentStart: 1, incomingStart: 1, count: 30 });
    await mount(data);
    await click(root().querySelector('.hidden-run button'));
    const request = host.lastRequest('expand');
    expect(request?.params).toEqual({ file: 0, currentStart: 1, incomingStart: 1, count: 30 });
    await act(() =>
      host.receive({
        type: 'response',
        id: request!.id,
        ok: true,
        result: { lines: [{ t: 'revealed line' }], remaining: 29 },
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(root().textContent).toContain('revealed line');
    expect(root().querySelector('.hidden-run')?.textContent).toContain('29 unchanged lines');
  });

  it('says so when there is nothing to review', async () => {
    await mount(init({ files: [], state: [] }));
    expect(root().querySelector('.acadus-empty__title')?.textContent).toBe('Nothing to review');
  });

  it('marks a pure line ending change and a coarse diff', async () => {
    const data = init();
    data.files[0]!.coarse = true;
    data.files[0]!.endings = { current: 'CRLF', incoming: 'LF' };
    const change = data.files[0]!.blocks[0];
    if (change?.kind === 'change') change.eolOnly = true;
    await mount(data);
    expect(root().textContent).toContain('CRLF to LF');
    expect(root().textContent).toContain('Line endings only');
    expect(root().querySelector('.acadus-banner')?.textContent).toContain('too large');
  });

  it('shows line numbers of both sides and long lines without truncating them', async () => {
    const long = 'x'.repeat(5000);
    const data = init();
    const change = data.files[0]!.blocks[0];
    if (change?.kind === 'change') change.current = [{ t: long }];
    await mount(data);
    expect(root().textContent).toContain(long);
    expect([...root().querySelectorAll('.num')].map((n) => n.textContent).slice(0, 2)).toEqual([
      '1',
      '1',
    ]);
  });
});
