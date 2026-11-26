/**
 * acadus-kb keeps its derived index under `.acadus-kb/` in the knowledge base folder. It is large, it changes on
 * every sync, and a search of the workspace should not return it (parity item KB-08). These are the entries Set Up
 * adds to the workspace folder's settings: the setting, and the pattern for it.
 */
export const KB_EXCLUSIONS: readonly {
  readonly section: string;
  readonly key: string;
  readonly pattern: string;
}[] = [
  { section: 'files', key: 'watcherExclude', pattern: '**/.acadus-kb/**' },
  { section: 'search', key: 'exclude', pattern: '**/.acadus-kb' },
];

/**
 * `existing` with `pattern` added, or `undefined` when there is nothing to write because the pattern already has an
 * entry, whatever its value (a person who set it to `false` keeps that). Other entries are kept as they are.
 */
export function withExclusion(
  existing: Readonly<Record<string, boolean>> | undefined,
  pattern: string,
): Record<string, boolean> | undefined {
  if (existing !== undefined && Object.hasOwn(existing, pattern)) return undefined;
  return { ...existing, [pattern]: true };
}
