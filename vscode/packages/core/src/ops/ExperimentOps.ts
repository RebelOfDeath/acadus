import { ToolError } from '../contracts/errors';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import { ExecutionServiceKey } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import {
  type ExpAnswer,
  ExperimentFormat,
  ExperimentResultError,
  ExperimentResultRecorderKey,
  ExperimentServiceKey,
  comparisonHasNoValues,
  planSummary,
  testText,
  type RecordExperimentResultInfo,
} from '../exp';
import type {
  ConfigurationSummary,
  ExperimentComparison,
  ExperimentEntry,
  ExperimentStatus,
} from '../model/experiments';
import { requireAcadusProject, toolError } from './support';

/** Kotlin: `ExperimentInfo`. */
export interface ExperimentInfo {
  id: string;
  /** False when the experiment file has problems; they are in `problems` and the experiment cannot run. */
  valid: boolean;
  problems: string[];
  producer: string | null;
  /** The idea versions the experiment tests, as `<idea id>@<version>`. */
  tests: string[];
  /** `not-started`, `running`, `complete`, or `incomplete`; null for a file that could not be read. */
  state: string | null;
  planned: number | null;
  finished: number;
  running: number;
  pending: number;
  failed: number;
  cancelled: number;
  lost: number;
}

export interface ExperimentListInfo {
  experiments: ExperimentInfo[];
}

/** Kotlin: `ExperimentRunInfo`. */
export interface ExperimentRunInfo {
  index: number;
  configuration: string;
  seed: number | null;
  /** `pending`, `queued`, `running`, `finished`, `failed`, `cancelled`, or `lost`. */
  state: string;
  runId: string | null;
  reused: boolean;
  error: string | null;
  jobId: string | null;
  schedulerState: string | null;
  schedulerDetail: string | null;
}

/** Kotlin: `ExperimentStatusInfo`. */
export interface ExperimentStatusInfo {
  experimentId: string;
  producer: string | null;
  state: string;
  driverAlive: boolean;
  /** Why the last invocation stopped: budget-runs, budget-hours, cancelled, interrupted, start-failures, driver-lost; null while it goes on or ended normally. */
  stopped: string | null;
  target: string | null;
  commit: string | null;
  tests: string[];
  startedAt: string | null;
  endedAt: string | null;
  planned: number;
  pending: number;
  queued: number;
  running: number;
  finished: number;
  failed: number;
  cancelled: number;
  lost: number;
  runs: ExperimentRunInfo[];
  warnings: string[];
  /** What the call did, for a call that changes something (run, cancel). */
  message: string | null;
}

export interface ExperimentMetricInfo {
  metric: string;
  n: number;
  mean: number | null;
  std: number | null;
  min: number | null;
  max: number | null;
}

export interface ExperimentConfigurationInfo {
  id: string;
  key: string;
  params: string;
  finished: number;
  failed: number;
  cancelled: number;
  lost: number;
  pending: number;
  running: number;
  metrics: ExperimentMetricInfo[];
}

export interface ExperimentCompareInfo {
  experimentId: string;
  producer: string | null;
  commit: string | null;
  metrics: string[];
  configurations: ExperimentConfigurationInfo[];
  /** False when no finished run produced a number: every metric then has n 0. */
  hasValues: boolean;
  warnings: string[];
}

/** The result of `acadus_record_experiment_result` with every field of the tool's result. */
export interface RecordExperimentResultJson {
  success: boolean;
  supported: boolean;
  message: string;
  resultId: string | null;
  runs: number;
  bundlePath: string | null;
  exportFormat: string | null;
  experimentIncluded: boolean;
  attempts: string[];
  acadusKbResult: string | null;
  next: string | null;
}

function unwrap<T>(answer: ExpAnswer<T>): T {
  if (answer.ok) return answer.value;
  return toolError(answer.error || 'acadus-exp did not answer.');
}

function info(e: ExperimentEntry): ExperimentInfo {
  return {
    id: e.id,
    valid: e.valid,
    problems: e.problems,
    producer: e.producer,
    tests: e.tests.map(testText),
    state: e.state,
    planned: e.planned,
    finished: e.counts?.finished ?? 0,
    running: e.counts?.running ?? 0,
    pending: e.counts?.pending ?? 0,
    failed: e.counts?.failed ?? 0,
    cancelled: e.counts?.cancelled ?? 0,
    lost: e.counts?.lost ?? 0,
  };
}

export function statusInfo(
  s: ExperimentStatus,
  message: string | null = null,
): ExperimentStatusInfo {
  return {
    experimentId: s.experimentId,
    producer: s.producer,
    state: s.state,
    driverAlive: s.driverAlive,
    stopped: s.stopped,
    target: s.target,
    commit: s.commit,
    tests: s.tests.map(testText),
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    planned: s.counts.planned,
    pending: s.counts.pending,
    queued: s.counts.queued,
    running: s.counts.running,
    finished: s.counts.finished,
    failed: s.counts.failed,
    cancelled: s.counts.cancelled,
    lost: s.counts.lost,
    runs: s.runs.map((r) => ({
      index: r.index,
      configuration: r.configuration,
      seed: r.seed,
      state: r.state,
      runId: r.runId,
      reused: r.reused,
      error: r.error,
      jobId: r.jobId,
      schedulerState: r.schedulerState,
      schedulerDetail: r.schedulerDetail,
    })),
    warnings: s.warnings,
    message,
  };
}

function configuration(c: ConfigurationSummary): ExperimentConfigurationInfo {
  return {
    id: c.id,
    key: c.key,
    params: ExperimentFormat.params(c.params),
    finished: c.runs.finished,
    failed: c.runs.failed,
    cancelled: c.runs.cancelled,
    lost: c.runs.lost,
    pending: c.runs.pending,
    running: c.runs.running,
    metrics: Object.entries(c.metrics).map(([metric, m]) => ({
      metric,
      n: m.n,
      mean: m.mean,
      std: m.std,
      min: m.min,
      max: m.max,
    })),
  };
}

function compareInfo(c: ExperimentComparison): ExperimentCompareInfo {
  return {
    experimentId: c.experimentId,
    producer: c.producer,
    commit: c.commit,
    metrics: c.metrics,
    configurations: c.configurations.map(configuration),
    hasValues: !comparisonHasNoValues(c),
    warnings: c.warnings,
  };
}

export function recordExperimentJson(
  result: RecordExperimentResultInfo,
): RecordExperimentResultJson {
  return {
    success: result.success,
    supported: result.supported,
    message: result.message,
    resultId: result.resultId ?? null,
    runs: result.runs,
    bundlePath: result.bundlePath ?? null,
    exportFormat: result.exportFormat ?? null,
    experimentIncluded: result.experimentIncluded,
    attempts: [...result.attempts],
    acadusKbResult: result.acadusKbResult ?? null,
    next: result.next ?? null,
  };
}

/** The experiment tools over `acadus-exp experiment` (workstream C5). Kotlin: `ExperimentOps`. */
export class ExperimentOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get service() {
    return this.workspace.get(ExperimentServiceKey);
  }

  async requireAcadusExp(): Promise<void> {
    await requireAcadusProject(this.workspace);
    if (this.workspace.get(ExecutionServiceKey).runnerKind() !== 'acadus-exp') {
      toolError(
        'Experiments need the acadus-exp runner, and this project uses the built-in runner (VS Code setting acadus.runner.kind).',
      );
    }
  }

  async list(): Promise<ExperimentListInfo> {
    await this.requireAcadusExp();
    return { experiments: unwrap(await this.service.list()).map(info) };
  }

  async status(id: string): Promise<ExperimentStatusInfo> {
    await this.requireAcadusExp();
    return statusInfo(unwrap(await this.service.status(clean(id))));
  }

  async compare(id: string): Promise<ExperimentCompareInfo> {
    await this.requireAcadusExp();
    return compareInfo(unwrap(await this.service.compare(clean(id))));
  }

  /** The plan of a start, for the confirmation: refuses an unknown or invalid experiment first. */
  async runConfirmation(id: string, target: string | null, rerun: boolean): Promise<string> {
    await this.requireAcadusExp();
    const chosen = target !== null && target.trim() !== '' ? target : null;
    const plan = unwrap(await this.service.dryRun(clean(id), chosen, rerun));
    return (
      `An AI agent wants to start experiment '${clean(id)}'${chosen === null ? '' : ` on target '${chosen}'`}` +
      `${rerun ? ' (every run again)' : ''}, which runs project code: ${planSummary(plan)}`
    );
  }

  async run(id: string, target: string | null, rerun: boolean): Promise<ExperimentStatusInfo> {
    await this.requireAcadusExp();
    const chosen = target !== null && target.trim() !== '' ? target : null;
    const status = unwrap(await this.service.start(clean(id), chosen, rerun));
    return statusInfo(
      status,
      `Started the driver in the background (pid ${status.driverPid ?? 'unknown'}). acadus_experiment_status shows how it goes.`,
    );
  }

  async cancel(id: string): Promise<ExperimentStatusInfo> {
    await this.requireAcadusExp();
    return statusInfo(unwrap(await this.service.cancel(clean(id))), 'Cancelled.');
  }

  async recordConfirmation(
    id: string,
    outcome: string,
    statement: string,
    tests: string,
  ): Promise<string> {
    await this.requireAcadusExp();
    return guarded(() =>
      this.workspace
        .get(ExperimentResultRecorderKey)
        .confirmationDetails(clean(id), outcome, statement, tests),
    );
  }

  async record(
    id: string,
    outcome: string,
    statement: string,
    tests: string,
    operation: Operation = NO_OPERATION,
  ): Promise<RecordExperimentResultInfo> {
    await this.requireAcadusExp();
    return guarded(() =>
      this.workspace
        .get(ExperimentResultRecorderKey)
        .record(clean(id), outcome, statement, tests, operation),
    );
  }
}

async function guarded<T>(block: () => Promise<T>): Promise<T> {
  try {
    return await block();
  } catch (error) {
    if (error instanceof ExperimentResultError) {
      throw new ToolError(error.message || 'The experiment result could not be recorded.');
    }
    throw error;
  }
}

function clean(id: string): string {
  const trimmed = id.trim();
  if (trimmed === '') toolError('Pass the experiment id: acadus_experiments lists them.');
  return trimmed;
}
