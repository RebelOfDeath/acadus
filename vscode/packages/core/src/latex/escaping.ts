const ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash ',
  '%': '\\%',
  $: '\\$',
  '#': '\\#',
  '&': '\\&',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

/**
 * A value as LaTeX text: `\` `%` `$` `#` `&` `_` `{` `}` `~` `^` are escaped.
 *
 * FIXED (L1): the Kotlin version replaced the backslash first (`\textbackslash{}`) and then escaped the
 * braces of that replacement, so `a\b` was written as `a\textbackslash\{\}b`, which LaTeX prints as
 * `a\{}b`, and `unescapeFromLaTeX` could not reverse it. Its last step, which was meant to turn
 * `\textbackslash{}` into `\textbackslash ` and never matched, shows the intended form: a backslash is
 * written as `\textbackslash ` (the space ends the control word, TeX skips it). That form has no brace, so
 * the values reader, which ends a value at the first `}`, reads it whole. One pass over the characters keeps
 * the other replacements from touching it. Every other character is escaped as before, so the output for a
 * value without a backslash is byte for byte what Kotlin wrote.
 */
export function escapeForLaTeX(value: string): string {
  return value.replace(/[\\%$#&_{}~^]/g, (char) => ESCAPES[char] ?? char);
}

/**
 * Alternatives are tried left to right at each position. The form `\textbackslash\{\}` is what the Kotlin
 * plugin wrote for a backslash; reading it keeps those files readable.
 */
const UNESCAPE =
  /\\textbackslash\\\{\\\}|\\textbackslash\{\}|\\textasciitilde\{\}|\\textasciicircum\{\}|\\textbackslash |\\[%$#&_{}]/g;

const UNESCAPED: Readonly<Record<string, string>> = {
  '\\textbackslash\\{\\}': '\\',
  '\\textbackslash{}': '\\',
  '\\textbackslash ': '\\',
  '\\textasciitilde{}': '~',
  '\\textasciicircum{}': '^',
};

/** Reverses {@link escapeForLaTeX}, in one pass. Also reads `\textbackslash{}` and the form the Kotlin plugin wrote for a backslash. */
export function unescapeFromLaTeX(value: string): string {
  return value.replace(UNESCAPE, (match) => UNESCAPED[match] ?? match.slice(1));
}
