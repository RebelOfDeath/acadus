import type { ResumedRunEnd } from '@acadus/core';
import type { ResumedRun } from '../notifications';

/**
 * What the notification of a run that ended without anyone waiting needs (RUN-33, XC-11). A watch that lost
 * contact is its own case; otherwise the state of the last summary decides: `finished`, `cancelled`, `lost`,
 * and anything else (a failed run, a missing state) is a failure with the reason the summary gave.
 */
export function resumedRunOf(end: ResumedRunEnd): ResumedRun {
  const { summary } = end;
  const runId = summary.runId ?? 'unknown';
  const producerId = summary.producerId;
  if (end.lostContact !== undefined) {
    return { runId, outcome: 'lost-contact', reason: end.lostContact, producerId };
  }
  switch (summary.state) {
    case 'finished':
      return { runId, outcome: 'finished', producerId };
    case 'cancelled':
      return { runId, outcome: 'cancelled', producerId };
    case 'lost':
      return { runId, outcome: 'lost', producerId };
    default:
      return {
        runId,
        outcome: 'failed',
        exitCode: summary.exitCode,
        ...(summary.reason ? { reason: summary.reason } : {}),
        producerId,
      };
  }
}
