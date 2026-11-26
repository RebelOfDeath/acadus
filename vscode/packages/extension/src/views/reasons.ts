import {
  FRESHNESS_LOOK,
  freshnessOfReason,
  type StaleReasonName,
} from '@acadus/webview-ui/protocol';

/**
 * The text of a stale reason, as the Issues and Provenance views show it. Kotlin: `reasonText` in
 * `AcadusToolWindowFactory.kt`. Core's C2 `staleReasonLabel` has the same texts; switch to it when C2 lands.
 */
export function reasonText(reason: StaleReasonName): string {
  return reason === 'NONE' ? '' : FRESHNESS_LOOK[freshnessOfReason(reason)].label;
}
