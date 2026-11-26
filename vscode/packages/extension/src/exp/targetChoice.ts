import { type ExpTarget, type ExpTargetList, preselectTarget } from '@acadus/core';

/** One entry of the target picker. */
export interface TargetPickItem {
  readonly value: string;
  readonly label: string;
  readonly description: string;
  readonly detail?: string;
}

/**
 * The valid targets as picker entries (Kotlin: `TargetPicker`, ACT-104), the one to preselect first, since a
 * single-select quick pick opens on its first entry: the target last used for the producer, else the
 * producer's own `target:`, else the configured default, else the first valid one. An invalid target is not
 * offered. The description names the host and scheduler; the detail marks the default and the last choice.
 */
export function targetPickItems(
  targets: ExpTargetList,
  last: string | undefined,
  manifestTarget: string | null | undefined,
): TargetPickItem[] {
  const valid = targets.targets.filter((target) => target.valid);
  const chosen = preselectTarget(targets, last, manifestTarget);
  const entry = (target: ExpTarget): TargetPickItem => {
    const parts = [target.host, target.scheduler].filter((part) => part !== '');
    const notes = [
      target.isDefault ? 'default' : undefined,
      target.name === last ? 'used last time for this producer' : undefined,
    ].filter((note): note is string => note !== undefined);
    return {
      value: target.name,
      label: target.name,
      description: parts.join(', '),
      ...(notes.length > 0 ? { detail: notes.join(', ') } : {}),
    };
  };
  const ordered = chosen ? [chosen, ...valid.filter((t) => t.name !== chosen.name)] : valid;
  return ordered.map(entry);
}
