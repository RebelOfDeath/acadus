import type { JsonObject } from './json';

/**
 * The shapes of acadus-exp's `run`, `targets` and `experiment` command output as the plugin reads
 * them. Types only: the lenient `of(json)` parsers stay with workstream C5. Kotlin:
 * `adapters/exp/ExpModels.kt` and `adapters/exp/ExperimentModels.kt`.
 */

/** A run summary as acadus-exp prints it. `raw` keeps every key. Kotlin: `ExpRunSummary`. */
export interface ExpRunSummary {
  runId: string | null;
  producerId: string | null;
  state: string | null;
  exitCode: number | null;
  target: string | null;
  jobId: string | null;
  durationMs: number | null;
  timedOut: boolean;
  cancelled: boolean;
  record: string | null;
  stdoutFile: string | null;
  stderrFile: string | null;
  reason: string | null;
  code: string | null;
  warnings: string[];
  raw: JsonObject;
}

/** One entry of `targets list`. Kotlin: `ExpTarget`. `implicit` defaults to false. */
export interface ExpTarget {
  name: string;
  valid: boolean;
  isDefault: boolean;
  host: string;
  scheduler: string;
  env: string;
  problems: string[];
  implicit: boolean;
}

/** Kotlin: `ExpTargetList`. */
export interface ExpTargetList {
  targets: ExpTarget[];
  default: string | null;
  problems: string[];
  error?: string | null;
}

/** One line of `targets check`. Kotlin: `ExpCheck`. */
export interface ExpCheck {
  check: string;
  status: string;
  message: string;
}

/** Kotlin: `ExpTargetCheck`. `error` is set when the command itself failed. */
export interface ExpTargetCheck {
  target: string;
  checks: ExpCheck[];
  failed: number;
  warnings: number;
  error?: string | null;
}

/** Run counts of an experiment or a configuration. Kotlin: `ExpCounts` (every count defaults to 0). */
export interface ExpCounts {
  planned: number;
  pending: number;
  queued: number;
  running: number;
  finished: number;
  failed: number;
  cancelled: number;
  lost: number;
}

/** An idea version an experiment tests. Kotlin: `ExpTest`. */
export interface ExpTest {
  idea: string;
  version: number;
  kb: string | null;
}

/** One entry of `experiment list`. Kotlin: `ExperimentEntry`. */
export interface ExperimentEntry {
  id: string;
  path: string | null;
  valid: boolean;
  problems: string[];
  producer: string | null;
  target: string | null;
  description: string | null;
  tests: ExpTest[];
  planned: number | null;
  /** `not-started`, `running`, `complete`, `incomplete`, or null for a file that could not be read. */
  state: string | null;
  counts: ExpCounts | null;
  stopped: string | null;
}

/** One planned run of an experiment, as `experiment status` lists it. Kotlin: `ExperimentRun`. */
export interface ExperimentRun {
  index: number;
  configuration: string;
  params: JsonObject | null;
  seed: number | null;
  runId: string | null;
  /** `pending`, `queued`, `running`, `finished`, `failed`, `cancelled` or `lost`. */
  state: string;
  reused: boolean;
  error: string | null;
  jobId: string | null;
  schedulerState: string | null;
  schedulerDetail: string | null;
}

/** `experiment status ID`. Kotlin: `ExperimentStatus`. */
export interface ExperimentStatus {
  experimentId: string;
  producer: string | null;
  state: string;
  driverAlive: boolean;
  driverPid: number | null;
  stopped: string | null;
  target: string | null;
  commit: string | null;
  concurrency: number | null;
  budgetMaxRuns: number | null;
  budgetMaxHours: number | null;
  tests: ExpTest[];
  startedAt: string | null;
  endedAt: string | null;
  counts: ExpCounts;
  runs: ExperimentRun[];
  warnings: string[];
}

/** Statistics of one value artifact over the finished runs of one configuration. `std` is null for fewer than two runs. Kotlin: `MetricStats`. */
export interface MetricStats {
  n: number;
  mean: number | null;
  std: number | null;
  min: number | null;
  max: number | null;
  runIds: string[];
}

/** One configuration of a comparison or an aggregate. Kotlin: `ConfigurationSummary`. */
export interface ConfigurationSummary {
  index: number;
  id: string;
  key: string;
  params: JsonObject | null;
  runs: ExpCounts;
  runIds: string[];
  metrics: Record<string, MetricStats>;
}

/** `experiment compare ID`. Kotlin: `ExperimentComparison`. */
export interface ExperimentComparison {
  experimentId: string;
  producer: string | null;
  commit: string | null;
  metrics: string[];
  configurations: ConfigurationSummary[];
  warnings: string[];
}

/** `experiment run ID --dry-run`. Kotlin: `ExperimentPlan`. */
export interface ExperimentPlan {
  experimentId: string;
  target: string | null;
  commit: string | null;
  configurations: number;
  runs: number;
  toRun: number;
  skipped: number;
  deferred: number;
  warnings: string[];
}
