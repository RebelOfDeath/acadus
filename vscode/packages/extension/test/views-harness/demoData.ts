import type {
  ConfigurationSummary,
  ExperimentComparison,
  ExperimentEntry,
  ExperimentStatus,
  ExpCounts,
  ProvenanceGraph,
  StaleStatus,
  TrackedReference,
  BibConflict,
  ZoteroCollection,
  ZoteroItem,
  ZoteroLibrary,
} from '@acadus/core';

/**
 * Data for the views harness: a small version of the iris-classification example, and Experiments and Zotero
 * data that no machine of the tests has. The graph and staleness are fixed so tests can name what they expect;
 * the bindings are found in the real manuscript so that opening one lands on a real line.
 */

/**
 * The graph for a manuscript: every id it binds is declared (the ids of `eda_` and `fig_pairplot` by the producer
 * `eda`, the others by `train`), plus one binding to an id that no producer declares.
 */
export function demoGraph(manuscript: string): ProvenanceGraph {
  const bindings: ProvenanceGraph['bindings'] = [];
  const kinds = new Map<string, 'figure' | 'value'>();
  const add = (id: string, kind: 'figure' | 'value', index: number, length: number) => {
    kinds.set(id, kind);
    bindings.push({
      artifactId: id,
      manuscriptPath: 'paper/main.tex',
      startOffset: index,
      endOffset: index + length,
      kind,
    });
  };
  for (const match of manuscript.matchAll(/\\acadusvalue\{([A-Za-z0-9_]+)\}/g)) {
    add(match[1] as string, 'value', match.index, match[0].length);
  }
  for (const match of manuscript.matchAll(/% acadus:figure id=([A-Za-z0-9_]+)/g)) {
    add(match[1] as string, 'figure', match.index, match[0].length);
  }
  const artifact = (id: string): ProvenanceGraph['producers'][number]['artifacts'][number] =>
    kinds.get(id) === 'figure'
      ? { id, kind: 'figure', path: `figures/${id}.pdf` }
      : {
          id,
          kind: 'value',
          path: id.startsWith('eda_') ? 'results/eda_summary.json' : 'results/metrics.json',
          selector: `$.${id}`,
        };
  const ids = [...kinds.keys()];
  const mine = (id: string) => id.startsWith('eda_') || id === 'fig_pairplot';
  // A binding to an id the manifest does not declare, at the start of the document body.
  const body = manuscript.indexOf('\\begin{document}');
  bindings.push({
    artifactId: 'ghost',
    manuscriptPath: 'paper/main.tex',
    startOffset: Math.max(0, body),
    endOffset: Math.max(0, body) + 16,
    kind: 'value',
  });
  return {
    producers: [
      {
        id: 'eda',
        script: 'scripts/eda.py',
        interpreter: 'project',
        inputs: ['data/iris.csv'],
        artifacts: ids.filter(mine).map(artifact),
        args: [],
        env: {},
        tests: [],
      },
      {
        id: 'train',
        script: 'scripts/train.py',
        interpreter: 'project',
        inputs: ['data/iris.csv', 'scripts/train.py'],
        artifacts: ids.filter((id) => !mine(id)).map(artifact),
        args: [],
        env: {},
        tests: [],
      },
    ],
    bindings,
    fingerprints: {},
  };
}

export const DEMO_STALE: StaleStatus[] = [
  { artifactId: 'acc', reason: 'INPUT_CHANGED' },
  { artifactId: 'fig_loss', reason: 'OUTPUT_MISSING' },
  { artifactId: 'f1', reason: 'OUTPUT_DRIFTED' },
];

const counts = (over: Partial<ExpCounts>): ExpCounts => ({
  planned: 0,
  pending: 0,
  queued: 0,
  running: 0,
  finished: 0,
  failed: 0,
  cancelled: 0,
  lost: 0,
  ...over,
});

export const DEMO_EXPERIMENTS: ExperimentEntry[] = [
  {
    id: 'lr-sweep',
    path: '.acadus/experiments/lr-sweep.yaml',
    valid: true,
    problems: [],
    producer: 'train',
    target: 'local',
    description: null,
    tests: [{ idea: 'cyclical-lr', version: 2, kb: null }],
    planned: 12,
    state: 'running',
    counts: counts({ planned: 12, finished: 4, failed: 1, running: 2, queued: 3, pending: 2 }),
    stopped: null,
  },
  {
    id: 'depth-ablation',
    path: '.acadus/experiments/depth-ablation.yaml',
    valid: true,
    problems: [],
    producer: 'train',
    target: null,
    description: null,
    tests: [],
    planned: 8,
    state: 'complete',
    counts: counts({ planned: 8, finished: 8 }),
    stopped: null,
  },
  {
    id: 'warmup',
    path: '.acadus/experiments/warmup.yaml',
    valid: true,
    problems: [],
    producer: 'train',
    target: null,
    description: null,
    tests: [],
    planned: 6,
    state: 'not-started',
    counts: counts({ planned: 6, pending: 6 }),
    stopped: null,
  },
  {
    id: 'broken',
    path: '.acadus/experiments/broken.yaml',
    valid: false,
    problems: ['producer train has no parameter named depth'],
    producer: null,
    target: null,
    description: null,
    tests: [],
    planned: null,
    state: null,
    counts: null,
    stopped: null,
  },
];

export const DEMO_STATUS: ExperimentStatus = {
  experimentId: 'lr-sweep',
  producer: 'train',
  state: 'running',
  driverAlive: true,
  driverPid: 4711,
  stopped: null,
  target: 'local',
  commit: null,
  concurrency: 2,
  budgetMaxRuns: null,
  budgetMaxHours: null,
  tests: [{ idea: 'cyclical-lr', version: 2, kb: null }],
  startedAt: null,
  endedAt: null,
  counts: counts({ planned: 12, finished: 4, failed: 1, running: 2, queued: 3, pending: 2 }),
  warnings: [],
  runs: [
    {
      index: 0,
      configuration: 'lr=0.01',
      params: { lr: 0.01 },
      seed: 1,
      runId: 'train-0001',
      state: 'finished',
      reused: false,
      error: null,
      jobId: null,
      schedulerState: null,
      schedulerDetail: null,
    },
    {
      index: 1,
      configuration: 'lr=0.01',
      params: { lr: 0.01 },
      seed: 2,
      runId: 'train-0002',
      state: 'finished',
      reused: true,
      error: null,
      jobId: null,
      schedulerState: null,
      schedulerDetail: null,
    },
    {
      index: 2,
      configuration: 'lr=0.1',
      params: { lr: 0.1 },
      seed: 1,
      runId: 'train-0003',
      state: 'failed',
      reused: false,
      error: null,
      jobId: null,
      schedulerState: null,
      schedulerDetail: null,
    },
    {
      index: 3,
      configuration: 'lr=0.1',
      params: { lr: 0.1 },
      seed: 2,
      runId: 'train-0004',
      state: 'running',
      reused: false,
      error: null,
      jobId: '812',
      schedulerState: 'RUNNING',
      schedulerDetail: null,
    },
    {
      index: 4,
      configuration: 'lr=1',
      params: { lr: 1 },
      seed: 1,
      runId: 'train-0005',
      state: 'queued',
      reused: false,
      error: null,
      jobId: '813',
      schedulerState: 'PENDING',
      schedulerDetail: 'Priority',
    },
    {
      index: 5,
      configuration: 'lr=1',
      params: { lr: 1 },
      seed: 2,
      runId: null,
      state: 'pending',
      reused: false,
      error: null,
      jobId: null,
      schedulerState: null,
      schedulerDetail: null,
    },
  ],
};

const config = (
  id: string,
  finished: number,
  failed: number,
  stats: Record<string, { n: number; mean: number; std: number | null; min: number; max: number }>,
): ConfigurationSummary => ({
  index: 0,
  id,
  key: id,
  params: null,
  runs: counts({ planned: 4, finished, failed }),
  runIds: [],
  metrics: Object.fromEntries(
    Object.entries(stats).map(([metric, s]) => [metric, { ...s, runIds: [] }]),
  ),
});

export const DEMO_COMPARISON: ExperimentComparison = {
  experimentId: 'lr-sweep',
  producer: 'train',
  commit: null,
  metrics: ['accuracy', 'loss'],
  warnings: [],
  configurations: [
    config('lr=0.01', 4, 0, {
      accuracy: { n: 4, mean: 0.9333333, std: 0.0136, min: 0.9167, max: 0.95 },
      loss: { n: 4, mean: 0.1893, std: 0.0071, min: 0.18, max: 0.2 },
    }),
    config('lr=0.1', 1, 1, {
      accuracy: { n: 1, mean: 0.8667, std: null, min: 0.8667, max: 0.8667 },
      loss: { n: 1, mean: 0.4201, std: null, min: 0.4201, max: 0.4201 },
    }),
    config('lr=1', 0, 2, {}),
  ],
};

export const DEMO_LIBRARIES: ZoteroLibrary[] = [
  { id: '0', name: 'My Library', isGroup: false },
  { id: '77', name: 'Lab Reading Group', isGroup: true },
];

export const DEMO_COLLECTIONS: ZoteroCollection[] = [
  { key: 'OPT', name: 'Optimizers', parentKey: null, library: DEMO_LIBRARIES[0] as ZoteroLibrary },
  {
    key: 'TUN',
    name: 'Hyperparameter tuning',
    parentKey: 'OPT',
    library: DEMO_LIBRARIES[0] as ZoteroLibrary,
  },
  { key: 'DAT', name: 'Datasets', parentKey: null, library: DEMO_LIBRARIES[0] as ZoteroLibrary },
  { key: 'GRP', name: 'To read', parentKey: null, library: DEMO_LIBRARIES[1] as ZoteroLibrary },
];

const personal = DEMO_LIBRARIES[0] as ZoteroLibrary;
export const DEMO_ITEMS: ZoteroItem[] = [
  {
    key: 'ADAM',
    itemType: 'journalArticle',
    title: 'Adam: A Method for Stochastic Optimization',
    creatorSummary: 'Kingma and Ba',
    date: '2014-12-22',
    doi: '10.48550/arXiv.1412.6980',
    library: personal,
  },
  {
    key: 'ADAMW',
    itemType: 'journalArticle',
    title: 'Decoupled Weight Decay Regularization',
    creatorSummary: 'Loshchilov and Hutter',
    date: '2017-11-14',
    doi: '10.48550/arXiv.1711.05101',
    library: personal,
  },
  {
    key: 'CLR',
    itemType: 'conferencePaper',
    title: 'Cyclical Learning Rates for Training Neural Networks',
    creatorSummary: 'Smith',
    date: '2015-06-03',
    doi: '',
    library: personal,
  },
  {
    key: 'HYPERBAND',
    itemType: 'journalArticle',
    title: 'Hyperband: A Novel Bandit-Based Approach to Hyperparameter Optimization',
    creatorSummary: 'Li et al.',
    date: '2016-03-21',
    doi: '',
    library: personal,
  },
  {
    key: 'FISHER',
    itemType: 'dataset',
    title: 'The Iris data set',
    creatorSummary: 'Fisher',
    date: '1936',
    doi: '',
    library: personal,
  },
  {
    key: 'PYTORCH',
    itemType: 'computerProgram',
    title: 'PyTorch',
    creatorSummary: '',
    date: '',
    doi: '',
    library: personal,
  },
];

export const DEMO_TRACKED: TrackedReference[] = [
  {
    zoteroKey: 'ADAM',
    citeKey: 'kingma2014adam',
    lastSyncedEntryText:
      '@article{kingma2014adam,\n  title = {Adam: A Method for Stochastic Optimization},\n  year = {2014}\n}\n',
  },
  {
    zoteroKey: 'FISHER',
    citeKey: 'fisher1936use',
    lastSyncedEntryText:
      '@article{fisher1936use,\n  title = {The Use of Multiple Measurements in Taxonomic Problems},\n  year = {1936}\n}\n',
  },
  {
    zoteroKey: 'CLR',
    citeKey: 'smith2015cyclical',
    lastSyncedEntryText:
      '@inproceedings{smith2015cyclical,\n  title = {Cyclical Learning Rates for Training Neural Networks},\n  year = {2015}\n}\n',
  },
];

export const DEMO_CONFLICTS: BibConflict[] = [
  { citeKey: 'fisher1936use', kind: 'MODIFIED_EXTERNALLY', trackedText: '', currentText: '' },
  { citeKey: 'smith2015cyclical', kind: 'DELETED_EXTERNALLY', trackedText: '', currentText: null },
];
