import type { FileType } from './fs';

/** One child of a bundled resource folder. */
export interface ResourceEntry {
  readonly name: string;
  readonly type: FileType;
}

/**
 * Read-only access to the files the plugin bundles (templates, prompts, `.sty` files, skills,
 * `reference.conf`, the manifest JSON Schema). Replaces `getResourceAsStream` and the plugin's resource
 * folder. Paths are relative to the resource root and use `/`, for example `prompts/rewrite/v1.txt`. A path
 * that is absolute or leaves the root (`..`) is rejected.
 *
 * The root is `packages/core/resources/` when running from source and in tests, and the folder the
 * extension bundle ships otherwise (set at activation). Every file there is a copy of a file of the Kotlin
 * plugin (decision L14); see `packages/core/resources/README.md`.
 */
export interface Resources {
  /**
   * The absolute native path of a bundled file or folder, for code that must hand a path to a tool or copy
   * a folder. Does not check that it exists.
   */
  path(relative: string): string;
  /** A bundled file as UTF-8 text, unchanged. Rejects with `ENOENT` when it does not exist. */
  readText(relative: string): Promise<string>;
  /** The children of a bundled folder, sorted by name. Rejects with `ENOENT` when it does not exist. */
  list(relativeDir: string): Promise<ResourceEntry[]>;
}

/**
 * Check a resource path and return its segments. Throws a `RangeError` for an empty, absolute, drive-lettered
 * or backslashed path, and for any `..` segment. A leading `./` and repeated or trailing `/` are accepted.
 */
export function resourceSegments(relative: string): string[] {
  if (relative.includes('\\') || relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) {
    throw new RangeError(`A resource path is relative and uses '/': '${relative}'`);
  }
  const segments = relative.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.includes('..')) {
    throw new RangeError(`A resource path must stay inside the resource root: '${relative}'`);
  }
  return segments;
}
