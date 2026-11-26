import { kotlinTrim } from '../runformat/kotlinText';

/** A full object id as acadus-kb accepts it: 40 hex characters, or 64 in a SHA-256 repository, lower case. Kotlin: `GitHead.FULL_COMMIT`. */
export const FULL_COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * `id` trimmed and lower-cased when it is a full object id, else `null` (an abbreviated id is not accepted).
 * Kotlin: `GitHead.normalize`.
 */
export function isNormalizedCommit(id: string | null | undefined): string | null {
  if (id === null || id === undefined) return null;
  const normalized = kotlinTrim(id).toLowerCase();
  return FULL_COMMIT.test(normalized) ? normalized : null;
}
