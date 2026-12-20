import {
  ExperimentFormat,
  type ConfigurationSummary,
  type ExperimentComparison,
  type ExperimentEntry,
  type ExperimentRun,
  type ExpCounts,
} from '@acadus/core';
import type {
  CompareRow,
  ExperimentDetail,
  ExperimentRow,
  ExperimentRunRow,
} from '@acadus/webview-ui/views/experiments/protocol';

/**
 * The rows and texts of the Experiments view. The number and text formatting is C5's `ExperimentFormat` (it follows
 * the Java `BigDecimal` rules, decision L9); this file maps experiments to the rows of the tables.
 */

export const formatNumber = ExperimentFormat.number;
export const formatMeanStd = ExperimentFormat.meanStd;

export const endedOf = (c: ExpCounts): number => c.finished + c.failed + c.cancelled + c.lost;
export const activeOf = (c: ExpCounts): number => c.queued + c.running;

export const formatProgress = ExperimentFormat.progress;

export const formatProblems = ExperimentFormat.problemText;

export const formatParams = ExperimentFormat.params;

export function ideaText(entry: Pick<ExperimentEntry, 'tests'>): string {
  return entry.tests.map((t) => `${t.idea}@${t.version}`).join(', ');
}

/** The row of the list for an entry. */
export function experimentRow(entry: ExperimentEntry): ExperimentRow {
  const counts = entry.counts;
  const active = counts ? activeOf(counts) : 0;
  const first = entry.tests[0];
  return {
    id: entry.id,
    producer: entry.producer ?? '',
    idea: ideaText(entry),
    state: entry.valid ? (entry.state ?? '') : 'invalid',
    valid: entry.valid,
    progress: counts
      ? {
          ended: endedOf(counts),
          planned: counts.planned,
          finished: counts.finished,
          failed: counts.failed + counts.cancelled + counts.lost,
          active,
          cancelled: counts.cancelled,
          lost: counts.lost,
        }
      : null,
    progressText: formatProgress(counts),
    progressTitle: counts
      ? `${endedOf(counts)}/${counts.planned} ended, ${counts.failed} failed, ${counts.cancelled} cancelled, ${counts.lost} lost`
      : '',
    problems: entry.valid ? formatProblems(counts) : entry.problems.join('; '),
    canCancel: entry.valid && (entry.state === 'running' || active > 0),
    hasIdea: entry.tests.length > 0,
    firstIdea: first ? first.idea : '',
  };
}

/** The line above the run table. Kotlin: `ExperimentsPanel.summaryLine`. */
export const summaryLine = ExperimentFormat.summaryLine;

function schedulerText(run: ExperimentRun): string | null {
  if (run.schedulerState === null) return null;
  return run.schedulerDetail === null || run.schedulerDetail.trim() === ''
    ? run.schedulerState
    : `${run.schedulerState} (${run.schedulerDetail})`;
}

export function runRows(runs: readonly ExperimentRun[]): ExperimentRunRow[] {
  return runs.map((run) => ({
    index: run.index,
    configuration: formatParams(run.params) || run.configuration,
    seed: run.seed,
    state: run.state,
    runId: run.runId ?? '',
    scheduler: schedulerText(run) ?? run.error ?? '',
    reused: run.reused ? 'reused' : '',
  }));
}

/** One row per configuration and metric; a configuration with no metric gets a row so its failures show. */
export function compareRows(comparison: ExperimentComparison | undefined): CompareRow[] {
  if (!comparison) return [];
  return comparison.configurations.flatMap((config: ConfigurationSummary) => {
    const names = Object.keys(config.metrics);
    const metrics =
      names.length > 0 ? names : comparison.metrics.length > 0 ? [...comparison.metrics] : [''];
    return metrics.map((metric): CompareRow => {
      const stats = config.metrics[metric];
      return {
        key: `${config.id}\u0000${metric}`,
        configuration: config.key || config.id,
        configId: config.id,
        metric,
        meanStd: formatMeanStd(stats),
        mean: stats?.mean ?? null,
        n: stats?.n ?? 0,
        min: formatNumber(stats?.min),
        minValue: stats?.min ?? null,
        max: formatNumber(stats?.max),
        maxValue: stats?.max ?? null,
        finished: config.runs.finished,
        problems: formatProblems(config.runs),
      };
    });
  });
}

/** What the comparison table says when it has no rows. */
export function compareEmptyText(
  comparison: ExperimentComparison | undefined,
  error: string | undefined,
): string {
  if (error) return error;
  if (!comparison) return 'Nothing to compare yet';
  const anyValue = comparison.configurations.some((c) =>
    Object.values(c.metrics).some((m) => m.n > 0),
  );
  return anyValue ? 'Nothing to compare yet' : 'No finished run has produced a number yet';
}

export function invalidDetail(entry: ExperimentEntry): ExperimentDetail {
  return {
    experimentId: entry.id,
    summary: `Invalid experiment: ${entry.problems.join('; ')}`,
    invalid: true,
    runs: [],
    comparison: [],
    compareEmpty: 'Nothing to compare yet',
  };
}
