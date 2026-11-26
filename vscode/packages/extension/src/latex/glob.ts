import type { TexExclusion } from '@acadus/core';

/**
 * A pattern of `files.exclude` or `search.exclude` as a regular expression over a project-relative path with
 * `/`. Supports `**` (any folders), `*` and `?` (within one name), `[abc]` and `[!abc]`, and `{a,b}`
 * alternatives, which is the subset those settings use in practice. A pattern without `/` matches a name at
 * any depth, as the editor's own matcher does for `*.log` or `node_modules`.
 */
export function globToRegExp(pattern: string): RegExp {
  let source = '';
  let braces = 0;
  const text = pattern.replaceAll('\\', '/');
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (char === '*') {
      if (text.charAt(i + 1) === '*') {
        const atStart = i === 0 || text.charAt(i - 1) === '/';
        i += 1;
        if (text.charAt(i + 1) === '/' && atStart) {
          i += 1;
          source += '(?:.*/)?';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else if (char === '{') {
      braces += 1;
      source += '(?:';
    } else if (char === '}' && braces > 0) {
      braces -= 1;
      source += ')';
    } else if (char === ',' && braces > 0) {
      source += '|';
    } else if (char === '[') {
      const end = text.indexOf(']', i + 1);
      if (end < 0) {
        source += '\\[';
      } else {
        let body = text.slice(i + 1, end);
        const negate = body.startsWith('!') || body.startsWith('^');
        if (negate) body = body.slice(1);
        source += `[${negate ? '^' : ''}${body.replaceAll('\\', '\\\\')}]`;
        i = end;
      }
    } else if ('.+^$()|]'.includes(char)) {
      source += `\\${char}`;
    } else {
      source += char;
    }
  }
  const anchored = text.includes('/') ? `^${source}$` : `^(?:.*/)?${source}$`;
  return new RegExp(anchored);
}

/** The enabled patterns of an exclude setting (a value of `true`; conditional entries are not supported and count as off). */
export function enabledPatterns(setting: Readonly<Record<string, unknown>> | undefined): string[] {
  return Object.entries(setting ?? {})
    .filter(([, enabled]) => enabled === true)
    .map(([pattern]) => pattern);
}

/**
 * The predicate for `TexFiles.setExclusion`: true for a file or folder that `files.exclude` or
 * `search.exclude` hides. A folder that matches is skipped with everything below it, because the walk does
 * not enter it.
 */
export function excludePredicate(
  ...settings: (Readonly<Record<string, unknown>> | undefined)[]
): TexExclusion | undefined {
  const expressions = settings.flatMap((setting) => enabledPatterns(setting)).map(globToRegExp);
  if (expressions.length === 0) return undefined;
  return (relativePath) => {
    const normalized = relativePath.replaceAll('\\', '/').replace(/^\.\//, '');
    return expressions.some((expression) => expression.test(normalized));
  };
}
