import type { OverleafSyncResult } from '@acadus/core';

/** `N file(s) updated from Overleaf.` and, when conflicts were reviewed, ` M conflict(s) reviewed.` (OVL-16). */
export function pullSummary(changedFiles: number, conflictsReviewed: number): string {
  const updated = `${changedFiles} file${changedFiles === 1 ? '' : 's'} updated from Overleaf.`;
  return conflictsReviewed > 0
    ? `${updated} ${conflictsReviewed} conflict${conflictsReviewed === 1 ? '' : 's'} reviewed.`
    : updated;
}

/** What a push did, in one sentence. */
export function pushSummary(result: OverleafSyncResult): string {
  const n = result.changedFiles.length;
  return n === 0
    ? 'Push finished. Nothing had changed.'
    : `Push finished. ${n} file${n === 1 ? '' : 's'} changed.`;
}

/** The error text of a failed result (OVL-16: the error, or `Unknown error`). */
export function failureText(result: OverleafSyncResult): string {
  return result.error && result.error.trim() !== '' ? result.error : 'Unknown error';
}
