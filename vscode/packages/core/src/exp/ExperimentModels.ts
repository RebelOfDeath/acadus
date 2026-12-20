import type {
  ConfigurationSummary,
  ExpCounts,
  ExpTest,
  ExperimentComparison,
  ExperimentEntry,
  ExperimentPlan,
  ExperimentRun,
  ExperimentStatus,
  MetricStats,
} from '../model/experiments';
import type { JsonObject, JsonValue } from '../model/json';
import {
  getArray,
  getBool,
  getDouble,
  getInt,
  getLong,
  getObject,
  getString,
  isObject,
  primitiveText,
  textList,
} from './jsonAccess';

/**
 * The shapes of acadus-exp's `experiment` commands (`docs/agents/exp/cli.md#experiment` and `docs/agents/exp/experiments.md` of acadus-exp),
 * read with the same leniency as the run summary: a field that is absent is `null`, and an unknown field is ignored.
 * The types are in `model/experiments.ts`. Kotlin: `adapters/exp/ExperimentModels.kt`.
 */

// --- Counts ---------------------------------------------------------------------------------------

/** All counts 0. */
export function emptyCounts(): ExpCounts {
  return {
    planned: 0,
    pending: 0,
    queued: 0,
    running: 0,
    finished: 0,
    failed: 0,
    cancelled: 0,
    lost: 0,
  };
}

export function parseCounts(json: JsonObject | null | undefined): ExpCounts {
  if (json === null || json === undefined) return emptyCounts();
  return {
    planned: getInt(json, 'planned') ?? 0,
    pending: getInt(json, 'pending') ?? 0,
    queued: getInt(json, 'queued') ?? 0,
    running: getInt(json, 'running') ?? 0,
    finished: getInt(json, 'finished') ?? 0,
    failed: getInt(json, 'failed') ?? 0,
    cancelled: getInt(json, 'cancelled') ?? 0,
    lost: getInt(json, 'lost') ?? 0,
  };
}

/** Runs that ended in a way that is not `finished`. */
export function countProblems(counts: ExpCounts): number {
  return counts.failed + counts.cancelled + counts.lost;
}

/** Runs in progress: queued, or running. */
export function countActive(counts: ExpCounts): number {
  return counts.queued + counts.running;
}

/** Runs that are over, whatever way they ended. */
export function countEnded(counts: ExpCounts): number {
  return counts.finished + countProblems(counts);
}

/** Whether two counts are equal in every field. */
export function sameCounts(a: ExpCounts, b: ExpCounts): boolean {
  return (
    a.planned === b.planned &&
    a.pending === b.pending &&
    a.queued === b.queued &&
    a.running === b.running &&
    a.finished === b.finished &&
    a.failed === b.failed &&
    a.cancelled === b.cancelled &&
    a.lost === b.lost
  );
}

// --- Idea versions ----------------------------------------------------------------------------------

export function parseTests(element: JsonValue | undefined | null): ExpTest[] {
  if (!Array.isArray(element)) return [];
  return element.flatMap((entry) => {
    if (!isObject(entry)) return [];
    const idea = getString(entry, 'idea');
    const version = getInt(entry, 'version');
    if (idea === null || version === null) return [];
    return [{ idea, version, kb: getString(entry, 'kb') }];
  });
}

/** `idea@version`. Kotlin: `ExpTest.toString`. */
export function testText(test: Pick<ExpTest, 'idea' | 'version'>): string {
  return `${test.idea}@${test.version}`;
}

/** The idea versions an experiment tests, as `idea@version, ...`, or an empty text. Kotlin: `ExperimentEntry.ideaText`. */
export function ideaText(entry: Pick<ExperimentEntry, 'tests'>): string {
  return entry.tests.map(testText).join(', ');
}

// --- experiment list ----------------------------------------------------------------------------------

/** Problems come as `{severity, message, ...}` objects; a plain string is accepted too. */
export function problemTexts(element: JsonValue | undefined | null): string[] {
  if (!Array.isArray(element)) return [];
  return element.flatMap((item) => {
    const text = isObject(item) ? getString(item, 'message') : primitiveText(item);
    return text === null ? [] : [text];
  });
}

/** One entry of `experiment list`; `null` for an entry without an id. */
export function parseExperimentEntry(json: JsonObject): ExperimentEntry | null {
  const id = getString(json, 'id');
  if (id === null) return null;
  const counts = getObject(json, 'counts');
  return {
    id,
    path: getString(json, 'path'),
    valid: getBool(json, 'valid') ?? true,
    problems: problemTexts(json['problems']),
    producer: getString(json, 'producer'),
    target: getString(json, 'target'),
    description: getString(json, 'description'),
    tests: parseTests(json['tests']),
    planned: getInt(json, 'planned'),
    state: getString(json, 'state'),
    counts: counts === null ? null : parseCounts(counts),
    stopped: getString(json, 'stopped'),
  };
}

// --- experiment status ---------------------------------------------------------------------------------

/** One planned run of an experiment, as `experiment status` lists it. A missing state reads as `pending`. */
export function parseExperimentRun(json: JsonObject): ExperimentRun {
  return {
    index: getInt(json, 'index') ?? 0,
    configuration: getString(json, 'configuration') ?? '',
    params: getObject(json, 'params'),
    seed: getLong(json, 'seed'),
    runId: getString(json, 'run_id'),
    state: getString(json, 'state') ?? 'pending',
    reused: getBool(json, 'reused') ?? false,
    error: getString(json, 'error'),
    jobId: getString(json, 'job_id'),
    schedulerState: getString(json, 'scheduler_state'),
    schedulerDetail: getString(json, 'scheduler_detail'),
  };
}

/** `PENDING (Priority)` for a queued Slurm task, `RUNNING`, or the final scheduler state; `null` off a scheduler. */
export function schedulerText(
  run: Pick<ExperimentRun, 'schedulerState' | 'schedulerDetail'>,
): string | null {
  if (run.schedulerState === null) return null;
  if (run.schedulerDetail === null || run.schedulerDetail.trim() === '') return run.schedulerState;
  return `${run.schedulerState} (${run.schedulerDetail})`;
}

function objectItems(value: JsonValue | undefined | null): JsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** `experiment status ID`. */
export function parseExperimentStatus(json: JsonObject): ExperimentStatus {
  const driver = getObject(json, 'driver');
  const budget = getObject(json, 'budget');
  return {
    experimentId: getString(json, 'experiment_id') ?? '',
    producer: getString(json, 'producer'),
    state: getString(json, 'state') ?? 'not-started',
    driverAlive: getBool(driver, 'alive') ?? false,
    driverPid: getLong(driver, 'pid'),
    stopped: getString(json, 'stopped'),
    target: getString(json, 'target'),
    commit: getString(json, 'commit'),
    concurrency: getInt(json, 'concurrency'),
    budgetMaxRuns: getInt(budget, 'max_runs'),
    budgetMaxHours: getDouble(budget?.['max_hours']),
    tests: parseTests(json['tests']),
    startedAt: getString(json, 'started_at'),
    endedAt: getString(json, 'ended_at'),
    counts: parseCounts(getObject(json, 'counts')),
    runs: objectItems(json['runs']).map(parseExperimentRun),
    warnings: textList(json['warnings']),
  };
}

/**
 * True while a driver works on it, which is what the IDE keeps following. Runs a dead driver left going are not
 * followed: the next `status` finalizes them, and the view shows them with {@link isDriverLost} so that a person
 * can look or cancel.
 */
export function isInProgress(status: Pick<ExperimentStatus, 'state' | 'driverAlive'>): boolean {
  return status.state === 'running' || status.driverAlive;
}

/** `driver-lost`: the driver is gone and the runs it started may not be. */
export function isDriverLost(status: Pick<ExperimentStatus, 'stopped'>): boolean {
  return status.stopped === 'driver-lost';
}

// --- experiment compare ---------------------------------------------------------------------------------

export function parseMetricStats(json: JsonObject): MetricStats {
  return {
    n: getInt(json, 'n') ?? 0,
    mean: getDouble(json['mean']),
    std: getDouble(json['std']),
    min: getDouble(json['min']),
    max: getDouble(json['max']),
    runIds: textList(json['run_ids']),
  };
}

export function parseConfigurationSummary(
  json: JsonObject,
  fallbackIndex = 0,
): ConfigurationSummary {
  const metrics: Record<string, MetricStats> = {};
  for (const [name, value] of Object.entries(getObject(json, 'metrics') ?? {})) {
    if (isObject(value)) metrics[name] = parseMetricStats(value);
  }
  return {
    index: getInt(json, 'index') ?? fallbackIndex,
    id: getString(json, 'id') ?? '',
    key: getString(json, 'key') ?? '',
    params: getObject(json, 'params'),
    runs: parseCounts(getObject(json, 'runs')),
    runIds: textList(json['run_ids']),
    metrics,
  };
}

/** `experiment compare ID`. */
export function parseExperimentComparison(json: JsonObject): ExperimentComparison {
  const configurations = getArray(json, 'configurations') ?? [];
  return {
    experimentId: getString(json, 'experiment_id') ?? '',
    producer: getString(json, 'producer'),
    commit: getString(json, 'commit'),
    metrics: textList(json['metrics']),
    configurations: configurations.flatMap((entry, position) =>
      isObject(entry) ? [parseConfigurationSummary(entry, position)] : [],
    ),
    warnings: textList(json['warnings']),
  };
}

/** True when no configuration has a number for any metric: nothing finished that produced one. */
export function comparisonHasNoValues(
  comparison: Pick<ExperimentComparison, 'configurations'>,
): boolean {
  return comparison.configurations.every((c) =>
    Object.values(c.metrics).every((stats) => stats.n <= 0),
  );
}

// --- experiment run --dry-run ----------------------------------------------------------------------------

/** `experiment run ID --dry-run`: what a start would do. Counts come from the keys, else from the runs' `action`. */
export function parseExperimentPlan(json: JsonObject): ExperimentPlan {
  const runs = objectItems(json['runs']);
  const count = (key: 'to_run' | 'skipped' | 'deferred'): number =>
    getInt(json, key) ??
    runs.filter((r) => getString(r, 'action') === (key === 'to_run' ? 'run' : key)).length;
  const configurations = getArray(json, 'configurations');
  return {
    experimentId: getString(json, 'experiment_id') ?? '',
    target: getString(json, 'target'),
    commit: getString(json, 'commit'),
    configurations: configurations?.length ?? getInt(json, 'configurations') ?? 0,
    runs: runs.length,
    toRun: count('to_run'),
    skipped: count('skipped'),
    deferred: count('deferred'),
    warnings: textList(json['warnings']),
  };
}

/** `8 runs in 4 configurations: 6 to start, 2 already finished at this commit, 0 beyond the budget of one start.` */
export function planSummary(plan: ExperimentPlan): string {
  return (
    `${plan.runs} runs in ${plan.configurations} configurations: ${plan.toRun} to start, ` +
    `${plan.skipped} already finished at this commit, ${plan.deferred} beyond the budget of one start.`
  );
}
