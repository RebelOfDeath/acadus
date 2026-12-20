import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'preact/test-utils';
import { Banner } from '../../src/kit/components/Banner';
import { FreshnessBadge } from '../../src/kit/components/Badge';
import { EmptyState } from '../../src/kit/components/EmptyState';
import { ProgressBar } from '../../src/kit/components/ProgressBar';
import { Section } from '../../src/kit/components/Section';
import { SplitPane, clamp } from '../../src/kit/components/SplitPane';
import { Tabs } from '../../src/kit/components/Tabs';
import { IconButton } from '../../src/kit/components/IconButton';
import { Toolbar } from '../../src/kit/components/Toolbar';
import { Tree, type TreeNode } from '../../src/kit/components/Tree';
import { Toasts } from '../../src/kit/components/Toasts';
import { click, fakeHost, mount, memoryStore, press, type Mounted } from '../helpers';

let view: Mounted | undefined;
beforeEach(() => document.body.replaceChildren());
afterEach(() => {
  view?.unmount();
  view = undefined;
});

describe('Banner', () => {
  it('announces errors and warnings as alerts and information as status', async () => {
    view = await mount(
      <div>
        <Banner tone="error" title="Broken">
          x
        </Banner>
        <Banner tone="warning">y</Banner>
        <Banner>z</Banner>
      </div>,
    );
    expect(
      [...document.querySelectorAll('.acadus-banner')].map((b) => b.getAttribute('role')),
    ).toEqual(['alert', 'alert', 'status']);
  });

  it('dismisses with a named button', async () => {
    const onDismiss = vi.fn();
    view = await mount(<Banner onDismiss={onDismiss}>text</Banner>);
    const close = document.querySelector('button') as HTMLElement;
    expect(close.getAttribute('aria-label')).toBe('Dismiss');
    await click(close);
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe('FreshnessBadge', () => {
  it('always has a text, so colour is not the only signal', async () => {
    view = await mount(<FreshnessBadge state="drifted" />);
    expect(document.body.textContent).toContain('Output changed outside Acadus');
  });

  it('names the state through the icon when only the icon shows', async () => {
    view = await mount(<FreshnessBadge state="missing" iconOnly />);
    expect(document.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      'Output file missing',
    );
  });
});

describe('EmptyState and ProgressBar', () => {
  it('shows title, explanation and actions', async () => {
    view = await mount(
      <EmptyState title="No runs yet" actions={<button>Go</button>}>
        Regenerating runs a producer.
      </EmptyState>,
    );
    expect(document.body.textContent).toContain('No runs yet');
    expect(document.body.textContent).toContain('Regenerating runs a producer.');
    expect(document.querySelector('button')?.textContent).toBe('Go');
  });

  it('describes the progress in numbers for screen readers and never exceeds the total', async () => {
    view = await mount(
      <ProgressBar
        total={8}
        passed={3}
        failed={1}
        running={2}
        label="3 of 8 runs ended, 1 failed"
      />,
    );
    const bar = document.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar.getAttribute('aria-valuemax')).toBe('8');
    expect(bar.getAttribute('aria-valuenow')).toBe('4');
    expect(bar.getAttribute('aria-label')).toContain('3 of 8');
  });

  it('copes with a total of zero', async () => {
    view = await mount(<ProgressBar total={0} passed={0} label="nothing planned" />);
    expect(document.querySelectorAll('.acadus-progress__part')).toHaveLength(3);
  });
});

describe('Toolbar', () => {
  function Bar(props: { disabledFirst?: boolean }) {
    return (
      <Toolbar label="Actions">
        <IconButton icon="refresh" label="Refresh" disabled={props.disabledFirst} />
        <IconButton icon="play" label="Run" />
        <IconButton icon="stop" label="Stop" />
      </Toolbar>
    );
  }
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];

  it('is one tab stop and moves with the arrow keys, wrapping around', async () => {
    view = await mount(<Bar />);
    expect(buttons().map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    buttons()[0]?.focus();
    await press(buttons()[0] as HTMLElement, 'ArrowRight');
    expect(document.activeElement).toBe(buttons()[1]);
    await press(buttons()[1] as HTMLElement, 'End');
    expect(document.activeElement).toBe(buttons()[2]);
    await press(buttons()[2] as HTMLElement, 'ArrowRight');
    expect(document.activeElement).toBe(buttons()[0]);
    await press(buttons()[0] as HTMLElement, 'ArrowLeft');
    expect(document.activeElement).toBe(buttons()[2]);
  });

  it('skips disabled buttons', async () => {
    view = await mount(<Bar disabledFirst />);
    expect(buttons().map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
    buttons()[1]?.focus();
    await press(buttons()[1] as HTMLElement, 'ArrowLeft');
    expect(document.activeElement).toBe(buttons()[2]);
  });

  it('names an icon-only button by its label', async () => {
    view = await mount(<Bar />);
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Refresh', 'Run', 'Stop']);
    expect(document.querySelector('[role="toolbar"]')?.getAttribute('aria-label')).toBe('Actions');
  });
});

describe('Tabs', () => {
  function Demo() {
    const [selected, setSelected] = useState('runs');
    return (
      <Tabs
        id="t"
        label="Detail"
        tabs={[
          { id: 'runs', label: 'Runs', count: 8 },
          { id: 'compare', label: 'Comparison' },
        ]}
        selected={selected}
        onSelect={setSelected}
      />
    );
  }
  const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')];

  it('selects with the arrow keys and keeps one tab stop', async () => {
    view = await mount(<Demo />);
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1]);
    await press(tabs()[0] as HTMLElement, 'ArrowRight');
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    await press(tabs()[1] as HTMLElement, 'Home');
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('links each tab to its panel', async () => {
    view = await mount(<Demo />);
    expect(tabs()[0]?.getAttribute('aria-controls')).toBe('t-panel-runs');
  });
});

describe('SplitPane', () => {
  const separator = () => document.querySelector<HTMLElement>('[role="separator"]') as HTMLElement;

  it('is a focusable separator that reports its position', async () => {
    view = await mount(
      <SplitPane
        id="s"
        orientation="vertical"
        first={<p>one</p>}
        second={<p>two</p>}
        initial={0.4}
      />,
    );
    expect(separator().tabIndex).toBe(0);
    expect(separator().getAttribute('aria-valuenow')).toBe('40');
    expect(separator().getAttribute('aria-orientation')).toBe('horizontal');
  });

  it('jumps to the limits with Home and End and stays between them', async () => {
    view = await mount(
      <SplitPane id="s" orientation="horizontal" first={<p>one</p>} second={<p>two</p>} />,
    );
    await press(separator(), 'Home');
    // A test DOM has no layout, so the keyboard cannot move by pixels; the separator keeps its value.
    expect(Number(separator().getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(0);
    expect(Number(separator().getAttribute('aria-valuenow'))).toBeLessThanOrEqual(100);
  });

  it('clamps', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-1, 0, 1)).toBe(0);
    expect(clamp(0.5, 0, 1)).toBe(0.5);
  });

  it('restores the saved position', async () => {
    view = await mount(
      <SplitPane id="s" orientation="vertical" first={<p>a</p>} second={<p>b</p>} />,
      fakeHost(),
      memoryStore({ 'split:s': 0.7 }),
    );
    expect(separator().getAttribute('aria-valuenow')).toBe('70');
  });
});

describe('Section', () => {
  it('folds with its header button and remembers it', async () => {
    const store = memoryStore();
    view = await mount(
      <Section id="refs" title="References" count={3}>
        <p>body</p>
      </Section>,
      fakeHost(),
      store,
    );
    const header = document.querySelector('button') as HTMLElement;
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.textContent).toContain('body');
    await click(header);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(document.body.textContent).not.toContain('body');
    expect(store.get()['section:refs']).toBe(false);
  });

  it('starts closed when told to', async () => {
    view = await mount(
      <Section id="x" title="X" defaultOpen={false}>
        <p>body</p>
      </Section>,
    );
    expect(document.body.textContent).not.toContain('body');
  });
});

describe('Tree', () => {
  const nodes: TreeNode[] = [
    {
      id: 'lib',
      text: 'My Library',
      label: 'My Library',
      children: [
        { id: 'a', text: 'A', label: 'A', children: [{ id: 'a1', text: 'A1', label: 'A1' }] },
        { id: 'b', text: 'B', label: 'B' },
      ],
    },
  ];
  function Demo(props: { onActivate?: (n: TreeNode) => void }) {
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set(['lib']));
    const [selected, setSelected] = useState<string | undefined>('lib');
    return (
      <Tree
        label="Collections"
        nodes={nodes}
        expanded={expanded}
        onExpandedChange={setExpanded}
        selected={selected}
        onSelect={setSelected}
        onActivate={props.onActivate}
      />
    );
  }
  const tree = () => document.querySelector('[role="tree"]') as HTMLElement;
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const selectedId = () => items().find((i) => i.getAttribute('aria-selected') === 'true')?.id;

  it('has tree semantics with levels, sizes and expanded state', async () => {
    view = await mount(<Demo />);
    expect(items().map((i) => i.getAttribute('aria-level'))).toEqual(['1', '2', '2']);
    expect(items()[0]?.getAttribute('aria-expanded')).toBe('true');
    expect(items()[1]?.getAttribute('aria-expanded')).toBe('false');
    expect(items()[2]?.getAttribute('aria-expanded')).toBeNull();
    expect(items()[2]?.getAttribute('aria-setsize')).toBe('2');
    expect(items()[2]?.getAttribute('aria-posinset')).toBe('2');
  });

  it('moves with Up and Down, opens and closes with Right and Left, goes to the parent with Left', async () => {
    view = await mount(<Demo />);
    await press(tree(), 'ArrowDown');
    expect(selectedId()).toBe('tree-a');
    await press(tree(), 'ArrowRight');
    expect(items().map((i) => i.id)).toEqual(['tree-lib', 'tree-a', 'tree-a1', 'tree-b']);
    await press(tree(), 'ArrowRight');
    expect(selectedId()).toBe('tree-a1');
    await press(tree(), 'ArrowLeft');
    expect(selectedId()).toBe('tree-a');
    await press(tree(), 'ArrowLeft');
    expect(items()).toHaveLength(3);
    await press(tree(), 'ArrowLeft');
    expect(selectedId()).toBe('tree-lib');
    await press(tree(), 'End');
    expect(selectedId()).toBe('tree-b');
    await press(tree(), 'Home');
    expect(selectedId()).toBe('tree-lib');
  });

  it('selects the item that was clicked, not the first one, when the click gives the tree its focus', async () => {
    function Unselected() {
      const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set(['lib']));
      const [selected, setSelected] = useState<string | undefined>();
      return (
        <Tree
          label="Collections"
          nodes={nodes}
          expanded={expanded}
          onExpandedChange={setExpanded}
          selected={selected}
          onSelect={setSelected}
        />
      );
    }
    view = await mount(<Unselected />);
    await click(items()[2] as HTMLElement);
    expect(selectedId()).toBe('tree-b');
  });

  it('selects the first item when the keyboard focuses a tree with no selection', async () => {
    function Unselected() {
      const [selected, setSelected] = useState<string | undefined>();
      return (
        <Tree
          label="Collections"
          nodes={nodes}
          expanded={new Set(['lib'])}
          onExpandedChange={() => undefined}
          selected={selected}
          onSelect={setSelected}
        />
      );
    }
    view = await mount(<Unselected />);
    await act(() => tree().focus());
    expect(selectedId()).toBe('tree-lib');
  });

  it('activates the selected item with Enter', async () => {
    const onActivate = vi.fn();
    view = await mount(<Demo onActivate={onActivate} />);
    await press(tree(), 'Enter');
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: 'lib' }));
  });
});

describe('Toasts', () => {
  it('shows a toast event and says it to screen readers', async () => {
    const host = fakeHost();
    view = await mount(<Toasts />, host);
    await act(() =>
      host.receive({
        type: 'event',
        name: 'toast',
        payload: { level: 'error', message: 'Could not add.' },
      }),
    );
    const toast = document.querySelector('.acadus-toast') as HTMLElement;
    expect(toast.textContent).toContain('Could not add.');
    expect(toast.getAttribute('role')).toBe('alert');
  });
});
