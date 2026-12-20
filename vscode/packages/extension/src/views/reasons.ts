import { staleReasonLabel, type StaleReason } from '@acadus/core';

/** The text of a stale reason, as the Issues and Provenance views show it. Kotlin: `reasonText`. */
export function reasonText(reason: StaleReason): string {
  return staleReasonLabel(reason);
}
