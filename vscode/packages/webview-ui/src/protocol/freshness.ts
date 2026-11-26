/**
 * How freshness is shown, in one place for the webviews (badges) and the extension (tree icons). The states are
 * the stale reasons of core, plus `fresh`. Kotlin: `reasonText` in `AcadusToolWindowFactory.kt` and the `stale.*`
 * keys of `AcadusBundle.properties`.
 */
export type FreshnessState =
  'fresh' | 'stale' | 'missing' | 'never' | 'mismatch' | 'drifted' | 'newer' | 'unknown';

/** Core's `StaleReason` names, so this file needs no import from core. */
export type StaleReasonName =
  | 'NONE'
  | 'INPUT_CHANGED'
  | 'OUTPUT_MISSING'
  | 'NEVER_PRODUCED'
  | 'VALUE_MISMATCH'
  | 'OUTPUT_DRIFTED'
  | 'FINGERPRINT_VERSION';

export function freshnessOfReason(reason: StaleReasonName): FreshnessState {
  switch (reason) {
    case 'NONE':
      return 'fresh';
    case 'INPUT_CHANGED':
      return 'stale';
    case 'OUTPUT_MISSING':
      return 'missing';
    case 'NEVER_PRODUCED':
      return 'never';
    case 'VALUE_MISMATCH':
      return 'mismatch';
    case 'OUTPUT_DRIFTED':
      return 'drifted';
    case 'FINGERPRINT_VERSION':
      return 'newer';
  }
}

export type FreshnessTone = 'passed' | 'failed' | 'warning' | 'info' | 'skipped';

export interface FreshnessLook {
  /** Codicon name without the `codicon-` prefix. */
  readonly icon: string;
  readonly tone: FreshnessTone;
  /** The label of the Kotlin `stale.*` keys, which `staleReasonLabel` of core repeats. */
  readonly label: string;
}

export const FRESHNESS_LOOK: Readonly<Record<FreshnessState, FreshnessLook>> = {
  fresh: { icon: 'pass', tone: 'passed', label: 'Up to date' },
  stale: { icon: 'warning', tone: 'warning', label: 'Input changed' },
  missing: { icon: 'error', tone: 'failed', label: 'Output file missing' },
  never: { icon: 'circle-large-outline', tone: 'skipped', label: 'Never produced' },
  mismatch: { icon: 'warning', tone: 'warning', label: 'Value mismatch' },
  drifted: { icon: 'diff-modified', tone: 'warning', label: 'Output changed outside Acadus' },
  newer: { icon: 'info', tone: 'info', label: 'Fingerprint from a newer Acadus' },
  unknown: { icon: 'question', tone: 'skipped', label: 'Not checked yet' },
};
