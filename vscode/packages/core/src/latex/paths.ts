import path from 'node:path';

/** Whether a path names a `.tex` file (case-insensitive extension, as the Kotlin walk checks it). */
export function isTexPath(file: string): boolean {
  return /\.tex$/i.test(file);
}

/** The text after the last `.` of the last path segment, or the empty string. Kotlin: `substringAfterLast('.', "")`. */
export function extensionOf(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot < 0 ? '' : file.slice(dot + 1);
}

/**
 * The absolute path that `relative` names when read from `base`, with the rules of IntelliJ's
 * `VirtualFile.findFileByRelativePath`: leading slashes are dropped, `.` stays, `..` goes to the parent,
 * and separators are `/`. Returns `undefined` when `..` would leave the file system root. The path is not
 * checked for existence.
 */
export function resolveRelative(base: string, relative: string): string | undefined {
  let current = base;
  for (const segment of relative.replace(/^\/+/, '').split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      const parent = path.dirname(current);
      if (parent === current) return undefined;
      current = parent;
    } else {
      current = path.join(current, segment);
    }
  }
  return current;
}

/** `path` without its last extension when it ends in `.tex`, else unchanged. Kotlin: `removeSuffix(".tex")`. */
export function stripTexSuffix(name: string): string {
  return name.endsWith('.tex') ? name.slice(0, -4) : name;
}

/** Project-relative path with `/`, or the absolute path when `absolute` lies outside the project. */
export function projectRelative(
  workspace: { relativeOf(absolute: string): string | undefined },
  absolute: string,
): string {
  return workspace.relativeOf(absolute) ?? absolute;
}
