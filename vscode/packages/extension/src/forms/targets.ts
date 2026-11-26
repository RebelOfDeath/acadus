// The target picker (RUN-36, ACT-104): which acadus-exp target a run uses. The pure parts live here; the quick
// pick with its Check target button is in `quickPicks.ts`.

export interface TargetInfo {
  name: string;
  valid: boolean;
  isDefault: boolean;
  /** The implicit local target. Choosing it means passing no target. */
  implicit: boolean;
  summary: string;
  problems: readonly string[];
}

export interface TargetList {
  targets: readonly TargetInfo[];
  /** The target acadus-exp prefers. */
  preselected: TargetInfo | undefined;
  error: string | null;
}

export interface TargetCheckResult {
  ok: boolean;
  error: string | null;
  failed: number;
  target: string;
  checks: readonly { status: string; check: string; message: string }[];
}

/** The target to preselect: the last used for the producer, else the manifest's, else acadus-exp's choice (`TargetPicker.preselect`). */
export function preselectTarget(
  list: TargetList,
  last: string | undefined,
  manifestTarget: string | undefined,
): TargetInfo | undefined {
  const named = (name: string | undefined): TargetInfo | undefined =>
    name === undefined ? undefined : list.targets.find((t) => t.name === name && t.valid);
  return named(last) ?? named(manifestTarget) ?? list.preselected;
}

/** Ask only when acadus-exp is the runner and more than one valid target exists (`TargetPicker.shouldAsk`). */
export function shouldAskForTarget(runner: string, list: TargetList): boolean {
  return (
    runner === 'acadus-exp' && list.error === null && list.targets.filter((t) => t.valid).length > 1
  );
}

/** The label of a target in the picker: `name (default)`, then its summary as the description. */
export function targetLabel(target: TargetInfo): string {
  return target.name + (target.isDefault ? ' (default)' : '');
}

/** The line about targets that are not offered, or `undefined` when all are valid. */
export function invalidTargetsLine(list: TargetList): string | undefined {
  const invalid = list.targets.filter((t) => !t.valid);
  if (invalid.length === 0) return undefined;
  return (
    'Not offered, invalid: ' +
    invalid.map((t) => t.name + (t.problems[0] ? ` (${t.problems[0]})` : '')).join('; ')
  );
}

/** `ok`, `warning` and `failed` lines, one per check, as `targets check` reports them (`TargetPickerDialog.formatCheck`). */
export function formatTargetCheck(result: TargetCheckResult): string {
  if (result.error !== null) return result.error;
  if (result.checks.length === 0) return 'No checks were reported.';
  return result.checks.map((c) => `[${c.status}] ${c.check}: ${c.message}`).join('\n');
}

/** The status line after a check. */
export function targetCheckStatus(result: TargetCheckResult): string {
  if (result.ok) return 'All checks passed.';
  if (result.error !== null) return 'The check did not run.';
  return `${result.failed} check(s) failed.`;
}

export interface TargetCheckLine {
  /** Codicon name without the `codicon-` prefix. */
  icon: string;
  /** `check: message`, or the error text. */
  text: string;
}

/**
 * The result of a check as lines for the quick pick: one per check with an icon by its status (`ok`, `warning`,
 * `failed`), or the one error line when the check did not run, or a note when it reported nothing.
 */
export function targetCheckLines(result: TargetCheckResult): TargetCheckLine[] {
  if (result.error !== null) return [{ icon: 'error', text: result.error }];
  if (result.checks.length === 0) return [{ icon: 'info', text: 'No checks were reported.' }];
  return result.checks.map((c) => ({
    icon:
      c.status === 'ok'
        ? 'pass'
        : c.status === 'warning'
          ? 'warning'
          : c.status === 'failed'
            ? 'error'
            : 'circle-outline',
    text: `${c.check}: ${c.message}`,
  }));
}
