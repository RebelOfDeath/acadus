import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TrajectoryApp } from '../../src/trajectory/TrajectoryApp';
import type { TrajectoryRowData, TrajectoryState } from '../../src/trajectory/protocol';
import { click, fakeHost, fakeLayout, mount, press, type FakeHost, type Mounted } from '../helpers';

const row = (index: number, patch: Partial<TrajectoryRowData>): TrajectoryRowData => ({
  index,
  at: Date.UTC(2026, 9, 1, 10, index),
  atText: '',
  kind: 'version',
  title: `Event ${index}`,
  detail: '',
  version: 1,
  sides: ['kb'],
  targets: [],
  ...patch,
});

function state(overrides: Partial<TrajectoryState> = {}): TrajectoryState {
  return {
    workspace: '/project',
    ideaId: 'idea-depth-helps-j2mxzq',
    title: 'Depth helps',
    status: 'tested',
    currentVersion: 2,
    notes: ['The project holds no experiment for this idea.'],
    events: [
      row(0, { kind: 'version', title: 'Version 1', version: 1 }),
      row(1, {
        kind: 'grounding',
        title: 'Paper',
        detail: 'lovelace2024',
        targets: ['Paper page'],
      }),
      row(2, {
        kind: 'plan',
        title: 'Plan',
        detail: 'Depth probe',
        sides: ['kb', 'project'],
        targets: ['Plan file', 'Idea page'],
        version: 2,
      }),
      row(3, {
        kind: 'result',
        title: 'Result',
        version: 2,
        sides: ['project'],
        targets: ['Result page'],
      }),
    ],
    ...overrides,
  };
}

describe('TrajectoryApp (IDX-30, ACT-76, ACT-77, ACT-78)', () => {
  let view: Mounted | undefined;
  let host: FakeHost;
  let restoreLayout: (() => void) | undefined;

  const show = async (data: TrajectoryState = state()): Promise<void> => {
    view = await mount(<TrajectoryApp />, host);
    await act(() => host.receive({ type: 'event', name: 'state', payload: data }));
  };
  const text = (): string => document.body.textContent ?? '';
  const rows = () => [...document.querySelectorAll<HTMLElement>('.acadus-grid__row')];
  const checkboxes = () => [
    ...document.querySelectorAll<HTMLElement & { checked: boolean }>('vscode-checkbox'),
  ];

  beforeEach(() => {
    document.body.replaceChildren();
    host = fakeHost();
    restoreLayout = fakeLayout(22 + 24 * 10);
  });
  afterEach(() => {
    view?.unmount();
    view = undefined;
    restoreLayout?.();
  });

  it('asks for the state again once it listens, since the first answer may come before that', async () => {
    await show();
    expect(host.sent.filter((m) => m.type === 'notify' && m.name === 'ready')).toHaveLength(1);
  });

  it('shows the heading, the notes and a row per event with kind, version and seen-in columns', async () => {
    await show();
    expect(text()).toContain('Depth helps (idea-depth-helps-j2mxzq), tested, version 2');
    expect(text()).toContain('The project holds no experiment for this idea.');
    expect(rows()).toHaveLength(4);
    const headers = [...document.querySelectorAll('[role="columnheader"]')].map(
      (e) => e.textContent,
    );
    expect(headers).toEqual(['When', 'Kind', 'Version', 'Seen in', 'What']);
    expect(rows()[2]?.textContent).toContain('Plan');
    expect(rows()[2]?.textContent).toContain('Both');
    expect(rows()[2]?.textContent).toContain('v2');
    expect(rows()[2]?.textContent).toContain('Depth probe');
  });

  it('has a checkbox for each kind that occurs, with its count, all on', async () => {
    await show();
    expect(checkboxes().map((c) => (c as unknown as { label: string }).label)).toEqual([
      'Version (1)',
      'Literature (1)',
      'Plan (1)',
      'Result (1)',
    ]);
    expect(checkboxes().every((c) => c.checked)).toBe(true);
  });

  it('switching a kind off removes its rows, and back on restores them', async () => {
    await show();
    const [version] = checkboxes();
    await act(() => {
      version?.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      );
    });
    expect(rows().map((r) => r.textContent?.includes('Version 1'))).not.toContain(true);
    expect(rows()).toHaveLength(3);
    await act(() => {
      version?.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      );
    });
    expect(rows()).toHaveLength(4);
  });

  it('shows the version choice only with more than one version', async () => {
    await show();
    expect(document.querySelector('vscode-single-select')).not.toBeNull();
    expect([...document.querySelectorAll('vscode-option')].map((o) => o.textContent)).toEqual([
      'All versions',
      'v1',
      'v2',
    ]);
  });

  it('has no version choice when the events name one version', async () => {
    await show(state({ events: [row(0, { version: 1 }), row(1, { version: null })] }));
    expect(document.querySelector('vscode-single-select')).toBeNull();
  });

  it('says no events match when everything is filtered out', async () => {
    await show(state({ events: [row(0, { kind: 'version' })] }));
    const [only] = checkboxes();
    await act(() => {
      only?.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      );
    });
    expect(text()).toContain('No events match the filters');
  });

  it('asks the host to open the first target when a row is activated with Enter', async () => {
    await show();
    const grid = document.querySelector<HTMLElement>('[role="grid"]') as HTMLElement;
    await click(rows()[2] as HTMLElement);
    await press(grid, 'Enter');
    expect(host.lastRequest('openTarget')?.params).toEqual({ event: 2 });
  });

  it('opens nothing for a row with no target', async () => {
    await show();
    const grid = document.querySelector<HTMLElement>('[role="grid"]') as HTMLElement;
    await click(rows()[0] as HTMLElement);
    await press(grid, 'Enter');
    expect(host.lastRequest('openTarget')).toBeUndefined();
  });

  it('gives a row with targets a context for the menu, and a row without none', async () => {
    await show();
    const context = (index: number) => rows()[index]?.getAttribute('data-vscode-context');
    expect(JSON.parse(context(2) ?? '{}')).toMatchObject({
      webviewSection: 'trajectoryEvent',
      ideaId: 'idea-depth-helps-j2mxzq',
      eventIndex: 2,
      targetCount: 2,
    });
    expect(context(0)).toBeNull();
  });

  it('shows how many targets a row has when there are several', async () => {
    await show();
    expect(rows()[2]?.querySelector('.acadus-count')?.textContent).toBe('2');
    expect(rows()[1]?.querySelector('.acadus-count')).toBeNull();
  });

  it('asks the host to read the trajectory again on Reload', async () => {
    await show();
    const reload = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Reload'),
    );
    await act(() => reload?.click());
    expect(host.lastRequest('reload')).toBeDefined();
  });

  it('has a Help button that opens the page on ideation', async () => {
    await show();
    const help = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Help'),
    );
    await act(() => help?.click());
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.openDocs',
      args: ['ideation'],
    });
  });

  it('shows a new state of the same idea, as after Reload', async () => {
    await show();
    await act(() =>
      host.receive({
        type: 'event',
        name: 'state',
        payload: state({ events: [row(0, { title: 'Only' })] }),
      }),
    );
    expect(rows()).toHaveLength(1);
  });
});
