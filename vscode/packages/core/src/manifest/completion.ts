import path from 'node:path';
import { type CancellationToken, throwIfCancelled } from '../contracts/cancellation';
import type { FileSystem } from '../contracts/fs';

/**
 * What to offer in `.acadus/manifest.yaml` at a position. Kotlin: `completion/ManifestCompletionContributor.kt`.
 * The data and the decision are here; the extension turns them into completion items.
 *
 * Only two things are completed, by the text of the current line before the caret (trimmed at the start):
 *
 * - `kind:` offers `figure`, `value` and `values`;
 * - `script:`, `path:`, `inputs:` and any `- ` list item offer every file under the project root as a
 *   root-relative path, with the file's extension as type text.
 *
 * Nothing else is completed (the JSON Schema supplies key completion). The `- ` rule is the plugin's: it also
 * fires on `- id:` and `- kind:` lines.
 */

/** The values offered after `kind:`. */
export const MANIFEST_KIND_COMPLETIONS: readonly string[] = ['figure', 'value', 'values'];

export type ManifestCompletionKind = 'kind' | 'path';

/** Whether `filePath` is a project's manifest: its path ends with `.acadus/manifest.yaml`. */
export function isManifestFile(filePath: string): boolean {
  return filePath.replaceAll('\\', '/').endsWith('.acadus/manifest.yaml');
}

/**
 * What to offer, given the text of the line before the caret: `kind` for the artifact kinds, `path` for file
 * paths, `null` for nothing.
 */
export function manifestCompletionKind(textBeforeCaret: string): ManifestCompletionKind | null {
  const line = textBeforeCaret.trimStart();
  if (line.startsWith('kind:')) return 'kind';
  if (
    line.startsWith('script:') ||
    line.startsWith('path:') ||
    line.startsWith('- ') ||
    line.startsWith('inputs:')
  ) {
    return 'path';
  }
  return null;
}

/** One file to offer. */
export interface FileCompletion {
  /** The path relative to the project root, with `/`. */
  path: string;
  /** The text after the last `.` of the file name, or empty. */
  extension: string;
}

export interface ProjectFileOptions {
  /** Whether a folder (project-relative, `/`) is excluded by the editor's settings (`files.exclude`, `search.exclude`). */
  isExcluded?: (relativeFolder: string) => boolean;
  token?: CancellationToken;
  /** Stop after this many files. Default 20,000. */
  limit?: number;
}

const SKIPPED_FOLDERS = new Set(['node_modules', '__pycache__', 'site-packages']);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1);
}

/**
 * Every file under `root` that a walk for project files enters: not hidden (except `.acadus` itself), not in an
 * excluded folder, not under `node_modules`, `__pycache__` or `site-packages`, and not in a virtualenv (a
 * folder with a `pyvenv.cfg`). Kotlin: `TexFiles.shouldEnter` and the walk of the contributor. Paths are
 * sorted. Unreadable folders are skipped.
 */
export async function listProjectFiles(
  fs: Pick<FileSystem, 'readDir'>,
  root: string,
  options: ProjectFileOptions = {},
): Promise<FileCompletion[]> {
  const limit = options.limit ?? 20_000;
  const found: FileCompletion[] = [];

  const visit = async (dir: string, prefix: string): Promise<void> => {
    throwIfCancelled(options.token);
    let entries;
    try {
      entries = await fs.readDir(dir);
    } catch {
      return;
    }
    // A folder with a pyvenv.cfg is a virtualenv and is not entered (the root always is).
    if (prefix !== '' && entries.some((entry) => entry.name === 'pyvenv.cfg')) return;
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (found.length >= limit) return;
      if (entry.name.startsWith('.') && !(entry.name === '.acadus' && prefix === '')) continue;
      const relative = prefix + entry.name;
      if (entry.type === 'directory') {
        if (SKIPPED_FOLDERS.has(entry.name)) continue;
        if (options.isExcluded?.(relative)) continue;
        await visit(path.join(dir, entry.name), `${relative}/`);
      } else if (entry.type === 'file' || entry.type === 'symlink') {
        found.push({ path: relative, extension: extensionOf(entry.name) });
      }
    }
  };

  await visit(root, '');
  return found;
}

/** What to show at a position of the manifest: nothing, the artifact kinds, or the project's files. */
export type ManifestCompletions =
  | { kind: 'none' }
  | { kind: 'kind'; items: readonly string[] }
  | { kind: 'path'; items: FileCompletion[] };

/**
 * The completions at the caret of a manifest, from the file's path and the text of the line before the caret.
 * Files are listed only when they are going to be shown.
 */
export async function manifestCompletionsAt(
  fs: Pick<FileSystem, 'readDir'>,
  root: string,
  filePath: string,
  textBeforeCaret: string,
  options: ProjectFileOptions = {},
): Promise<ManifestCompletions> {
  if (!isManifestFile(filePath)) return { kind: 'none' };
  const kind = manifestCompletionKind(textBeforeCaret);
  if (kind === null) return { kind: 'none' };
  if (kind === 'kind') return { kind: 'kind', items: MANIFEST_KIND_COMPLETIONS };
  return { kind: 'path', items: await listProjectFiles(fs, root, options) };
}
