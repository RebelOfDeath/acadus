import path from 'node:path';
import type { AcadusWorkspace, FileSystem } from '@acadus/core';

async function real(fs: FileSystem, file: string): Promise<string> {
  try {
    return await fs.realpath(file);
  } catch {
    return path.normalize(file);
  }
}

/**
 * Whether two paths name the same file once symbolic links are resolved. SyncTeX prints the resolved form
 * (on macOS `/private/var/...` for a project under `/var/...`), so a path from SyncTeX is compared with the
 * editor's path through this function. A path that does not exist is compared as written.
 */
export async function sameRealPath(fs: FileSystem, a: string, b: string): Promise<boolean> {
  if (path.normalize(a) === path.normalize(b)) return true;
  const [ra, rb] = await Promise.all([real(fs, a), real(fs, b)]);
  return ra === rb;
}

/**
 * The project-relative path (with `/`) of a path that SyncTeX or another tool printed, or `undefined` when
 * it lies outside the project. Tries the path as given, then with links resolved on both sides.
 */
export async function projectRelativeReal(
  workspace: AcadusWorkspace,
  absolute: string,
): Promise<string | undefined> {
  const direct = workspace.relativeOf(absolute);
  if (direct !== undefined) return direct;
  const { fs } = workspace.platform;
  const [file, root] = await Promise.all([real(fs, absolute), real(fs, workspace.root)]);
  const relative = path.relative(root, file);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
  return relative.split(path.sep).join('/');
}
