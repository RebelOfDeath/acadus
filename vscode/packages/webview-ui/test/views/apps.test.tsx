import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'preact/test-utils';
import { bootstrapView, type RunningView } from '../../src/kit';
import type { ProtocolSpec } from '../../src/protocol';
import { ExperimentsApp } from '../../src/views/experiments/ExperimentsApp';
import type {
  ExperimentDetail,
  ExperimentRow,
  ExperimentsState,
} from '../../src/views/experiments/protocol';
import { OverviewApp } from '../../src/views/overview/OverviewApp';
import type { OverviewState } from '../../src/views/overview/protocol';
import { RunsApp } from '../../src/views/runs/RunsApp';
import type { RunRow, RunsState } from '../../src/views/runs/protocol';
import { ZoteroApp } from '../../src/views/zotero/ZoteroApp';
import { click, fakeHost, fakeLayout, memoryStore, press, type FakeHost } from '../helpers';

let running: RunningView<ProtocolSpec> | undefined;
let restoreLayout: (() => void) | undefined;
let root: HTMLElement;

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement('div');
  document.body.append(root);
  restoreLayout = fakeLayout(400);
});
afterEach(() => {
  running?.unmount();
  running = undefined;
  restoreLayout?.();
});

async function start(App: () => unknown, host: FakeHost = fakeHost()): Promise<FakeHost> {
  await act(() => {
    running = bootstrapView(App as never, {
      root,
      transport: host.transport,
      store: memoryStore(),
    });
  });
  return host;
}

async function push(host: FakeHost, name: string, payload: unknown): Promise<void> {
  await act(() => host.receive({ type: 'event', name, payload }));
}

/** Answer the latest request of `method` with `result`, and let the page react. */
async function answer(host: FakeHost, method: string, result: unknown): Promise<void> {
  const request = host.lastRequest(method);
  expect(request, `a ${method} request was sent`).toBeDefined();
  await act(async () => {
    host.receive({ type: 'response', id: request?.id, ok: true, result });
    await Promise.resolve();
  });
}

const text = () => root.textContent ?? '';

describe('Overview page', () => {
  const project: Extract<OverviewState, { kind: 'project' }> = {
    kind: 'project',
    name: 'iris-classification',
    summary: '26 artifacts from 2 producers, used 35 times in the manuscript',
    status: {
      tone: 'warning',
      text: '3 artifacts out of date',
      link: { label: 'Regenerate all', command: 'acadus.regenerateAllStale' },
    },
    pdfOutOfDate: true,
    getStarted: {
      steps: [
        { label: 'Initialize the project', done: true, optional: false },
        {
          label: 'Register a producer',
          done: false,
          optional: false,
          link: { label: 'Register…', command: 'acadus.registerProducer' },
        },
        { label: 'Start a literature knowledge base (optional)', done: false, optional: true },
      ],
    },
    features: [
      {
        id: 'track',
        icon: 'database',
        title: 'Track results',
        description: 'Declare which script produces each figure and number.',
        links: [
          {
            label: 'Open manifest',
            command: 'acadus.views.openFile',
            args: ['.acadus/manifest.yaml'],
          },
        ],
        topic: 'declaring-artifacts',
      },
    ],
    alsoAvailable: 'Also available',
    available: [
      {
        id: 'pdf',
        icon: 'file-pdf',
        title: 'Compile and preview the PDF',
        summary: 'See the PDF next to the .tex file.',
        status: 'Needs a .tex file',
        topic: 'binding-manuscript',
      },
      {
        id: 'overleaf',
        icon: 'cloud-upload',
        title: 'Sync with Overleaf',
        summary: 'Pull and push the manuscript.',
        status: 'Ready',
        link: { label: 'Connect…', command: 'acadus.connectOverleaf' },
        topic: 'overleaf-sync',
      },
    ],
  };
  const startState: Extract<OverviewState, { kind: 'start' }> = {
    kind: 'start',
    folderOpen: true,
    question: 'What do you want to do?',
    hint: 'Pick one.',
    jobs: [{ ...project.available[1]!, status: 'Needs git' }, project.available[0]!],
    inUse: [],
    alsoAvailable: 'Also available',
    available: project.available,
  };

  it('asks one question, starts a job from its row, and lists the rest with its state', async () => {
    const host = await start(OverviewApp);
    await push(host, 'state', startState);
    expect(root.querySelector('h1')?.textContent).toBe('What do you want to do?');
    const jobs = [...root.querySelectorAll<HTMLElement>('.ov-job')];
    // A job that only the person can prepare is no button.
    expect(jobs.map((job) => job.tagName)).toEqual(['BUTTON', 'DIV']);
    expect(jobs[0]?.textContent).toContain('Needs git');
    await click(jobs[0]!);
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.connectOverleaf',
      args: [],
    });
    const rows = [...root.querySelectorAll('.ov-available__row')];
    expect(rows.map((row) => row.querySelectorAll('button').length)).toEqual([0, 1]);
    expect(rows[0]?.textContent).toContain('Needs a .tex file');
  });

  it('asks for a folder first when none is open', async () => {
    const host = await start(OverviewApp);
    await push(host, 'state', { ...startState, folderOpen: false });
    await click(root.querySelector('.ov-actions vscode-button') as HTMLElement);
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'workbench.action.files.openFolder',
      args: [],
    });
  });

  it('shows nothing until the host sends the state', async () => {
    await start(OverviewApp);
    expect(text()).toBe('');
  });

  it('shows the project, its status line, the PDF warning and the checklist', async () => {
    const host = await start(OverviewApp);
    await push(host, 'state', project);
    expect(root.querySelector('h1')?.textContent).toBe('iris-classification');
    expect(text()).toContain('26 artifacts from 2 producers');
    expect(text()).toContain('3 artifacts out of date');
    expect(text()).toContain('The PDF is out of date with the propagated values');
    expect(text()).toContain('Get started');
    expect(text()).toContain('1 of 2');
    expect(text()).toContain('Track results');
  });

  it('runs the command of a link with its arguments, and Learn more opens the topic', async () => {
    const host = await start(OverviewApp);
    await push(host, 'state', project);
    const link = (label: string) =>
      [...root.querySelectorAll<HTMLElement>('button.acadus-link')].find(
        (b) => b.textContent === label,
      ) as HTMLElement;
    await click(link('Regenerate all'));
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.regenerateAllStale',
      args: [],
    });
    await click(link('Open manifest'));
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.views.openFile',
      args: ['.acadus/manifest.yaml'],
    });
    await click(
      root.querySelector('button[aria-label="Learn more about track results"]') as HTMLElement,
    );
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.openDocs',
      args: ['declaring-artifacts'],
    });
  });

  it('shows a feature as one row with its status, and keeps the description for the tooltip', async () => {
    const host = await start(OverviewApp);
    const feature = { ...project.features[0]!, status: 'Not connected' };
    await push(host, 'state', { ...project, features: [feature] });
    const row = root.querySelector('.ov-feature') as HTMLElement;
    expect(row.getAttribute('title')).toBe(feature.description);
    expect(row.querySelector('.ov-feature__status')?.textContent).toBe('Not connected');
    const described = row.getAttribute('aria-describedby') ?? '';
    expect(root.querySelector(`[id="${described}"]`)?.textContent).toBe(feature.description);
  });

  it('marks done steps, links only the open ones, and hides the checklist on request', async () => {
    const host = await start(OverviewApp);
    await push(host, 'state', project);
    const steps = [...root.querySelectorAll('.ov-step')];
    expect(steps).toHaveLength(3);
    expect(steps[0]?.querySelector('[aria-label="Done"]')).not.toBeNull();
    expect(steps[1]?.querySelector('[aria-label="To do"]')).not.toBeNull();
    expect(steps[0]?.querySelector('button')).toBeNull();
    expect(steps[1]?.querySelector('button')?.textContent).toBe('Register…');
    await click(
      root.querySelector('button[aria-label="Hide the Get started checklist"]') as HTMLElement,
    );
    expect(host.lastRequest('hideGetStarted')).toBeDefined();
  });

  it('leaves out the checklist and the PDF line when the host does not send them', async () => {
    const host = await start(OverviewApp);
    await push(host, 'state', { ...project, getStarted: undefined, pdfOutOfDate: false });
    expect(text()).not.toContain('Get started');
    expect(text()).not.toContain('The PDF is out of date');
  });

  it('keeps headings in order so the page can be read by outline', async () => {
    const host = await start(OverviewApp);
    await push(host, 'state', project);
    expect([...root.querySelectorAll('h1,h2,h3')].map((h) => h.tagName)).toEqual([
      'H1',
      'H2',
      'H2',
      'H3',
      'H2',
    ]);
  });
});

const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'train-1',
  producer: 'train',
  scriptExtension: 'py',
  started: 'Nov 26, 14:05',
  startedSort: '2026-11-26T14:05:00Z',
  state: 'finished',
  stateText: 'finished',
  runner: 'built-in',
  target: 'local',
  detail: '',
  duration: '1.5 s',
  durationMs: 1500,
  active: false,
  viaExp: false,
  hasLogs: true,
  ...over,
});

describe('Runs page', () => {
  const rows = () => [...root.querySelectorAll<HTMLElement>('.acadus-grid__row')];

  it('shows the empty text when there are no runs', async () => {
    const host = await start(RunsApp);
    await push(host, 'state', { runs: [], truncated: false } satisfies RunsState);
    expect(text()).toContain('No runs yet');
    expect(text()).toContain(
      'Regenerating an artifact runs its producer and records the run here.',
    );
  });

  it('shows a row per run with its state text, and describes it in full for the tooltip and the screen reader', async () => {
    const host = await start(RunsApp);
    await push(host, 'state', {
      runs: [
        run(),
        run({ id: 'bad', state: 'failed', stateText: 'failed, exit 2', started: 'Nov 26, 15:00' }),
      ],
      truncated: false,
    } satisfies RunsState);
    expect(rows()).toHaveLength(2);
    expect(rows()[1]?.textContent).toContain('failed, exit 2');
    expect(rows()[0]?.getAttribute('title')).toBe(
      'train, finished, Nov 26, 14:05, built-in, local, 1.5 s',
    );
  });

  it('opens the logs on Enter and on a double click, and says so when there are none', async () => {
    const host = await start(RunsApp);
    await push(host, 'state', { runs: [run()], truncated: false } satisfies RunsState);
    await click(rows()[0] as HTMLElement);
    await press(root.querySelector('[role="grid"]') as HTMLElement, 'Enter');
    expect(host.lastRequest('openLogs')?.params).toEqual({ runId: 'train-1' });
    await act(() => {
      rows()[0]?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(host.sent.filter((m) => m.type === 'request' && m.method === 'openLogs')).toHaveLength(
      2,
    );
  });

  it('gives each row the data of the context menu: id, whether it is active, whether acadus-exp wrote it', async () => {
    const host = await start(RunsApp);
    await push(host, 'state', {
      runs: [
        run({ id: 'live', active: true, viaExp: true, state: 'running', stateText: 'running' }),
      ],
      truncated: false,
    } satisfies RunsState);
    expect(JSON.parse(rows()[0]?.getAttribute('data-vscode-context') ?? '{}')).toEqual({
      preventDefaultContextMenuItems: true,
      webviewSection: 'run',
      runId: 'live',
      runActive: true,
      runViaExp: true,
      runHasLogs: true,
    });
  });

  it('shows the one-time hint and lets the user dismiss it', async () => {
    const host = await start(RunsApp);
    await push(host, 'state', {
      runs: [run()],
      truncated: false,
      hint: 'Double-click a failed run to open its error output.',
    } satisfies RunsState);
    expect(text()).toContain('Double-click a failed run to open its error output.');
    await click(root.querySelector('button[aria-label="Dismiss"]') as HTMLElement);
    expect(text()).not.toContain('Double-click a failed run');
  });

  it('says that only the newest runs are shown', async () => {
    const host = await start(RunsApp);
    await push(host, 'state', { runs: [run()], truncated: true } satisfies RunsState);
    expect(text()).toContain('Showing the 200 newest runs.');
  });

  it('sorts by a column from its heading', async () => {
    const host = await start(RunsApp);
    await push(host, 'state', {
      runs: [run({ id: 'a', producer: 'beta' }), run({ id: 'b', producer: 'alpha' })],
      truncated: false,
    } satisfies RunsState);
    await click(root.querySelector('[role="columnheader"] button') as HTMLElement);
    expect(rows().map((r) => r.querySelector('.runs-producer__name')?.textContent)).toEqual([
      'alpha',
      'beta',
    ]);
  });
});

const experiment = (over: Partial<ExperimentRow> = {}): ExperimentRow => ({
  id: 'lr-sweep',
  producer: 'train',
  idea: 'cyclical-lr@2',
  state: 'running',
  valid: true,
  progress: { ended: 5, planned: 12, finished: 4, failed: 1, active: 2, cancelled: 0, lost: 0 },
  progressText: '5/12',
  progressTitle: '5/12 ended, 1 failed, 0 cancelled, 0 lost',
  problems: '1 failed',
  canCancel: true,
  hasIdea: true,
  firstIdea: 'cyclical-lr',
  ...over,
});

const detail = (id: string): ExperimentDetail => ({
  experimentId: id,
  summary: 'running: 5/12 runs ended, 1 failed',
  invalid: false,
  runs: [
    {
      index: 0,
      configuration: 'lr=0.01',
      seed: 1,
      state: 'finished',
      runId: 'r1',
      scheduler: '',
      reused: '',
    },
    {
      index: 1,
      configuration: 'lr=0.1',
      seed: 1,
      state: 'pending',
      runId: '',
      scheduler: '',
      reused: '',
    },
  ],
  comparison: [
    {
      key: 'a\u0000acc',
      configuration: 'lr=0.01',
      configId: 'a',
      metric: 'acc',
      meanStd: '0.9333 ± 0.0136',
      mean: 0.93,
      n: 4,
      min: '0.9167',
      minValue: 0.91,
      max: '0.95',
      maxValue: 0.95,
      finished: 4,
      problems: '',
    },
  ],
  compareEmpty: 'Nothing to compare yet',
});

describe('Experiments page', () => {
  const ready = (experiments: ExperimentRow[], error?: string): ExperimentsState => ({
    kind: 'ready',
    experiments,
    ...(error ? { error } : {}),
  });
  const button = (label: string) =>
    root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) as HTMLButtonElement;

  it('under the built-in runner shows the note and a link to the setting, and no toolbar', async () => {
    const host = await start(ExperimentsApp);
    await push(host, 'state', { kind: 'needsExp' } satisfies ExperimentsState);
    expect(text()).toContain('Experiments need the acadus-exp runner');
    expect(text()).toContain('This project uses the built-in runner.');
    expect(root.querySelector('[role="toolbar"]')).toBeNull();
    await click(root.querySelector('button.acadus-link') as HTMLElement);
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'workbench.action.openSettings',
      args: ['acadus.runner.kind'],
    });
  });

  it('offers to install acadus-exp or use the built-in runner when acadus-exp is missing', async () => {
    const host = await start(ExperimentsApp);
    await push(host, 'state', { kind: 'expMissing' } satisfies ExperimentsState);
    expect(text()).toContain('acadus-exp is not installed');
    expect(root.querySelector('[role="toolbar"]')).toBeNull();
    const links = [...root.querySelectorAll<HTMLElement>('button.acadus-link')];
    await click(links[1] as HTMLElement);
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.useBuiltInRunner',
      args: [],
    });
  });

  it('shows the empty text, or the error of the list as the empty text', async () => {
    const host = await start(ExperimentsApp);
    await push(host, 'state', ready([]));
    expect(text()).toContain('No experiments');
    expect(text()).toContain(
      'An experiment is a file in .acadus/experiments/. See the documentation.',
    );
    await push(host, 'state', ready([], 'acadus-exp is not installed.'));
    expect(text()).toContain('acadus-exp is not installed.');
  });

  it('selects the only experiment for you and loads its detail', async () => {
    const host = await start(ExperimentsApp);
    await push(host, 'state', ready([experiment()]));
    expect(host.lastRequest('loadDetail')?.params).toEqual({ id: 'lr-sweep' });
    await answer(host, 'loadDetail', detail('lr-sweep'));
    expect(text()).toContain('running: 5/12 runs ended, 1 failed');
    expect(button('Run').disabled).toBe(false);
  });

  it('selects the experiment a state asks to reveal, and not again when the next state does not', async () => {
    const host = await start(ExperimentsApp);
    const two = [experiment(), experiment({ id: 'done', state: 'complete', canCancel: false })];
    await push(host, 'state', ready(two));
    expect(button('Run').disabled).toBe(true);
    await push(host, 'state', { ...ready(two), reveal: 'done' });
    expect(host.lastRequest('loadDetail')?.params).toEqual({ id: 'done' });
    expect(button('Run').disabled).toBe(false);
    // The person picks the other one; a refresh that carries no reveal leaves their choice alone.
    const rowOf = (id: string) =>
      [...root.querySelectorAll<HTMLElement>('.acadus-grid__row')].find((r) =>
        r.textContent?.includes(id),
      ) as HTMLElement;
    await click(rowOf('lr-sweep'));
    await push(host, 'state', ready(two));
    expect(host.lastRequest('loadDetail')?.params).toEqual({ id: 'lr-sweep' });
  });

  it('keeps the toolbar disabled until an experiment is selected, and Cancel until it can be cancelled', async () => {
    const host = await start(ExperimentsApp);
    await push(
      host,
      'state',
      ready([
        experiment(),
        experiment({ id: 'done', state: 'complete', canCancel: false, hasIdea: false }),
      ]),
    );
    expect(button('Run').disabled).toBe(true);
    expect(button('Cancel').disabled).toBe(true);
    expect(button('Open Experiment File').disabled).toBe(true);
    const rowOf = (id: string) =>
      [...root.querySelectorAll<HTMLElement>('.acadus-grid__row')].find((r) =>
        r.textContent?.includes(id),
      ) as HTMLElement;
    await click(rowOf('done'));
    expect(button('Run').disabled).toBe(false);
    expect(button('Cancel').disabled).toBe(true);
    await click(rowOf('lr-sweep'));
    expect(button('Cancel').disabled).toBe(false);
  });

  it('runs the commands of the toolbar for the selected experiment', async () => {
    const host = await start(ExperimentsApp);
    await push(host, 'state', ready([experiment()]));
    await answer(host, 'loadDetail', detail('lr-sweep'));
    for (const [label, id] of [
      ['Run', 'acadus.experiments.run'],
      ['Cancel', 'acadus.experiments.cancel'],
      ['Aggregate', 'acadus.experiments.aggregate'],
      ['Open Experiment File', 'acadus.experiments.openFile'],
      ['Record Result', 'acadus.experiments.recordResult'],
    ] as const) {
      await click(button(label));
      expect(host.lastRequest('command')?.params).toEqual({ id, args: ['lr-sweep'] });
    }
  });

  it('enables Open Logs for a run with an id and Promote for a selected run or comparison row', async () => {
    const host = await start(ExperimentsApp);
    await push(host, 'state', ready([experiment()]));
    await answer(host, 'loadDetail', detail('lr-sweep'));
    expect(button('Open Logs').disabled).toBe(true);
    expect(button('Promote to Manuscript').disabled).toBe(true);
    const runRows = () => [
      ...root.querySelectorAll<HTMLElement>(
        '[aria-label="Runs of the experiment"] .acadus-grid__row',
      ),
    ];
    await click(runRows()[1] as HTMLElement); // pending: no run id yet
    expect(button('Open Logs').disabled).toBe(true);
    await click(runRows()[0] as HTMLElement);
    expect(button('Open Logs').disabled).toBe(false);
    expect(button('Promote to Manuscript').disabled).toBe(false);
    await click(button('Open Logs'));
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.experiments.openLogs',
      args: ['r1'],
    });
    await click(button('Promote to Manuscript'));
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'acadus.experiments.promote',
      args: [{ experimentId: 'lr-sweep', runId: 'r1' }],
    });
  });

  it('drops the answer for an experiment that is no longer selected', async () => {
    const host = await start(ExperimentsApp);
    await push(host, 'state', ready([experiment(), experiment({ id: 'other', canCancel: false })]));
    const rowOf = (id: string) =>
      [...root.querySelectorAll<HTMLElement>('.acadus-grid__row')].find((r) =>
        r.textContent?.includes(id),
      ) as HTMLElement;
    await click(rowOf('lr-sweep'));
    const first = host.lastRequest('loadDetail');
    await click(rowOf('other'));
    await act(async () => {
      host.receive({
        type: 'response',
        id: first?.id,
        ok: true,
        result: { ...detail('lr-sweep'), summary: 'STALE ANSWER' },
      });
      await Promise.resolve();
    });
    expect(text()).not.toContain('STALE ANSWER');
  });

  it('shows the problems of an invalid experiment and cannot run it', async () => {
    const host = await start(ExperimentsApp);
    await push(
      host,
      'state',
      ready([
        experiment({
          id: 'broken',
          valid: false,
          state: 'invalid',
          progress: null,
          progressText: '',
          problems: 'no producer',
          canCancel: false,
        }),
      ]),
    );
    expect(text()).toContain('invalid');
    expect(text()).toContain('no producer');
    expect(button('Run').disabled).toBe(true);
  });

  it('gives each experiment row the data of the context menu', async () => {
    const host = await start(ExperimentsApp);
    await push(host, 'state', ready([experiment()]));
    const row = root.querySelector('.acadus-grid__row') as HTMLElement;
    expect(JSON.parse(row.getAttribute('data-vscode-context') ?? '{}')).toMatchObject({
      webviewSection: 'experiment',
      experimentId: 'lr-sweep',
      experimentValid: true,
      experimentCanCancel: true,
      experimentHasIdea: true,
      ideaId: 'cyclical-lr',
    });
  });
});

describe('Zotero page', () => {
  const library = { id: '0', name: 'My Library', isGroup: false };
  const collection = { key: 'OPT', name: 'Optimizers', parentKey: null, libraryId: '0' };
  const item = (key: string, title: string) => ({
    key,
    itemType: 'book',
    title,
    creatorSummary: 'Smith',
    date: '2020-05-01',
    doi: '10.1/x',
    libraryId: '0',
    libraryName: 'My Library',
    libraryIsGroup: false,
  });
  const tracked = {
    bibName: 'references.bib',
    entries: [
      {
        zoteroKey: 'K1',
        citeKey: 'smith2020',
        title: 'Known paper',
        status: 'modified' as const,
        libraryName: '',
      },
    ],
    conflictCount: 1,
  };

  async function open(connected = true): Promise<FakeHost> {
    const host = await start(ZoteroApp);
    await answer(host, 'loadLibraries', {
      connected,
      detail: connected ? 'ok' : 'Could not reach Zotero',
      libraries: connected ? [library] : [],
    });
    return host;
  }

  it('shows Loading until the libraries are there', async () => {
    await start(ZoteroApp);
    expect(text()).toContain('Loading libraries…');
  });

  it('shows the unreachable state with Retry and the connection settings, and the detail of the test', async () => {
    const host = await open(false);
    expect(text()).toContain("Zotero isn't reachable");
    expect(text()).toContain(
      'Start the Zotero app and turn on Settings > Advanced > Allow other applications',
    );
    expect(text()).toContain('Could not reach Zotero');
    const before = host.sent.filter(
      (m) => m.type === 'request' && m.method === 'loadLibraries',
    ).length;
    await click(
      [...root.querySelectorAll<HTMLElement>('button.acadus-link')].find(
        (b) => b.textContent === 'Connection settings',
      ) as HTMLElement,
    );
    expect(host.lastRequest('command')?.params).toEqual({
      id: 'workbench.action.openSettings',
      args: ['acadus.zotero'],
    });
    await click(
      [...root.querySelectorAll<HTMLElement>('button.acadus-link')].find(
        (b) => b.textContent === 'Retry',
      ) as HTMLElement,
    );
    expect(
      host.sent.filter((m) => m.type === 'request' && m.method === 'loadLibraries').length,
    ).toBe(before + 1);
    expect(text()).toContain('Loading libraries…');
  });

  it('loads the collections and the tracked list, and says to pick a collection', async () => {
    const host = await open();
    await answer(host, 'loadCollections', [collection]);
    await answer(host, 'loadTracked', tracked);
    expect(text()).toContain('Pick a collection on the left');
    expect(text()).toContain('or search the library above.');
    expect(text()).toContain('In references.bib');
    expect(text()).toContain('(1), 1 conflict');
    expect(text()).toContain('smith2020');
    expect(text()).toContain('edited outside Acadus');
    expect(text()).toContain('Resolve 1…');
  });

  it('lists the items of the selected collection with a check mark on those already in the bibliography', async () => {
    const host = await open();
    await answer(host, 'loadCollections', [collection]);
    await answer(host, 'loadTracked', tracked);
    const tree = root.querySelector('[role="tree"]') as HTMLElement;
    await click(
      [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) =>
        i.textContent?.includes('Optimizers'),
      ) as HTMLElement,
    );
    expect(host.lastRequest('loadItems')?.params).toMatchObject({ collection: { key: 'OPT' } });
    expect(tree).toBeDefined();
    await answer(host, 'loadItems', {
      items: [item('K1', 'Known paper'), item('K2', 'New paper')],
      truncated: false,
    });
    const rows = [...root.querySelectorAll<HTMLElement>('[aria-label="Items"] .acadus-grid__row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('[aria-label="In the bibliography"]')).not.toBeNull();
    expect(rows[1]?.querySelector('[aria-label="In the bibliography"]')).toBeNull();
    expect(rows[1]?.textContent).toContain('Smith, 2020, doi:10.1/x');
    expect(text()).toContain('Optimizers (2 items)');
  });

  it('searches on Enter and shows the header, and clears the search when the box is emptied', async () => {
    const host = await open();
    await answer(host, 'loadCollections', [collection]);
    await answer(host, 'loadTracked', tracked);
    const field = root.querySelector('vscode-textfield') as HTMLElement & { value: string };
    field.value = 'bert';
    await act(() => {
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    });
    await press(field, 'Enter');
    expect(host.lastRequest('search')?.params).toMatchObject({ query: 'bert' });
    expect(text()).toContain('Searching My Library…');
    await answer(host, 'search', { items: [item('K2', 'BERT')], truncated: false });
    expect(text()).toContain('1 result for “bert” in My Library');
    field.value = '';
    await act(() => {
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    });
    expect(text()).not.toContain('for “bert”');
  });

  it('says nothing matches when a search finds nothing', async () => {
    const host = await open();
    await answer(host, 'loadCollections', [collection]);
    await answer(host, 'loadTracked', tracked);
    const field = root.querySelector('vscode-textfield') as HTMLElement & { value: string };
    field.value = 'zzz';
    await act(() => {
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    });
    await press(field, 'Enter');
    await answer(host, 'search', { items: [], truncated: false });
    expect(text()).toContain('Nothing matches “zzz”');
  });

  it('adds the selected untracked items and shows the status the command returns', async () => {
    const host = await open();
    await answer(host, 'loadCollections', [collection]);
    await answer(host, 'loadTracked', tracked);
    await click(
      [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) =>
        i.textContent?.includes('Optimizers'),
      ) as HTMLElement,
    );
    await answer(host, 'loadItems', {
      items: [item('K1', 'Known paper'), item('K2', 'New paper')],
      truncated: false,
    });
    const add = root.querySelector('button[title="Add to Bibliography"]') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    const rows = () => [
      ...root.querySelectorAll<HTMLElement>('[aria-label="Items"] .acadus-grid__row'),
    ];
    await click(rows()[1] as HTMLElement);
    expect(add.disabled).toBe(false);
    await click(add);
    expect(text()).toContain('Adding 1 reference…');
    const request = host.lastRequest('command');
    expect(request?.params).toMatchObject({ id: 'acadus.zotero.addToBibliography' });
    expect(
      ((request?.params as { args: { key: string }[][] }).args[0] ?? []).map((i) => i.key),
    ).toEqual(['K2']);
    await act(async () => {
      host.receive({ type: 'response', id: request?.id, ok: true, result: 'Added smith2020b.' });
      await Promise.resolve();
    });
    expect(text()).toContain('Added smith2020b.');
  });

  it('gives each item row the data of the menu: the items, how many are missing, whether it has a DOI', async () => {
    const host = await open();
    await answer(host, 'loadCollections', [collection]);
    await answer(host, 'loadTracked', tracked);
    await click(
      [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) =>
        i.textContent?.includes('Optimizers'),
      ) as HTMLElement,
    );
    await answer(host, 'loadItems', {
      items: [item('K1', 'Known paper'), item('K2', 'New paper')],
      truncated: false,
    });
    const rows = [...root.querySelectorAll<HTMLElement>('[aria-label="Items"] .acadus-grid__row')];
    const context = (index: number) =>
      JSON.parse(rows[index]?.getAttribute('data-vscode-context') ?? '{}') as {
        zoteroMissingCount: number;
        zoteroHasDoi: boolean;
        items: { key: string }[];
      };
    expect(context(0)).toMatchObject({ zoteroMissingCount: 0, zoteroHasDoi: true });
    expect(context(1)).toMatchObject({ zoteroMissingCount: 1 });
    expect(context(1).items.map((i) => i.key)).toEqual(['K2']);
  });

  it('shows the error of a collection fetch as the empty text', async () => {
    const host = await open();
    await answer(host, 'loadCollections', [collection]);
    await answer(host, 'loadTracked', tracked);
    await click(
      [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) =>
        i.textContent?.includes('Optimizers'),
      ) as HTMLElement,
    );
    await answer(host, 'loadItems', {
      items: [],
      truncated: false,
      error: 'Zotero responded with HTTP 500.',
    });
    expect(text()).toContain('Zotero responded with HTTP 500.');
  });

  it('reloads when the host says so', async () => {
    const host = await open();
    const count = () =>
      host.sent.filter((m) => m.type === 'request' && m.method === 'loadTracked').length;
    const before = count();
    await push(host, 'reload', { scope: 'tracked' });
    expect(count()).toBe(before + 1);
    const libs = host.sent.filter(
      (m) => m.type === 'request' && m.method === 'loadLibraries',
    ).length;
    await push(host, 'reload', { scope: 'all' });
    expect(
      host.sent.filter((m) => m.type === 'request' && m.method === 'loadLibraries').length,
    ).toBe(libs + 1);
  });
});
