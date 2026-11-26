import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'preact/test-utils';
import {
  Banners,
  FindBar,
  Overlay,
  ViewerToolbar,
  zoomOptions,
  zoomValue,
  type Actions,
} from '../../src/pdf/ui/Chrome';
import { initialState, Store, type AppState } from '../../src/pdf/ui/store';
import { TEXT } from '../../src/pdf/ui/texts';
import { click, mount, type Mounted } from '../helpers';

let view: Mounted | undefined;
beforeEach(() => document.body.replaceChildren());
afterEach(() => {
  view?.unmount();
  view = undefined;
});

function actionsSpy(): Actions & Record<keyof Actions, ReturnType<typeof vi.fn>> {
  const names: (keyof Actions)[] = [
    'prevPage',
    'nextPage',
    'goToPage',
    'zoomIn',
    'zoomOut',
    'setZoom',
    'openFind',
    'closeFind',
    'find',
    'findNext',
    'forwardSync',
    'toggleFollow',
    'compile',
    'showLog',
    'openExternal',
    'dismissHint',
  ];
  return Object.fromEntries(names.map((n) => [n, vi.fn()])) as never;
}

const storeWith = (patch: Partial<AppState>): Store<AppState> =>
  new Store<AppState>({ ...initialState, ...patch });
const ui = (over: Partial<AppState['ui']> = {}): AppState['ui'] => ({
  ...initialState.ui,
  ...over,
});
const byLabel = (label: string): HTMLElement | null =>
  document.querySelector(`[aria-label="${label}"]`);
const text = (): string => document.body.textContent ?? '';

describe('toolbar', () => {
  it('names every control and disables page controls until a document is open', async () => {
    const actions = actionsSpy();
    view = await mount(<ViewerToolbar store={storeWith({})} actions={actions} />);
    expect(document.querySelector('[role="toolbar"]')?.getAttribute('aria-label')).toBe(
      'PDF viewer',
    );
    for (const label of ['Previous page', 'Next page', 'Zoom out', 'Zoom in', 'Find in PDF'])
      expect(byLabel(label), label).not.toBeNull();
    expect((byLabel('Previous page') as HTMLButtonElement).disabled).toBe(true);
    expect((byLabel('Next page') as HTMLButtonElement).disabled).toBe(true);
  });

  it('runs the zoom and page actions on click', async () => {
    const actions = actionsSpy();
    view = await mount(
      <ViewerToolbar store={storeWith({ ui: ui({ pages: 3, page: 2 }) })} actions={actions} />,
    );
    await click(byLabel('Previous page') as HTMLElement);
    await click(byLabel('Next page') as HTMLElement);
    await click(byLabel('Zoom in') as HTMLElement);
    await click(byLabel('Zoom out') as HTMLElement);
    expect(actions.prevPage).toHaveBeenCalledOnce();
    expect(actions.nextPage).toHaveBeenCalledOnce();
    expect(actions.zoomIn).toHaveBeenCalledOnce();
    expect(actions.zoomOut).toHaveBeenCalledOnce();
  });

  it('shows the page count and hides the sync and compile buttons when they do not apply', async () => {
    view = await mount(
      <ViewerToolbar
        store={storeWith({ ui: ui({ pages: 12, page: 5 }) })}
        actions={actionsSpy()}
      />,
    );
    expect(text()).toContain('of 12');
    expect(byLabel('Scroll to the caret in the source')).toBeNull();
    expect(byLabel('Follow the caret')).toBeNull();
    expect(byLabel('Compile the manuscript')).toBeNull();
  });

  it('shows sync buttons for a PDF with SyncTeX data, the follow toggle state, and compile for a manuscript PDF', async () => {
    const actions = actionsSpy();
    view = await mount(
      <ViewerToolbar
        store={storeWith({ canSync: true, canCompile: true, followCaret: true })}
        actions={actions}
      />,
    );
    expect(byLabel('Follow the caret')?.getAttribute('aria-pressed')).toBe('true');
    await click(byLabel('Scroll to the caret in the source') as HTMLElement);
    await click(byLabel('Follow the caret') as HTMLElement);
    await click(byLabel('Compile the manuscript') as HTMLElement);
    expect(actions.forwardSync).toHaveBeenCalledOnce();
    expect(actions.toggleFollow).toHaveBeenCalledOnce();
    expect(actions.compile).toHaveBeenCalledOnce();
  });

  it('disables compile while a compile runs and shows follow as off', async () => {
    view = await mount(
      <ViewerToolbar
        store={storeWith({ canSync: true, canCompile: true, compiling: true, followCaret: false })}
        actions={actionsSpy()}
      />,
    );
    expect((byLabel('Compile the manuscript') as HTMLButtonElement).disabled).toBe(true);
    expect(byLabel('Follow the caret')?.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('zoom choices', () => {
  it('offers the fit modes and the presets, and a custom percent after wheel zoom', () => {
    expect(zoomOptions('width', 1).map((o) => o.label)).toEqual([
      'Fit width',
      'Fit page',
      '25%',
      '50%',
      '75%',
      '100%',
      '125%',
      '150%',
      '200%',
      '300%',
      '400%',
    ]);
    expect(zoomOptions(1.47, 1.47).at(-1)).toEqual({ value: '147', label: '147%' });
    expect(zoomOptions(1.5, 1.5)).toHaveLength(11);
  });

  it('selects the mode, or the rounded percent of a number', () => {
    expect(zoomValue('page', 1.2)).toBe('page');
    expect(zoomValue(1.2, 1.2)).toBe('120');
  });
});

describe('out-of-date banner (MAN-55)', () => {
  it('shows the plugin text with a Compile button for a manuscript PDF that is out of date', async () => {
    const actions = actionsSpy();
    view = await mount(
      <Banners store={storeWith({ canCompile: true, stale: true })} actions={actions} />,
    );
    expect(text()).toContain('PDF is out of date with propagated values');
    const button = [...document.querySelectorAll('vscode-button')].find(
      (b) => b.textContent === 'Compile',
    ) as HTMLElement;
    await click(button);
    expect(actions.compile).toHaveBeenCalledOnce();
    expect(document.querySelector('.acadus-banner')?.getAttribute('role')).toBe('alert');
  });

  it('is not shown while the last compile failed: the error card is the only thing about it', async () => {
    view = await mount(
      <Banners
        store={storeWith({
          canCompile: true,
          stale: true,
          compileError: { summary: 's', log: 'l' },
        })}
        actions={actionsSpy()}
      />,
    );
    expect(text()).not.toContain('out of date');
  });

  it('is not shown for a current PDF or for a PDF that is not a manuscript PDF', async () => {
    view = await mount(
      <Banners store={storeWith({ canCompile: true, stale: false })} actions={actionsSpy()} />,
    );
    expect(text()).not.toContain('out of date');
    await view.rerender(
      <Banners store={storeWith({ canCompile: false, stale: true })} actions={actionsSpy()} />,
    );
    expect(text()).not.toContain('out of date');
  });

  it('says Compiling while a compile runs and disables the button', async () => {
    view = await mount(
      <Banners
        store={storeWith({ canCompile: true, stale: true, compiling: true })}
        actions={actionsSpy()}
      />,
    );
    const button = document.querySelector('vscode-button');
    expect(button?.textContent).toBe(TEXT.compiling);
    expect(button?.hasAttribute('disabled')).toBe(true);
  });

  it('shows the first-use hint with a dismiss button (MAN-61)', async () => {
    const actions = actionsSpy();
    view = await mount(<Banners store={storeWith({ hint: TEXT.hint })} actions={actions} />);
    expect(text()).toContain('jump to the source line');
    await click(byLabel('Dismiss') as HTMLElement);
    expect(actions.dismissHint).toHaveBeenCalledOnce();
  });

  it('says plainly when the document needs fonts or character maps that are not bundled, with an external open', async () => {
    const actions = actionsSpy();
    view = await mount(
      <Banners
        store={storeWith({
          status: undefined,
          needsData: 'This PDF uses fonts that are not embedded.',
        })}
        actions={actions}
      />,
    );
    expect(text()).toContain('not embedded');
    const button = [...document.querySelectorAll('vscode-button')].find(
      (b) => b.textContent === 'Open externally',
    ) as HTMLElement;
    await click(button);
    expect(actions.openExternal).toHaveBeenCalledOnce();
  });
});

describe('cards in place of the pages (MAN-54, MAN-58)', () => {
  it('shows nothing when there is nothing to say', async () => {
    view = await mount(<Overlay store={storeWith({ status: undefined })} actions={actionsSpy()} />);
    expect(document.querySelector('.pdf-card')).toBeNull();
  });

  it('says Resolving PDF until the host answers (MAN-54)', async () => {
    view = await mount(
      <Overlay store={new Store<AppState>(initialState)} actions={actionsSpy()} />,
    );
    expect(text()).toContain('Resolving PDF…');
  });

  it('says there is no PDF yet and offers Compile for a manuscript', async () => {
    const actions = actionsSpy();
    view = await mount(
      <Overlay
        store={storeWith({ canCompile: true, status: { kind: 'info', text: TEXT.noPdf } })}
        actions={actions}
      />,
    );
    expect(text()).toContain('No PDF yet. Compile to preview.');
    await click(
      [...document.querySelectorAll('vscode-button')].find(
        (b) => b.textContent === 'Compile',
      ) as HTMLElement,
    );
    expect(actions.compile).toHaveBeenCalledOnce();
  });

  it('shows a load failure with the message', async () => {
    view = await mount(
      <Overlay
        store={storeWith({
          status: { kind: 'error', text: TEXT.loadFailed('Invalid PDF structure.') },
        })}
        actions={actionsSpy()}
      />,
    );
    expect(text()).toContain('Failed to load PDF: Invalid PDF structure.');
    expect(document.querySelector('.pdf-card [role="alert"], .pdf-card')).not.toBeNull();
  });

  it('shows the compile error card: the header, the summary, the scrollable log, and the two actions', async () => {
    const actions = actionsSpy();
    view = await mount(
      <Overlay
        store={storeWith({
          compileError: {
            summary: 'Line 7: Undefined control sequence.',
            log: 'Errors:\nLine 7: Undefined control sequence.\n',
          },
        })}
        actions={actions}
      />,
    );
    expect(text()).toContain('LaTeX compilation failed');
    expect(text()).toContain('Line 7: Undefined control sequence.');
    expect(document.querySelector('pre')?.textContent).toContain('Errors:');
    expect(document.querySelector('pre')?.getAttribute('tabindex')).toBe('0');
    const buttons = [...document.querySelectorAll('vscode-button')] as HTMLElement[];
    await click(buttons.find((b) => b.textContent === 'Compile again') as HTMLElement);
    await click(buttons.find((b) => b.textContent === 'Show log') as HTMLElement);
    expect(actions.compile).toHaveBeenCalledOnce();
    expect(actions.showLog).toHaveBeenCalledOnce();
  });

  it('prefers the compile error card over a status text', async () => {
    view = await mount(
      <Overlay
        store={storeWith({
          status: { kind: 'info', text: TEXT.noPdf },
          compileError: { summary: 's', log: 'l' },
        })}
        actions={actionsSpy()}
      />,
    );
    expect(text()).toContain('LaTeX compilation failed');
    expect(text()).not.toContain('No PDF yet');
  });
});

describe('find bar', () => {
  const find = (over: Partial<AppState['ui']['find']>): Partial<AppState> => ({
    findOpen: true,
    ui: ui({ find: { ...initialState.ui.find, ...over } }),
  });

  it('is not shown until it is opened', async () => {
    view = await mount(<FindBar store={storeWith({})} actions={actionsSpy()} />);
    expect(document.querySelector('[role="search"]')).toBeNull();
  });

  it('shows the match position, and a plus while the scan runs', async () => {
    view = await mount(
      <FindBar
        store={storeWith(find({ query: 'acc', count: 5, current: 1, searching: true }))}
        actions={actionsSpy()}
      />,
    );
    expect(text()).toContain('2 of 5+');
  });

  it('says no results, and searching while the scan has found nothing yet', async () => {
    view = await mount(
      <FindBar store={storeWith(find({ query: 'zzz', count: 0 }))} actions={actionsSpy()} />,
    );
    expect(text()).toContain('No results');
    await view.rerender(
      <FindBar
        store={storeWith(find({ query: 'zzz', count: 0, searching: true }))}
        actions={actionsSpy()}
      />,
    );
    expect(text()).toContain('Searching…');
  });

  it('steps with the buttons, toggles match case, and closes', async () => {
    const actions = actionsSpy();
    view = await mount(
      <FindBar store={storeWith(find({ query: 'acc', count: 3, current: 0 }))} actions={actions} />,
    );
    await click(byLabel('Next match') as HTMLElement);
    await click(byLabel('Previous match') as HTMLElement);
    await click(byLabel('Match case') as HTMLElement);
    await click(byLabel('Close find') as HTMLElement);
    expect(actions.findNext.mock.calls).toEqual([[1], [-1]]);
    expect(actions.find).toHaveBeenCalledWith('acc', true);
    expect(actions.closeFind).toHaveBeenCalledOnce();
  });

  it('Shift+Enter in the field goes to the previous match, Enter to the next, Escape closes', async () => {
    const actions = actionsSpy();
    view = await mount(
      <FindBar store={storeWith(find({ query: 'acc', count: 3, current: 0 }))} actions={actions} />,
    );
    const field = document.querySelector('vscode-textfield') as HTMLElement;
    const key = async (init: KeyboardEventInit): Promise<void> => {
      await act(() => {
        field.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            composed: true,
            ...init,
          }),
        );
      });
    };
    await key({ key: 'Enter', shiftKey: true });
    expect(actions.findNext.mock.calls).toEqual([[-1]]);
    await key({ key: 'Enter' });
    expect(actions.findNext.mock.calls).toEqual([[-1], [1]]);
    await key({ key: 'Escape' });
    expect(actions.closeFind).toHaveBeenCalledOnce();
  });
});

describe('toast', () => {
  it('shows a local message as a status', async () => {
    view = await mount(
      <Overlay
        store={storeWith({ toast: 'Could not reload the PDF: x' })}
        actions={actionsSpy()}
      />,
    );
    expect(document.querySelector('.acadus-toast')?.getAttribute('role')).toBe('status');
    expect(text()).toContain('Could not reload the PDF: x');
  });
});
