import type { StateStore } from '../contracts/state';

/**
 * The target last chosen for a producer, kept in the workspace state under `acadus.lastTargets` (not in git). A blank
 * value reads as none. Kotlin: `AcadusWorkspaceSettings.lastTarget` and `rememberTarget` (SET-18, DSK-51).
 */
export function lastTarget(state: StateStore, producerId: string): string | undefined {
  const target = state.get('acadus.lastTargets')[producerId];
  return target !== undefined && target.trim() !== '' ? target : undefined;
}

/** Remember `target` for `producerId`; a blank or missing target removes the entry. */
export async function rememberTarget(
  state: StateStore,
  producerId: string,
  target: string | null | undefined,
): Promise<void> {
  const next = { ...state.get('acadus.lastTargets') };
  if (target === undefined || target === null || target.trim() === '') delete next[producerId];
  else next[producerId] = target;
  await state.update('acadus.lastTargets', next);
}
