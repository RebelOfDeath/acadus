import type { PdfSyncMode } from './context';

/**
 * What the PDF sync mode asks for when the compile inputs changed (XC-16, ACT-92): `off` does nothing, `auto`
 * compiles at once, `notify` shows one notification per distinct inputs state. The decision is a pure function so
 * the once-per-hash rule can be tested without an editor. C3's `LaTeXPdfSyncService.checkAndAct` does the same
 * through core's `Prompts`; the lead picks one when C3 lands.
 */
export type SyncAction = 'none' | 'compile' | 'notify';

export function decideSyncAction(
  mode: PdfSyncMode,
  current: boolean,
  hash: string | undefined,
  lastNotifiedHash: string | undefined,
): SyncAction {
  if (mode === 'off') return 'none';
  if (hash === undefined || current) return 'none';
  if (mode === 'auto') return 'compile';
  return lastNotifiedHash === hash ? 'none' : 'notify';
}

export const OUT_OF_DATE_TEXT = {
  title: 'Manuscript PDF is out of date with propagated values',
  detail: 'Run LaTeX to get the updated numbers in the PDF.',
  compileNow: 'Compile now',
  always: 'Always compile automatically',
} as const;
