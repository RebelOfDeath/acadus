import type { JsonObject } from '../model/json';
import type { ExpRunSummary, ExpTarget, ExpTargetList } from '../model/experiments';
import { RunState } from '../model/runRecord';
import {
  getBool,
  getInt,
  getLong,
  getObject,
  getString,
  primitiveText,
  textList,
} from './jsonAccess';

/**
 * Lenient readers for acadus-exp's run summaries and targets. Kotlin: `adapters/exp/ExpModels.kt`. The types are
 * in `model/experiments.ts`; a field that is absent is `null`, an unknown field is ignored and `raw` keeps every key,
 * so a field a later acadus-exp adds (a scheduler's state, a pending reason) reaches {@link extraStatus} without a
 * change here.
 */

/** A run summary as acadus-exp prints it (`docs/agents/exp/cli.md`, "run"): the record's own field names, `target` as the target's name. */
export function parseRunSummary(json: JsonObject): ExpRunSummary {
  return {
    runId: getString(json, 'run_id'),
    producerId: getString(json, 'producer_id'),
    state: getString(json, 'state'),
    exitCode: getInt(json, 'exit_code'),
    target: getString(json, 'target'),
    jobId: getString(json, 'job_id'),
    durationMs: getLong(json, 'duration_ms'),
    timedOut: getBool(json, 'timed_out') ?? false,
    cancelled: getBool(json, 'cancelled') ?? false,
    record: getString(json, 'record'),
    stdoutFile: getString(json, 'stdout_file'),
    stderrFile: getString(json, 'stderr_file'),
    reason: getString(json, 'reason'),
    code: getString(json, 'code'),
    warnings: textList(json['warnings']),
    raw: json,
  };
}

/** The run is queued or running. */
export function isActiveSummary(summary: Pick<ExpRunSummary, 'state'>): boolean {
  return summary.state === RunState.QUEUED || summary.state === RunState.RUNNING;
}

/**
 * A state that ends the wait: the run is over, or lost (it may finalize later, but nothing is running that this IDE
 * can watch).
 */
export function isSettledSummary(summary: Pick<ExpRunSummary, 'state'>): boolean {
  const state = summary.state;
  return (
    state !== null &&
    ((RunState.TERMINAL as readonly string[]).includes(state) || state === RunState.LOST)
  );
}

/**
 * The keys of a run summary or a run record that describe a scheduler's view of the run (a Slurm state, a pending
 * reason), without naming them: any top-level key that contains `slurm` or `pending` or starts with `scheduler_`
 * (acadus-exp's `scheduler_state` and `scheduler_detail`), and the same keys inside the record's `scheduler` object and
 * its `target.scheduler` object. `null` when there are none. Kotlin: `ExpRunSummary.extraStatus`.
 */
export function extraStatus(json: JsonObject | null | undefined): string | null {
  if (json === null || json === undefined) return null;
  const pairs: string[] = [];
  const scan = (obj: JsonObject): void => {
    for (const [key, value] of Object.entries(obj)) {
      const k = key.toLowerCase();
      if (!(k.includes('slurm') || k.includes('pending') || k.startsWith('scheduler_'))) continue;
      const text = primitiveText(value);
      if (text === null) continue;
      if (text.trim().length > 0) pairs.push(`${key.replaceAll('_', ' ')}: ${text}`);
    }
  };
  scan(json);
  const scheduler = getObject(json, 'scheduler');
  if (scheduler !== null) scan(scheduler);
  const target = getObject(json, 'target');
  const targetScheduler = target === null ? null : getObject(target, 'scheduler');
  if (targetScheduler !== null) scan(targetScheduler);
  const unique = [...new Set(pairs)];
  return unique.length > 0 ? unique.join(', ') : null;
}

/** `local, direct, venv`: what the target is made of. Kotlin: `ExpTarget.summary`. */
export function targetSummary(target: Pick<ExpTarget, 'host' | 'scheduler' | 'env'>): string {
  return [target.host, target.scheduler, target.env]
    .filter((part) => part.trim() !== '')
    .join(', ');
}

/** True for a target that runs on this machine. Kotlin: `ExpTarget.isLocal`. */
export function isLocalTarget(target: Pick<ExpTarget, 'host'>): boolean {
  return target.host === 'local';
}

/** The target to preselect: the configured default, else the first valid one. Kotlin: `ExpTargetList.preselected`. */
export function preselectedTarget(
  list: Pick<ExpTargetList, 'targets' | 'default'>,
): ExpTarget | undefined {
  return (
    list.targets.find((t) => t.name === list.default && t.valid) ??
    list.targets.find((t) => t.valid)
  );
}
