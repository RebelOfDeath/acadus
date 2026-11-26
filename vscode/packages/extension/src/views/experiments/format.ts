import type {
  ConfigurationSummary,
  ExperimentComparison,
  ExperimentEntry,
  ExperimentRun,
  ExperimentStatus,
  ExpCounts,
  JsonObject,
  MetricStats,
} from '@acadus/core';
import type {
  CompareRow,
  ExperimentDetail,
  ExperimentRow,
  ExperimentRunRow,
} from '@acadus/webview-ui/views/experiments/protocol';

/**
 * Formatting of experiment numbers and texts. Kotlin: `ExperimentFormat` (adapters/exp/ExperimentModels.kt). The
 * text ends up in the paper, so `number` follows the Java `BigDecimal` rules exactly (decision L9). C5 ports the
 * same object into core (IDX-10); use that one when it lands and delete this file's copy.
 */

/** A decimal as digits and an exponent, from `value.toPrecision(4)` of the exact binary value (Java `MathContext(4)`, half up). */
function roundedDecimal(value: number): { negative: boolean; digits: string; exponent: number } {
  const [mantissa = '0', exp = '0'] = Math.abs(value).toExponential(3).split('e');
  const digits = mantissa.replace('.', '').replace(/0+$/, '') || '0';
  return { negative: value < 0, digits, exponent: Number(exp) };
}

/**
 * A number to four significant digits without trailing zeros: `0.615`, `0.007071`, `12`, `1.2E-7`. Plain notation
 * unless the exponent is below -4 or above 9, as the Kotlin code does through `BigDecimal.toString`. Empty for null.
 */
export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  if (value === 0) return '0';
  const { negative, digits, exponent } = roundedDecimal(value);
  const precision = digits.length;
  // BigDecimal scale: digits after the point, negative when the unscaled value needs trailing zeros.
  const scale = precision - 1 - exponent;
  const integerDigits = precision - scale; // exponent + 1
  const sign = negative ? '-' : '';
  const plain = (): string => {
    if (scale <= 0) return `${sign}${digits}${'0'.repeat(-scale)}`;
    if (integerDigits > 0)
      return `${sign}${digits.slice(0, integerDigits)}.${digits.slice(integerDigits)}`;
    return `${sign}0.${'0'.repeat(-integerDigits)}${digits}`;
  };
  if (integerDigits < -4 || integerDigits > 9) {
    // BigDecimal.toString: plain for a non-negative scale with an adjusted exponent of at least -6, else scientific.
    const adjusted = exponent;
    if (scale >= 0 && adjusted >= -6) return plain();
    const coefficient = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${coefficient}E${adjusted >= 0 ? '+' : ''}${adjusted}`;
  }
  return plain();
}

/** `0.615 ± 0.007071`, only the mean for one run, empty with no values. */
export function formatMeanStd(stats: MetricStats | null | undefined): string {
  if (!stats || stats.n === 0 || stats.mean === null) return '';
  if (stats.std === null) return formatNumber(stats.mean);
  return `${formatNumber(stats.mean)} ± ${formatNumber(stats.std)}`;
}

export const endedOf = (c: ExpCounts): number => c.finished + c.failed + c.cancelled + c.lost;
export const activeOf = (c: ExpCounts): number => c.queued + c.running;

/** `3/8`: runs that ended over runs planned. */
export function formatProgress(counts: ExpCounts | null | undefined): string {
  return counts ? `${endedOf(counts)}/${counts.planned}` : '';
}

/** `2 failed, 1 cancelled` for the run problems of `counts`. */
export function formatProblems(counts: ExpCounts | null | undefined): string {
  if (!counts) return '';
  return [
    counts.failed > 0 ? `${counts.failed} failed` : '',
    counts.cancelled > 0 ? `${counts.cancelled} cancelled` : '',
    counts.lost > 0 ? `${counts.lost} lost` : '',
  ]
    .filter((part) => part !== '')
    .join(', ');
}

/** `depth=2, lr=0.1` for a parameter object, in the object's own order. */
export function formatParams(params: JsonObject | null | undefined): string {
  if (!params) return '';
  return Object.entries(params)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(', ');
}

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
export function summaryLine(
  status: ExperimentStatus | undefined,
  statusError: string | undefined,
): string {
  if (!status) return statusError ?? '';
  const parts = [`${status.state}: ${formatProgress(status.counts)} runs ended`];
  const problems = formatProblems(status.counts);
  if (problems !== '') parts.push(problems);
  const active = activeOf(status.counts);
  if (active > 0) parts.push(`${active} in progress`);
  if (status.driverAlive) parts.push(`driver alive (pid ${status.driverPid})`);
  if (status.stopped === 'driver-lost') parts.push('the driver died; its runs may still be going');
  else if (status.stopped !== null) parts.push(`stopped: ${status.stopped}`);
  if (status.target !== null) parts.push(`target ${status.target}`);
  const warning = status.warnings[0];
  if (warning !== undefined) parts.push(warning);
  return parts.join(', ');
}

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
