/**
 * `FileSystems.getDefault().getPathMatcher("glob:<pattern>")` for `/` separated relative paths, as the
 * inputs hash uses it (`docs/agents/exp/run-format.md` of acadus-exp, "The inputs hash"). Translated from
 * `sun.nio.fs.Globs.toUnixRegexPattern`: `*` and `?` stay inside one path segment, `**` crosses `/`,
 * `[abc]`, `[a-c]` and `[!a-c]` are classes that never match `/`, `{a,b}` alternates (no nesting), and `\`
 * escapes. A pattern the JDK refuses throws a {@link GlobSyntaxError}.
 */
export class GlobSyntaxError extends Error {}

function isGlobMeta(c: string): boolean {
  return '\\*?[{'.includes(c);
}

function isRegexMeta(c: string): boolean {
  return '.^$+{[]|()'.includes(c);
}

/** A literal character for a JavaScript `u` regular expression. */
function literal(c: string): string {
  return '^$\\.*+?()[]{}|/'.includes(c) ? `\\${c}` : c;
}

function nextChar(glob: string, i: number): string {
  return i < glob.length ? glob.charAt(i) : '';
}

/** The regular expression source of `glob` (to be used with the `u` flag). */
export function globToRegexSource(glob: string): string {
  let inGroup = false;
  let out = '^';
  let i = 0;
  while (i < glob.length) {
    let c = glob.charAt(i++);
    switch (c) {
      case '\\': {
        if (i === glob.length)
          throw new GlobSyntaxError(`No character to escape near index ${i - 1}\n${glob}`);
        const next = glob.charAt(i++);
        out += isGlobMeta(next) || isRegexMeta(next) ? `\\${next}` : literal(next);
        break;
      }
      case '[': {
        out += '(?!/)[';
        if (nextChar(glob, i) === '^') {
          out += '\\^';
          i++;
        } else {
          if (nextChar(glob, i) === '!') {
            out += '^';
            i++;
          }
          if (nextChar(glob, i) === '-') {
            out += '-';
            i++;
          }
        }
        let hasRangeStart = false;
        let last = '';
        c = '';
        while (i < glob.length) {
          c = glob.charAt(i++);
          if (c === ']') break;
          if (c === '/')
            throw new GlobSyntaxError(
              `Explicit 'name separator' in class near index ${i - 1}\n${glob}`,
            );
          if (c === '\\' || c === '[') out += '\\';
          out += c;
          if (c === '-') {
            if (!hasRangeStart)
              throw new GlobSyntaxError(`Invalid range near index ${i - 1}\n${glob}`);
            c = nextChar(glob, i++);
            if (c === '' || c === ']') break;
            if (c < last) throw new GlobSyntaxError(`Invalid range near index ${i - 3}\n${glob}`);
            out += c === '\\' || c === '[' ? `\\${c}` : c;
            hasRangeStart = false;
          } else {
            hasRangeStart = true;
            last = c;
          }
        }
        if (c !== ']') throw new GlobSyntaxError(`Missing ']' near index ${i - 1}\n${glob}`);
        out += ']';
        break;
      }
      case '{':
        if (inGroup) throw new GlobSyntaxError(`Cannot nest groups near index ${i - 1}\n${glob}`);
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
        if (nextChar(glob, i) === '*') {
          out += '.*';
          i++;
        } else out += '[^/]*';
        break;
      case '?':
        out += '[^/]';
        break;
      default:
        out += literal(c);
    }
  }
  if (inGroup) throw new GlobSyntaxError(`Missing '}' near index ${i - 1}\n${glob}`);
  return `${out}$`;
}

/** A matcher for `glob` over relative paths with `/` separators. */
export function globMatcher(glob: string): (relativePath: string) => boolean {
  let regex: RegExp;
  try {
    regex = new RegExp(globToRegexSource(glob), 'u');
  } catch (error) {
    if (error instanceof GlobSyntaxError) throw error;
    throw new GlobSyntaxError(`Invalid glob '${glob}': ${(error as Error).message}`);
  }
  return (relativePath) => regex.test(relativePath);
}
