import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import type { ExpCheck, ExpTarget, ExpTargetCheck, ExpTargetList } from '../model/experiments';
import { AcadusExpKey, type ExpResult } from './AcadusExpCli';
import {
  getArray,
  getBool,
  getInt,
  getObject,
  getString,
  isObject,
  primitiveText,
} from './jsonAccess';
import { preselectedTarget } from './ExpModels';

/**
 * The targets acadus-exp knows (`targets list`) and the checks of one (`targets check`). With no configuration acadus-exp
 * runs on an implicit `local` target that `targets list` does not show; {@link TargetCatalog.list} adds it, so a picker
 * always has something to offer. Kotlin: `adapters/exp/TargetCatalog.kt`, and the pure parts of `ui/TargetPicker.kt`.
 */

export const IMPLICIT_LOCAL = 'local';
const CHECK_TIMEOUT_MS = 180_000;
export const NOT_INSTALLED = 'acadus-exp is not installed';

/** The implicit `local` target acadus-exp uses when no target is configured; it is not passed to `run --target`. */
export function implicitLocalTarget(): ExpTarget {
  return {
    name: IMPLICIT_LOCAL,
    valid: true,
    isDefault: true,
    host: 'local',
    scheduler: 'direct',
    env: 'bare',
    problems: [],
    implicit: true,
  };
}

function problemTexts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const text = isObject(item) ? getString(item, 'message') : primitiveText(item);
    return text === null ? [] : [text];
  });
}

/** The answer of `targets list`; an implicit local target when nothing is configured; `error` when the command did not answer. */
export function parseTargetList(result: ExpResult): ExpTargetList {
  if (!result.ok || result.json === null) {
    return { targets: [], default: null, problems: [], error: result.failureMessage() };
  }
  const json = result.json;
  const defaultName = getString(json, 'default');
  const targets = (getArray(json, 'targets') ?? []).flatMap((element): ExpTarget[] => {
    if (!isObject(element)) return [];
    const name = getString(element, 'name');
    if (name === null) return [];
    const summary = getObject(element, 'summary');
    return [
      {
        name,
        valid: getBool(element, 'valid') ?? true,
        isDefault: getBool(element, 'default') ?? name === defaultName,
        host: getString(summary, 'host') ?? '',
        scheduler: getString(summary, 'scheduler') ?? '',
        env: getString(summary, 'env') ?? '',
        problems: problemTexts(element['problems']),
        // acadus-exp 0.2.0 lists the implicit `local` target itself, marked `"implicit": true`.
        implicit: getBool(element, 'implicit') ?? false,
      },
    ];
  });
  const problems = problemTexts(json['problems']);
  return targets.length === 0
    ? { targets: [implicitLocalTarget()], default: null, problems }
    : { targets, default: defaultName, problems };
}

/**
 * The answer of `targets check`. A failed check prints `status: failure` with the checks, so a result with checks is a
 * check result; only a failure line without them is a command failure (`error`).
 */
export function parseTargetCheck(name: string, result: ExpResult): ExpTargetCheck {
  const json = result.json;
  const checks = (getArray(json, 'checks') ?? []).flatMap((element): ExpCheck[] => {
    if (!isObject(element)) return [];
    const check = getString(element, 'check');
    if (check === null) return [];
    return [
      {
        check,
        status: getString(element, 'status') ?? 'ok',
        message: getString(element, 'message') ?? '',
      },
    ];
  });
  if (checks.length === 0 && !result.ok) {
    return {
      target: getString(json, 'target') ?? name,
      checks: [],
      failed: 0,
      warnings: 0,
      error: result.failureMessage(),
    };
  }
  return {
    target: getString(json, 'target') ?? name,
    checks,
    failed: getInt(json, 'failed') ?? checks.filter((c) => c.status === 'failed').length,
    warnings: getInt(json, 'warnings') ?? checks.filter((c) => c.status === 'warning').length,
  };
}

/** True when no command error occurred and no check failed. Kotlin: `ExpTargetCheck.ok`. */
export function checkPassed(check: ExpTargetCheck): boolean {
  return (check.error === undefined || check.error === null) && check.failed === 0;
}

/** `ok`, `warning`, and `failed` lines, one per check, as `targets check` reports them. Kotlin: `TargetPickerDialog.formatCheck`. */
export function formatCheck(result: ExpTargetCheck): string {
  if (result.error !== undefined && result.error !== null) return result.error;
  if (result.checks.length === 0) return 'No checks were reported.';
  return result.checks.map((c) => `[${c.status}] ${c.check}: ${c.message}`).join('\n');
}

/**
 * The target a picker preselects for a producer: the last target used for it, else the producer's (or the experiment's)
 * own `target:`, else the configured default, else the first valid target. An invalid target is never preselected, and a
 * remembered name that was deleted falls through to the next rule. Kotlin: `TargetPicker.preselect`.
 */
export function preselectTarget(
  targets: ExpTargetList,
  last: string | null | undefined,
  manifestTarget: string | null | undefined,
): ExpTarget | undefined {
  const named = (name: string | null | undefined): ExpTarget | undefined =>
    name === null || name === undefined
      ? undefined
      : targets.targets.find((t) => t.name === name && t.valid);
  return named(last) ?? named(manifestTarget) ?? preselectedTarget(targets);
}

/** Whether to ask for a target at all: acadus-exp is the runner and more than one valid configured target is there to choose from. The implicit local target acadus-exp lists is not a choice
 * of its own. Kotlin: `TargetPicker.shouldAsk`. */
export function shouldAskForTarget(runner: string, targets: ExpTargetList): boolean {
  return (
    runner === 'acadus-exp' &&
    (targets.error === undefined || targets.error === null) &&
    targets.targets.filter((t) => t.valid && !t.implicit).length > 1
  );
}

export interface TargetCatalog {
  /** `targets list`, or an `error` (`acadus-exp is not installed`, the command's failure). */
  list(): Promise<ExpTargetList>;
  /**
   * `targets check NAME` (blank: the default). A failing check is a result, not an error; `error` is for a command that did
   * not answer. The implicit local target is checked as the default, since acadus-exp does not know it by name.
   */
  check(name?: string | null): Promise<ExpTargetCheck>;
}
export const TargetCatalogKey = serviceKey<TargetCatalog>('acadus.exp.targets');

export class TargetCatalogImpl implements TargetCatalog {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get cli() {
    return this.workspace.get(AcadusExpKey);
  }

  async list(): Promise<ExpTargetList> {
    const exe = await this.cli.resolve();
    if (exe === undefined)
      return { targets: [], default: null, problems: [], error: NOT_INSTALLED };
    return parseTargetList(await this.cli.run(exe.path, ['targets', 'list']));
  }

  async check(name?: string | null): Promise<ExpTargetCheck> {
    const label = name ?? '';
    const exe = await this.cli.resolve();
    if (exe === undefined) {
      return { target: label, checks: [], failed: 0, warnings: 0, error: NOT_INSTALLED };
    }
    // The implicit local target has no name acadus-exp accepts (`targets check local` and `run --target local` fail with
    // unknown-target while no target is configured): its check is the check of the default.
    const implicit =
      name === IMPLICIT_LOCAL && (await this.list()).targets.every((t) => t.implicit);
    const args = ['targets', 'check'];
    if (name !== undefined && name !== null && name.trim() !== '' && !implicit) args.push(name);
    return parseTargetCheck(
      label,
      await this.cli.run(exe.path, args, { timeoutMs: CHECK_TIMEOUT_MS }),
    );
  }
}
