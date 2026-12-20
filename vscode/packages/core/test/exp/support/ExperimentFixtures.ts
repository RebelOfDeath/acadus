/**
 * Scenario files for the fake acadus-exp's `experiment` commands (see the header of the script). Port of the plugin's
 * `ExperimentFixtures`. Every function returns a JSON-ready object; `FakeAcadusExp.experiment` writes it.
 */

export const IDEA = 'idea-trust-calibration-probe-k3x5q2';
export const TESTS = [{ idea: IDEA, version: 2 }];

type Json = Record<string, unknown>;

function counts(
  planned: number,
  parts: {
    pending?: number;
    queued?: number;
    running?: number;
    finished?: number;
    failed?: number;
    cancelled?: number;
    lost?: number;
  } = {},
): Json {
  return {
    planned,
    pending: parts.pending ?? 0,
    queued: parts.queued ?? 0,
    running: parts.running ?? 0,
    finished: parts.finished ?? 0,
    failed: parts.failed ?? 0,
    cancelled: parts.cancelled ?? 0,
    lost: parts.lost ?? 0,
  };
}

function run(
  index: number,
  configuration: string,
  params: Json,
  seed: number,
  runId: string | null,
  state: string,
  extra: Json = {},
): Json {
  return {
    index,
    configuration,
    params,
    seed,
    ...(runId !== null ? { run_id: runId } : {}),
    state,
    reused: false,
    ...extra,
  };
}

export const C1 = 'depth=2,lr=0.1';
export const C2 = 'depth=4,lr=0.1';
export const P1 = { depth: 2, lr: 0.1 };
export const P2 = { depth: 4, lr: 0.1 };

/** Two configurations, two seeds each, all finished. */
export const completeRuns: Json[] = [
  run(0, C1, P1, 0, 'train-a0', 'finished'),
  run(1, C1, P1, 1, 'train-a1', 'finished'),
  run(2, C2, P2, 0, 'train-b0', 'finished'),
  run(3, C2, P2, 1, 'train-b1', 'finished'),
];

function status(
  state: string,
  countsValue: Json,
  runs: Json[],
  options: { driverAlive?: boolean; stopped?: string } = {},
): Json {
  const driverAlive = options.driverAlive ?? false;
  return {
    state,
    driver: { alive: driverAlive, pid: driverAlive ? 4242 : null },
    stopped: options.stopped ?? null,
    target: 'local',
    commit: 'c0ffee',
    concurrency: 1,
    budget: { max_runs: 10, max_hours: 2.5 },
    tests: TESTS,
    started_at: '2026-10-31T12:00:00.000Z',
    ended_at: driverAlive ? null : '2026-10-31T12:05:00.000Z',
    counts: countsValue,
    runs,
  };
}

export const completeStatus = status('complete', counts(4, { finished: 4 }), completeRuns);

export const compare: Json = {
  metrics: ['acc'],
  configurations: [
    {
      index: 0,
      id: 'depth_2_lr_0_1',
      key: C1,
      params: P1,
      runs: counts(2, { finished: 2 }),
      run_ids: ['train-a0', 'train-a1'],
      metrics: {
        acc: {
          n: 2,
          mean: 0.615,
          std: 0.0070710678,
          min: 0.61,
          max: 0.62,
          run_ids: ['train-a0', 'train-a1'],
        },
      },
    },
    {
      index: 1,
      id: 'depth_4_lr_0_1',
      key: C2,
      params: P2,
      runs: counts(2, { finished: 1, failed: 1 }),
      run_ids: ['train-b0'],
      metrics: {
        acc: { n: 1, mean: 0.715, std: null, min: 0.715, max: 0.715, run_ids: ['train-b0'] },
      },
    },
  ],
};

/** A comparison where nothing finished: every configuration has no metric values. */
export const compareNothingFinished: Json = {
  metrics: ['acc'],
  configurations: [
    {
      index: 0,
      id: 'depth_2_lr_0_1',
      key: C1,
      params: P1,
      runs: counts(2, { failed: 2 }),
      run_ids: [],
      metrics: {
        acc: { n: 0, mean: null, std: null, min: null, max: null, run_ids: [] },
      },
    },
  ],
};

/** `aggregate.json` of `runIds` for the first configuration; the second is the same as in {@link compare}. */
export function aggregateFile(runIds: string[], mean: number, commit = 'c0ffee'): Json {
  return {
    format: 'acadus-aggregate/1',
    experiment_id: 'sweep',
    producer: 'train',
    commit,
    target: 'local',
    tests: TESTS,
    seeds: [0, 1],
    metrics: ['acc'],
    configurations: [
      {
        id: 'depth_2_lr_0_1',
        key: C1,
        params: P1,
        runs: counts(runIds.length, { finished: runIds.length }),
        run_ids: runIds,
        metrics: {
          acc: { n: runIds.length, mean, std: 0.01, min: 0.6, max: 0.63, run_ids: runIds },
        },
      },
      {
        id: 'depth_4_lr_0_1',
        key: C2,
        params: P2,
        runs: counts(1, { finished: 1 }),
        run_ids: ['train-b0'],
        metrics: {
          acc: { n: 1, mean: 0.715, std: null, min: 0.715, max: 0.715, run_ids: ['train-b0'] },
        },
      },
    ],
    by_id: {
      depth_2_lr_0_1: { acc: { n: runIds.length, mean, std: 0.01, min: 0.6, max: 0.63 } },
      depth_4_lr_0_1: { acc: { n: 1, mean: 0.715, std: null, min: 0.715, max: 0.715 } },
    },
  };
}

/** Finished, two configurations, with a comparison and an aggregate to write. */
export function complete(): Json {
  return {
    producer: 'train',
    tests: TESTS,
    statuses: [completeStatus],
    compare,
    aggregate_file: aggregateFile(['train-a0', 'train-a1'], 0.615),
  };
}

/** Running for two polls (one run in progress, one pending), then complete. */
export function running(): Json {
  return {
    producer: 'train',
    tests: TESTS,
    statuses: [
      status(
        'running',
        counts(4, { pending: 2, running: 1, finished: 1 }),
        [
          run(0, C1, P1, 0, 'train-a0', 'finished'),
          run(1, C1, P1, 1, 'train-a1', 'running'),
          run(2, C2, P2, 0, null, 'pending'),
          run(3, C2, P2, 1, null, 'pending'),
        ],
        { driverAlive: true },
      ),
      status(
        'running',
        counts(4, { pending: 1, running: 1, finished: 2 }),
        [
          ...completeRuns.slice(0, 2),
          run(2, C2, P2, 0, 'train-b0', 'running'),
          run(3, C2, P2, 1, null, 'pending'),
        ],
        { driverAlive: true },
      ),
      completeStatus,
    ],
    compare,
  };
}

/** Ended with one failed and one cancelled run. */
export function incompleteWithFailures(): Json {
  return {
    producer: 'train',
    tests: TESTS,
    statuses: [
      status(
        'incomplete',
        counts(4, { finished: 2, failed: 1, cancelled: 1 }),
        [
          run(0, C1, P1, 0, 'train-a0', 'finished'),
          run(1, C1, P1, 1, 'train-a1', 'finished'),
          run(2, C2, P2, 0, 'train-b0', 'failed'),
          run(3, C2, P2, 1, null, 'cancelled', { error: 'cancelled before it started' }),
        ],
        { stopped: 'cancelled' },
      ),
    ],
    compare,
  };
}

/** Slurm: queued tasks of a job array, one pending with a reason. */
export function slurm(): Json {
  return {
    producer: 'train',
    tests: TESTS,
    statuses: [
      status(
        'running',
        counts(2, { queued: 1, running: 1 }),
        [
          run(0, C1, P1, 0, 'train-a0', 'running', {
            job_id: '4711_0',
            scheduler_state: 'RUNNING',
          }),
          run(1, C1, P1, 1, 'train-a1', 'queued', {
            job_id: '4711_1',
            scheduler_state: 'PENDING',
            scheduler_detail: 'Priority',
          }),
        ],
        { driverAlive: true },
      ),
    ],
  };
}

/** The driver died: the state says so, nothing is alive. */
export function driverLost(): Json {
  return {
    producer: 'train',
    tests: TESTS,
    statuses: [
      status(
        'incomplete',
        counts(4, { finished: 1, running: 1, pending: 2 }),
        [run(0, C1, P1, 0, 'train-a0', 'finished'), run(1, C1, P1, 1, 'train-a1', 'running')],
        { stopped: 'driver-lost' },
      ),
    ],
  };
}

/** A file with problems: it lists but does not run. */
export function invalid(): Json {
  return {
    valid: false,
    problems: [
      {
        severity: 'error',
        message: "'params.grid.depth[1]': parameter 'depth': 'x' is not a valid int",
        field: 'params.grid.depth[1]',
      },
    ],
    statuses: [],
  };
}
