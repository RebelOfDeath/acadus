/**
 * The `glob:` syntax of the JDK's `FileSystem.getPathMatcher`, on `/`-separated relative paths. Kotlin:
 * `dependentsOf` matches each input that holds `*`, `?` or `[` this way.
 *
 * - `*` matches within one path segment, `**` across segments;
 * - `?` matches one character that is not `/`;
 * - `[abc]`, `[a-z]`, `[!a-z]` match one character that is not `/`;
 * - `{a,b}` matches one of the alternatives (no nesting);
 * - `\` escapes the next character.
 *
 * A pattern the JDK rejects (an unclosed `[` or `{`, a range going backwards, nested groups) matches
 * nothing, as the Kotlin code's `runCatching { ... }.getOrDefault(false)` does. Differences from the JDK that
 * remain: `.` in `**` does not match `\u0085`. A path is normalised as `Paths.get` does (repeated and trailing
 * separators dropped).
 */

const REGEX_META = '.^$+{[]|()';
const GLOB_META = '\\*?[{';

function escapeRegex(ch: string): string {
  return REGEX_META.includes(ch) || ch === '\\' ? `\\${ch}` : ch;
}

class GlobSyntaxError extends Error {}

function toRegexSource(glob: string): string {
  let inGroup = false;
  let out = '^';
  let i = 0;
  while (i < glob.length) {
    const c = glob.charAt(i++);
    switch (c) {
      case '\\': {
        if (i === glob.length) throw new GlobSyntaxError('No character to escape');
        const next = glob.charAt(i++);
        out += GLOB_META.includes(next) || REGEX_META.includes(next) ? `\\${next}` : next;
        break;
      }
      case '/':
        out += '/';
        break;
      case '[': {
        // A class never matches the name separator.
        out += '(?:(?!/)[';
        if (glob.charAt(i) === '^') {
          out += '\\^';
          i++;
        } else {
          if (glob.charAt(i) === '!') {
            out += '^';
            i++;
          }
          if (glob.charAt(i) === '-') {
            out += '-';
            i++;
          }
        }
        let hasRangeStart = false;
        let last = '';
        let ch = '';
        while (i < glob.length) {
          ch = glob.charAt(i++);
          if (ch === ']') break;
          if (ch === '/') throw new GlobSyntaxError("Explicit 'name separator' in class");
          if (ch === '\\' || ch === '[' || (ch === '&' && glob.charAt(i) === '&')) out += '\\';
          out += ch === ']' ? '\\]' : ch;
          if (ch === '-') {
            if (!hasRangeStart) throw new GlobSyntaxError('Invalid range');
            const end = glob.charAt(i++);
            if (end === '' || end === ']') {
              ch = end;
              break;
            }
            if (end < last) throw new GlobSyntaxError('Invalid range');
            out += end === '\\' || end === '[' ? `\\${end}` : end;
            hasRangeStart = false;
          } else {
            hasRangeStart = true;
            last = ch;
          }
        }
        if (ch !== ']') throw new GlobSyntaxError("Missing ']'");
        out += '])';
        break;
      }
      case '{':
        if (inGroup) throw new GlobSyntaxError('Cannot nest groups');
        out += '(?:(?:';
        inGroup = true;
        break;
      case '}':
        if (inGroup) {
          out += '))';
          inGroup = false;
        } else out += '\\}';
        break;
      case ',':
        out += inGroup ? ')|(?:' : ',';
        break;
      case '*':
        if (glob.charAt(i) === '*') {
          out += '.*';
          i++;
        } else out += '[^/]*';
        break;
      case '?':
        out += '[^/]';
        break;
      default:
        out += escapeRegex(c);
    }
  }
  if (inGroup) throw new GlobSyntaxError("Missing '}'");
  return `${out}$`;
}

/** What `Paths.get(path)` does to a relative path's text: repeated separators collapse and a trailing one goes. */
function normalizePath(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

/** A matcher for `glob`, or `null` when the JDK would reject the pattern. */
export function compileGlob(glob: string): ((path: string) => boolean) | null {
  try {
    const regex = new RegExp(toRegexSource(glob));
    return (path) => regex.test(normalizePath(path));
  } catch {
    return null;
  }
}

/** Whether an input names a pattern: it holds `*`, `?` or `[`. Kotlin: the check in `dependentsOf`. */
export function isGlobInput(input: string): boolean {
  return input.includes('*') || input.includes('?') || input.includes('[');
}
