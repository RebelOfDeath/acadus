import { globMatcher } from '../runformat/globMatcher';

/**
 * The `glob:` syntax of the JDK's `FileSystem.getPathMatcher`, on `/`-separated relative paths. Kotlin:
 * `dependentsOf` matches each input that holds `*`, `?` or `[` this way. The translation is the one the inputs
 * hash uses (`runformat/globMatcher.ts`, from `sun.nio.fs.Globs`).
 *
 * A pattern the JDK rejects (an unclosed `[` or `{`, a range going backwards, nested groups) matches nothing, as
 * the Kotlin code's `runCatching { ... }.getOrDefault(false)` does. A path is normalised as `Paths.get` does
 * (repeated and trailing separators dropped).
 */

/** What `Paths.get(path)` does to a relative path's text: repeated separators collapse and a trailing one goes. */
function normalizePath(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

/** A matcher for `glob`, or `null` when the JDK would reject the pattern. */
export function compileGlob(glob: string): ((path: string) => boolean) | null {
  try {
    const matches = globMatcher(glob);
    return (path) => matches(normalizePath(path));
  } catch {
    return null;
  }
}

/** Whether an input names a pattern: it holds `*`, `?` or `[`. Kotlin: the check in `dependentsOf`. */
export function isGlobInput(input: string): boolean {
  return input.includes('*') || input.includes('?') || input.includes('[');
}
