import { describe, expect, it, vi } from 'vitest';
import type {
  ConfigurationSummary,
  ExperimentComparison,
  ExperimentEntry,
  ExperimentStatus,
  ExpCounts,
  ExpTarget,
} from '@acadus/core';
import type { ExperimentsState } from '@acadus/webview-ui/views/experiments/protocol';
import type { ZTrackedList } from '@acadus/webview-ui/views/zotero/protocol';
import { preselectTarget } from '../../../src/views/commands';
import { ExperimentsController } from '../../../src/views/experiments/ExperimentsController';
import {
  compareEmptyText,
  compareRows,
  experimentRow,
  formatMeanStd,
  formatNumber,
  formatParams,
  formatProblems,
  formatProgress,
  runRows,
  summaryLine,
} from '../../../src/views/experiments/format';
import type { ExperimentsPort, ViewPorts } from '../../../src/views/ports';
import { REFRESH_DELAY_MS } from '../../../src/views/ProjectModel';
import { addStatus } from '../../../src/views/zotero/commands';
import { ZoteroController } from '../../../src/views/zotero/ZoteroController';
import { fromZItem, titleOfEntry, toZItem, trackedRows } from '../../../src/views/zotero/model';
import { FakeWebview, settle, testEnvironment, testProject } from './harness';

describe('formatNumber (decision L9: the Java BigDecimal rules)', () => {
  const cases: [number | null | undefined, string][] = [
    [0.615, '0.615'],
    [0.007071067811865, '0.007071'],
    [0.62, '0.62'],
    [12, '12'],
    [100, '100'],
    [0, '0'],
    [-0.5, '-0.5'],
    [0.00001234, '0.00001234'],
    [0.000001234, '0.000001234'],
    [0.00000012, '1.2E-7'],
    [123456789, '123500000'],
    [1234567890, '1.235E+9'],
    [1e10, '1E+10'],
    [1e9, '1E+9'],
    [999999999, '1E+9'],
    [3.14159, '3.142'],
    [2.5, '2.5'],
    [0.99995, '1'],
    [9.9996, '10'],
    [1e-300, '1E-300'],
    [null, ''],
    [undefined, ''],
    [Number.NaN, ''],
    [Number.POSITIVE_INFINITY, ''],
  ];
  for (const [value, expected] of cases) {
    it(`${String(value)} is "${expected}"`, () => expect(formatNumber(value)).toBe(expected));
  }

  it('rounds half up on the exact binary value, as BigDecimal(double) does', () => {
    expect(formatNumber(1.0005)).toBe('1'); // the double is 1.00049999999999994..., so it rounds down
    expect(formatNumber(1.0015)).toBe('1.002'); // 1.00150000000000005..., so it rounds up
    expect(formatNumber(0.12345)).toBe('0.1235'); // 0.123450000000000004...
  });
});

const stats = (
  over: Partial<{
    n: number;
    mean: number | null;
    std: number | null;
    min: number | null;
    max: number | null;
  }> = {},
) => ({
  n: 3,
  mean: 0.615,
  std: 0.007071,
  min: 0.61,
  max: 0.62,
  runIds: [],
  ...over,
});

const counts = (over: Partial<ExpCounts> = {}): ExpCounts => ({
  planned: 8,
  pending: 0,
  queued: 0,
  running: 0,
  finished: 3,
  failed: 1,
  cancelled: 0,
  lost: 0,
  ...over,
});

describe('experiment texts', () => {
  it('writes mean and std, only the mean for one run, nothing without values', () => {
    expect(formatMeanStd(stats())).toBe('0.615 ± 0.007071');
    expect(formatMeanStd(stats({ n: 1, std: null, mean: 0.62 }))).toBe('0.62');
    expect(formatMeanStd(stats({ n: 0 }))).toBe('');
    expect(formatMeanStd(stats({ mean: null }))).toBe('');
    expect(formatMeanStd(undefined)).toBe('');
  });

  it('writes progress and problems', () => {
    expect(formatProgress(counts())).toBe('4/8');
    expect(formatProgress(undefined)).toBe('');
    expect(formatProblems(counts({ failed: 2, cancelled: 1, lost: 3 }))).toBe(
      '2 failed, 1 cancelled, 3 lost',
    );
    expect(formatProblems(counts({ failed: 0 }))).toBe('');
  });

  it('writes parameters in the object order', () => {
    expect(formatParams({ depth: 2, lr: 0.1, name: 'a', flag: true })).toBe(
      'depth=2, lr=0.1, name=a, flag=true',
    );
    expect(formatParams(null)).toBe('');
  });

  it('builds the status line as the Kotlin panel does', () => {
    const status = {
      experimentId: 'x',
      producer: 'train',
      state: 'running',
      driverAlive: true,
      driverPid: 123,
      stopped: null,
      target: 'local',
      counts: counts({ queued: 1, running: 3 }),
      warnings: [],
      runs: [],
    } as unknown as ExperimentStatus;
    expect(summaryLine(status, undefined)).toBe(
      'running: 4/8 runs ended, 1 failed, 4 in progress, driver alive (pid 123), target local',
    );
    expect(
      summaryLine({ ...status, driverAlive: false, stopped: 'driver-lost' }, undefined),
    ).toContain('the driver died; its runs may still be going');
    expect(summaryLine({ ...status, driverAlive: false, stopped: 'budget' }, undefined)).toContain(
      'stopped: budget',
    );
    expect(summaryLine({ ...status, warnings: ['careful'] }, undefined).endsWith('careful')).toBe(
      true,
    );
    expect(summaryLine(undefined, 'acadus-exp failed')).toBe('acadus-exp failed');
  });

  it('builds a list row with the bar parts, the state and the problem text', () => {
    const entry = {
      id: 'e1',
      path: null,
      valid: true,
      problems: [],
      producer: 'train',
      target: null,
      description: null,
      tests: [
        { idea: 'idea-a', version: 2, kb: null },
        { idea: 'idea-b', version: 1, kb: null },
      ],
      planned: 8,
      state: 'running',
      counts: counts({ running: 2 }),
      stopped: null,
    } as ExperimentEntry;
    const row = experimentRow(entry);
    expect(row).toMatchObject({
      id: 'e1',
      idea: 'idea-a@2, idea-b@1',
      state: 'running',
      progressText: '4/8',
      problems: '1 failed',
      canCancel: true,
      hasIdea: true,
      firstIdea: 'idea-a',
    });
    expect(row.progress).toMatchObject({ planned: 8, finished: 3, failed: 1, active: 2 });
    expect(row.progressTitle).toBe('4/8 ended, 1 failed, 0 cancelled, 0 lost');
  });

  it('shows an invalid file as invalid with its problems, and it cannot run or cancel', () => {
    const row = experimentRow({
      id: 'bad',
      path: null,
      valid: false,
      problems: ['no producer', 'bad seed'],
      producer: null,
      target: null,
      description: null,
      tests: [],
      planned: null,
      state: null,
      counts: null,
      stopped: null,
    });
    expect(row).toMatchObject({
      state: 'invalid',
      problems: 'no producer; bad seed',
      canCancel: false,
      progress: null,
      progressText: '',
    });
  });

  it('allows Cancel for a running experiment and for one with queued runs, not for a finished one', () => {
    const base: Omit<ExperimentEntry, 'state' | 'counts'> = {
      id: 'e',
      path: null,
      valid: true,
      problems: [],
      producer: null,
      target: null,
      description: null,
      tests: [],
      planned: 2,
      stopped: null,
    };
    expect(
      experimentRow({
        ...base,
        state: 'running',
        counts: counts({ planned: 2, finished: 2, failed: 0 }),
      }).canCancel,
    ).toBe(true);
    expect(
      experimentRow({ ...base, state: 'incomplete', counts: counts({ queued: 1 }) }).canCancel,
    ).toBe(true);
    expect(
      experimentRow({
        ...base,
        state: 'complete',
        counts: counts({ planned: 2, finished: 2, failed: 0 }),
      }).canCancel,
    ).toBe(false);
  });

  it('lists the planned runs with parameters, scheduler text and reuse', () => {
    expect(
      runRows([
        {
          index: 0,
          configuration: 'c0',
          params: { lr: 0.1 },
          seed: 1,
          runId: 'r1',
          state: 'finished',
          reused: true,
          error: null,
          jobId: null,
          schedulerState: null,
          schedulerDetail: null,
        },
        {
          index: 1,
          configuration: 'c1',
          params: null,
          seed: null,
          runId: null,
          state: 'pending',
          reused: false,
          error: 'no slot',
          jobId: null,
          schedulerState: null,
          schedulerDetail: null,
        },
        {
          index: 2,
          configuration: 'c2',
          params: null,
          seed: 3,
          runId: 'r3',
          state: 'queued',
          reused: false,
          error: null,
          jobId: '9',
          schedulerState: 'PENDING',
          schedulerDetail: 'Priority',
        },
      ]),
    ).toEqual([
      {
        index: 0,
        configuration: 'lr=0.1',
        seed: 1,
        state: 'finished',
        runId: 'r1',
        scheduler: '',
        reused: 'reused',
      },
      {
        index: 1,
        configuration: 'c1',
        seed: null,
        state: 'pending',
        runId: '',
        scheduler: 'no slot',
        reused: '',
      },
      {
        index: 2,
        configuration: 'c2',
        seed: 3,
        state: 'queued',
        runId: 'r3',
        scheduler: 'PENDING (Priority)',
        reused: '',
      },
    ]);
  });

  it('gives a configuration one row per metric, and a row with no metric so its failures show', () => {
    const config = (
      id: string,
      metrics: ConfigurationSummary['metrics'],
      over = {},
    ): ConfigurationSummary => ({
      index: 0,
      id,
      key: `k-${id}`,
      params: null,
      runs: counts({ failed: 2 }),
      runIds: [],
      metrics,
      ...over,
    });
    const comparison: ExperimentComparison = {
      experimentId: 'x',
      producer: null,
      commit: null,
      metrics: ['acc'],
      warnings: [],
      configurations: [
        config('a', { acc: stats(), loss: stats({ mean: 2 }) }),
        config('b', {}),
        config('c', {}, { key: '' }),
      ],
    };
    const rows = compareRows(comparison);
    expect(rows.map((r) => [r.configuration, r.metric, r.meanStd, r.n, r.problems])).toEqual([
      ['k-a', 'acc', '0.615 ± 0.007071', 3, '2 failed'],
      ['k-a', 'loss', '2 ± 0.007071', 3, '2 failed'],
      ['k-b', 'acc', '', 0, '2 failed'],
      ['c', 'acc', '', 0, '2 failed'],
    ]);
    const blank = compareRows({ ...comparison, metrics: [], configurations: [config('z', {})] });
    expect(blank).toHaveLength(1);
    expect(blank[0]?.metric).toBe('');
    expect(compareRows(undefined)).toEqual([]);
  });

  it('says why the comparison is empty', () => {
    const none: ExperimentComparison = {
      experimentId: 'x',
      producer: null,
      commit: null,
      metrics: [],
      warnings: [],
      configurations: [],
    };
    expect(compareEmptyText(none, 'compare failed')).toBe('compare failed');
    expect(compareEmptyText(undefined, undefined)).toBe('Nothing to compare yet');
    expect(
      compareEmptyText(
        {
          ...none,
          configurations: [
            {
              index: 0,
              id: 'a',
              key: 'a',
              params: null,
              runs: counts(),
              runIds: [],
              metrics: { m: stats({ n: 0 }) },
            },
          ],
        },
        undefined,
      ),
    ).toBe('No finished run has produced a number yet');
    expect(
      compareEmptyText(
        {
          ...none,
          configurations: [
            {
              index: 0,
              id: 'a',
              key: 'a',
              params: null,
              runs: counts(),
              runIds: [],
              metrics: { m: stats() },
            },
          ],
        },
        undefined,
      ),
    ).toBe('Nothing to compare yet');
  });
});

function experimentsPort(over: Partial<ExperimentsPort> = {}): ExperimentsPort {
  const ok = { ok: true } as const;
  return {
    runnerIsExp: () => true,
    list: () => Promise.resolve({ entries: [] }),
    status: () => Promise.resolve({ error: 'none' }),
    compare: () => Promise.resolve({ error: 'none' }),
    inFlight: () => Promise.resolve(false),
    filePath: () => Promise.resolve(undefined),
    run: () => Promise.resolve(ok),
    cancel: () => Promise.resolve(ok),
    aggregate: () =>
      Promise.resolve({ ok: true, runs: 1, configurations: 1, path: 'p', unchanged: false }),
    promote: () => Promise.resolve({ ok: false, message: 'x' }),
    recordResult: () => Promise.resolve(ok),
    ...over,
  };
}

const entry = (id: string, over: Partial<ExperimentEntry> = {}): ExperimentEntry => ({
  id,
  path: null,
  valid: true,
  problems: [],
  producer: 'train',
  target: null,
  description: null,
  tests: [],
  planned: 8,
  state: 'running',
  counts: counts(),
  stopped: null,
  ...over,
});

describe('ExperimentsController', () => {
  function setup(port: ExperimentsPort) {
    const project = testProject({ ports: { experiments: port } });
    const webview = new FakeWebview();
    let watcher: () => void = () => undefined;
    new ExperimentsController(webview, testEnvironment(), {
      hub: project.hub,
      watchExperiments: (_root, onChange) => {
        watcher = onChange;
        return { dispose: () => undefined };
      },
    }).start();
    return { project, webview, fireWatcher: () => watcher() };
  }
  const last = (webview: FakeWebview) => webview.events('state').at(-1) as ExperimentsState;

  it('under the built-in runner shows the note and asks acadus-exp nothing', async () => {
    const list = vi.fn(() => Promise.resolve({ entries: [] }));
    const { webview } = setup(experimentsPort({ runnerIsExp: () => false, list }));
    webview.ready();
    await settle();
    expect(last(webview)).toEqual({ kind: 'needsExp' });
    expect(list).not.toHaveBeenCalled();
  });

  it('lists the experiments under acadus-exp, with an error as the table text', async () => {
    const { webview } = setup(
      experimentsPort({
        list: () =>
          Promise.resolve({
            entries: [entry('a'), entry('b', { valid: false, problems: ['bad'] })],
          }),
      }),
    );
    webview.ready();
    await settle();
    const state = last(webview);
    expect(state.kind).toBe('ready');
    expect(state.kind === 'ready' && state.experiments.map((e) => [e.id, e.state])).toEqual([
      ['a', 'running'],
      ['b', 'invalid'],
    ]);
    const failing = setup(
      experimentsPort({
        list: () => Promise.resolve({ entries: [], error: 'acadus-exp is not installed' }),
      }),
    );
    failing.webview.ready();
    await settle();
    expect(last(failing.webview)).toMatchObject({
      kind: 'ready',
      error: 'acadus-exp is not installed',
    });
  });

  it('loads the status, then the comparison, and formats both', async () => {
    const status = {
      experimentId: 'a',
      state: 'running',
      driverAlive: false,
      driverPid: null,
      stopped: null,
      target: 'local',
      counts: counts(),
      warnings: [],
      runs: [],
    } as unknown as ExperimentStatus;
    const compare = vi.fn(() =>
      Promise.resolve({
        comparison: {
          experimentId: 'a',
          producer: null,
          commit: null,
          metrics: ['acc'],
          warnings: [],
          configurations: [],
        },
      }),
    );
    const { webview } = setup(
      experimentsPort({
        list: () => Promise.resolve({ entries: [entry('a')] }),
        status: () => Promise.resolve({ status }),
        compare,
      }),
    );
    const answer = await webview.request(1, 'loadDetail', { id: 'a' });
    expect(answer).toMatchObject({
      ok: true,
      result: {
        experimentId: 'a',
        summary: expect.stringContaining('running: 4/8 runs ended') as string,
        invalid: false,
      },
    });
    expect(compare).toHaveBeenCalledOnce();
  });

  it('does not ask for the comparison when the status failed, and shows the error line', async () => {
    const compare = vi.fn();
    const { webview } = setup(
      experimentsPort({
        list: () => Promise.resolve({ entries: [entry('a')] }),
        status: () => Promise.resolve({ error: 'status failed' }),
        compare,
      }),
    );
    const answer = await webview.request(1, 'loadDetail', { id: 'a' });
    expect(answer).toMatchObject({ result: { summary: 'status failed' } });
    expect(compare).not.toHaveBeenCalled();
  });

  it('shows an invalid experiment with its problems and empty tables, without asking for the status', async () => {
    const status = vi.fn();
    const { webview } = setup(
      experimentsPort({
        list: () =>
          Promise.resolve({
            entries: [entry('bad', { valid: false, problems: ['no producer', 'bad seed'] })],
          }),
        status,
      }),
    );
    const answer = await webview.request(1, 'loadDetail', { id: 'bad' });
    expect(answer).toMatchObject({
      result: {
        summary: 'Invalid experiment: no producer; bad seed',
        invalid: true,
        runs: [],
        comparison: [],
      },
    });
    expect(status).not.toHaveBeenCalled();
  });

  it('reloads on experimentsChanged, on runsChanged only while one is running, and on the watcher', async () => {
    let running = true;
    const { project, webview, fireWatcher } = setup(
      experimentsPort({
        list: () =>
          Promise.resolve({ entries: [entry('a', { state: running ? 'running' : 'complete' })] }),
      }),
    );
    webview.ready();
    await settle();
    const bus = project.workspace.platform.events;
    const count = () => webview.events('state').length;
    expect(count()).toBe(1);
    bus.emit('runsChanged');
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(count()).toBe(2);
    bus.emit('experimentsChanged', {});
    bus.emit('experimentsChanged', { experimentId: 'a' });
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(count()).toBe(3);
    running = false;
    fireWatcher();
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(count()).toBe(4);
    bus.emit('runsChanged');
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(count()).toBe(4);
  });

  it('refreshes when the runner setting changes', async () => {
    const { project, webview } = setup(experimentsPort());
    webview.ready();
    await settle();
    await project.workspace.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(webview.events('state')).toHaveLength(2);
  });
});

describe('preselectTarget', () => {
  const target = (name: string, over: Partial<ExpTarget> = {}): ExpTarget => ({
    name,
    valid: true,
    isDefault: false,
    host: 'local',
    scheduler: 'direct',
    env: 'venv',
    problems: [],
    implicit: false,
    ...over,
  });
  const list = [
    target('a'),
    target('b', { isDefault: true }),
    target('c'),
    target('bad', { valid: false }),
  ];

  it('prefers the last target, then the producer target, then the default', () => {
    expect(preselectTarget(list, 'b', 'c', 'a')?.name).toBe('c');
    expect(preselectTarget(list, 'b', undefined, 'a')?.name).toBe('a');
    expect(preselectTarget(list, 'c', undefined, undefined)?.name).toBe('c');
    expect(preselectTarget(list, null, undefined, undefined)?.name).toBe('b');
  });

  it('skips a target that is invalid or gone', () => {
    expect(preselectTarget(list, null, 'bad', 'gone')?.name).toBe('b');
    expect(preselectTarget([target('x')], null, undefined, undefined)?.name).toBe('x');
    expect(preselectTarget([], null, undefined, undefined)).toBeUndefined();
  });
});

describe('zotero model', () => {
  it('reads the title of a BibTeX entry, dropping braces and collapsing blanks', () => {
    expect(
      titleOfEntry('@article{k,\n  title = {Attention {Is} All\n  You Need},\n  year = 2017\n}\n'),
    ).toBe('Attention Is All You Need');
    expect(titleOfEntry('@misc{k,\n  title = "A quoted title",\n}\n')).toBe('A quoted title');
    expect(titleOfEntry('@misc{k,\n  year = 2017\n}\n')).toBe('');
    expect(titleOfEntry('')).toBe('');
  });

  it('sorts tracked references by cite key and marks conflicts and group libraries', () => {
    const rows = trackedRows(
      [
        {
          zoteroKey: 'Z2',
          citeKey: 'zed2020',
          lastSyncedEntryText: '@a{x,\n title={Z},\n}\n',
          libraryIsGroup: true,
          libraryName: 'Lab',
        },
        { zoteroKey: 'A1', citeKey: 'alpha2019', lastSyncedEntryText: '@a{x,\n title={A},\n}\n' },
        {
          zoteroKey: 'M3',
          citeKey: 'mid2021',
          lastSyncedEntryText: '@a{x,\n title={M},\n}\n',
          libraryIsGroup: false,
          libraryName: 'My Library',
        },
      ],
      [
        { citeKey: 'zed2020', kind: 'DELETED_EXTERNALLY', trackedText: '', currentText: null },
        { citeKey: 'alpha2019', kind: 'MODIFIED_EXTERNALLY', trackedText: '', currentText: 'x' },
      ],
    );
    expect(rows.map((r) => [r.citeKey, r.status, r.libraryName, r.title])).toEqual([
      ['alpha2019', 'modified', '', 'A'],
      ['mid2021', 'ok', '', 'M'],
      ['zed2020', 'deleted', 'Lab', 'Z'],
    ]);
  });

  it('round-trips an item through the view row', () => {
    const item = {
      key: 'K',
      itemType: 'book',
      title: 'T',
      creatorSummary: 'Smith',
      date: '2020-05-01',
      doi: '10.1/x',
      library: { id: '7', name: 'Lab', isGroup: true },
    };
    expect(fromZItem(toZItem(item))).toEqual(item);
  });

  it('writes the status after adding, with the missing-bibliography note only when something was added', () => {
    const ok = { success: true, message: 'Added smith2020.', needsConflictResolution: false };
    const bad = { success: false, message: 'Key taken.', needsConflictResolution: false };
    expect(addStatus([ok], true)).toBe('Added smith2020.');
    expect(addStatus([ok, ok, ok], true)).toBe('3 references added.');
    expect(addStatus([ok, ok, bad], true)).toBe('2 added, 1 not added.');
    expect(addStatus([ok], false)).toBe(
      'Added smith2020. The manuscript has no \\bibliography{} or \\addbibresource{} for it yet.',
    );
    expect(addStatus([bad], false)).toBe('Key taken.');
    expect(addStatus([bad, bad], false)).toBe('0 added, 2 not added.');
  });
});

describe('ZoteroController', () => {
  const library = { id: '0', name: 'My Library', isGroup: false };
  const item = {
    key: 'K1',
    itemType: 'book',
    title: 'Deep Learning',
    creatorSummary: 'Goodfellow et al.',
    date: '2016',
    doi: '',
    library,
  };

  function setup(
    zotero: Partial<ViewPorts['zotero']>,
    bibliography: Partial<ViewPorts['bibliography']> = {},
  ) {
    const project = testProject({
      ports: {
        zotero: { ...testProject().ports.zotero, ...zotero },
        bibliography: { ...testProject().ports.bibliography, ...bibliography },
      },
    });
    const webview = new FakeWebview();
    const reloads: ((scope: 'all' | 'tracked') => void)[] = [];
    new ZoteroController(webview, testEnvironment(), {
      hub: project.hub,
      onReload: (listener) => {
        reloads.push(listener);
        return { dispose: () => undefined };
      },
      onFocusSearch: () => ({ dispose: () => undefined }),
    }).start();
    return {
      project,
      webview,
      reload: (scope: 'all' | 'tracked') => reloads.forEach((l) => l(scope)),
    };
  }

  it('answers unreachable without asking for libraries', async () => {
    const libraries = vi.fn(() => Promise.resolve([library]));
    const { webview } = setup({
      testConnection: () => Promise.resolve({ connected: false, detail: 'Could not reach Zotero' }),
      libraries,
    });
    expect(await webview.request(1, 'loadLibraries')).toMatchObject({
      ok: true,
      result: { connected: false, detail: 'Could not reach Zotero', libraries: [] },
    });
    expect(libraries).not.toHaveBeenCalled();
  });

  it('lists the libraries, collections and the items of a collection', async () => {
    const { webview } = setup({
      testConnection: () => Promise.resolve({ connected: true, detail: 'ok' }),
      libraries: () => Promise.resolve([library]),
      collections: () => Promise.resolve([{ key: 'C', name: 'ML', parentKey: null, library }]),
      collectionItems: (_lib, collection) =>
        Promise.resolve({
          items: [item],
          truncated: true,
          error: collection.key === 'C' ? null : 'x',
        }),
    });
    expect(await webview.request(1, 'loadLibraries')).toMatchObject({
      result: { connected: true, libraries: [library] },
    });
    expect(await webview.request(2, 'loadCollections', { library })).toMatchObject({
      result: [{ key: 'C', name: 'ML', parentKey: null, libraryId: '0' }],
    });
    const items = await webview.request(3, 'loadItems', {
      library,
      collection: { key: 'C', name: 'ML', parentKey: null, libraryId: '0' },
    });
    expect(items).toMatchObject({
      result: {
        truncated: true,
        items: [
          {
            key: 'K1',
            title: 'Deep Learning',
            libraryId: '0',
            libraryName: 'My Library',
            libraryIsGroup: false,
          },
        ],
      },
    });
  });

  it('searches and passes an error through', async () => {
    const search = vi.fn((_lib: unknown, query: string) =>
      Promise.resolve(
        query === 'bert' ? { items: [item] } : { items: [], error: 'Search failed: offline' },
      ),
    );
    const { webview } = setup({ search });
    expect(await webview.request(1, 'search', { library, query: 'bert' })).toMatchObject({
      result: { items: [{ key: 'K1' }] },
    });
    expect(await webview.request(2, 'search', { library, query: 'x' })).toMatchObject({
      result: { items: [], error: 'Search failed: offline' },
    });
  });

  it('lists the tracked references with the file name and the number of conflicts', async () => {
    const { webview } = setup(
      {},
      {
        tracked: () =>
          Promise.resolve([
            {
              zoteroKey: 'K1',
              citeKey: 'good2016',
              lastSyncedEntryText: '@book{good2016,\n title={Deep Learning},\n}\n',
            },
          ]),
        conflicts: () =>
          Promise.resolve([
            { citeKey: 'good2016', kind: 'MODIFIED_EXTERNALLY', trackedText: '', currentText: '' },
          ]),
        bibName: () => Promise.resolve('references.bib'),
      },
    );
    const answer = await webview.request(1, 'loadTracked');
    expect((answer?.['result'] as ZTrackedList).bibName).toBe('references.bib');
    expect((answer?.['result'] as ZTrackedList).conflictCount).toBe(1);
    expect((answer?.['result'] as ZTrackedList).entries[0]).toMatchObject({
      citeKey: 'good2016',
      status: 'modified',
      title: 'Deep Learning',
    });
  });

  it('names the file the bib file when none is declared', async () => {
    const { webview } = setup({}, { bibName: () => Promise.resolve(undefined) });
    const answer = await webview.request(1, 'loadTracked');
    expect((answer?.['result'] as ZTrackedList).bibName).toBe('the .bib file');
  });

  it('tells the page to reload when refresh is pressed, and the tracked list when the project refreshes', async () => {
    const { project, webview, reload } = setup({});
    webview.ready();
    reload('all');
    reload('tracked');
    await settle();
    expect(webview.events('reload')).toEqual([{ scope: 'all' }, { scope: 'tracked' }]);
    project.fireSnapshot();
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(webview.events('reload').at(-1)).toEqual({ scope: 'tracked' });
  });
});
