/**
 * Which file events the project listener drops (parity item XC-70) and which folders it never watches.
 * Pure functions over project-relative paths with `/`.
 */

/** Folder names that never hold project inputs: package caches, virtual environments, tool caches. */
export const IGNORED_FOLDER_NAMES: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.venv',
  'venv',
  '.tox',
  '.nox',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '__pycache__',
  'site-packages',
  '.ipynb_checkpoints',
  '.idea',
]);

/** Files under `.acadus/` that Acadus itself writes all the time; reacting to them would loop. */
const ACADUS_NOISE_FILES: ReadonlySet<string> = new Set([
  '.acadus/graph.json',
  '.acadus/latex-state.json',
]);
const ACADUS_NOISE_FOLDERS: readonly string[] = [
  '.acadus/runs/',
  '.acadus/exports/',
  '.acadus/agent-jobs/',
];

/** The temporary files of `FileSystem.writeFileAtomic`: `.<name>.<random>.tmp`. */
const ATOMIC_TEMP = /^\..+\.[A-Za-z0-9_-]+\.tmp$/;

/** True for a path inside a folder from {@link IGNORED_FOLDER_NAMES} (any segment but the last). */
export function isInIgnoredFolder(
  relative: string,
  extra: ReadonlySet<string> = new Set(),
): boolean {
  const segments = relative.split('/');
  segments.pop();
  return segments.some((segment) => IGNORED_FOLDER_NAMES.has(segment) || extra.has(segment));
}

/**
 * Whether a change to the project-relative `relative` is worth telling the services about. `.acadus/manifest.yaml`
 * and `.acadus/acadus.conf` are kept on purpose.
 */
export function isRelevantChange(
  relative: string,
  extraIgnoredFolders?: ReadonlySet<string>,
): boolean {
  if (relative === '' || relative.startsWith('../') || relative === '..') return false;
  if (ACADUS_NOISE_FILES.has(relative)) return false;
  if (ACADUS_NOISE_FOLDERS.some((folder) => relative.startsWith(folder))) return false;
  const name = relative.slice(relative.lastIndexOf('/') + 1);
  // The folder itself (created or deleted) is as irrelevant as what is inside it.
  if (IGNORED_FOLDER_NAMES.has(name)) return false;
  if (ATOMIC_TEMP.test(name)) return false;
  if (name === '.DS_Store') return false;
  if (relative.startsWith('.acadus/')) return true;
  return !isInIgnoredFolder(relative, extraIgnoredFolders);
}

/** The folder names of `files.watcherExclude` patterns of the form `**\/name/**` or `**\/name`. */
export function ignoredFolderNamesFromExcludes(
  patterns: Readonly<Record<string, boolean>> | undefined,
): Set<string> {
  const names = new Set<string>();
  for (const [pattern, enabled] of Object.entries(patterns ?? {})) {
    if (!enabled) continue;
    const match = /^\*\*\/([^*/{}]+)(?:\/\*\*|\/\*)?$/.exec(pattern);
    if (match?.[1]) names.add(match[1]);
  }
  return names;
}
