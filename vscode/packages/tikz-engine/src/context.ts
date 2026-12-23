// The engine expands macros itself. A venue style such as icml2026.sty defines `\small` in terms of `\small`,
// which TeX handles and the engine would expand for ever, so such definitions are blanked before it reads them.

/** The engine knows the sizes of these itself. */
const SIZES =
  /^(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|@normalsize|normalfont)$/;

const DEFINITION =
  /\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|[gex]?def)(?![A-Za-z@])\*?\s*\{?\s*\\([A-Za-z@]+)/g;

/** Past the `{...}` group that starts at or after `from`, or the end of the text. */
function afterGroup(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const char = text[i];
    if (char === '\\') i++;
    else if (char === '%') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (char === '{') depth++;
    else if (char === '}' && depth > 0 && --depth === 0) return i + 1;
  }
  return text.length;
}

/**
 * `context` without definitions of font sizes and of macros that call themselves. They become spaces, so that
 * offsets and line numbers stay.
 */
export function engineContext(context: string): string {
  let out = context;
  for (const match of context.matchAll(DEFINITION)) {
    const name = match[1]!;
    let body = match.index + match[0].length;
    // `\newcommand{\name}[2][default]{...}`: the closing brace of the name and the arguments come first.
    body += /^\s*\}?\s*(\[[^\]]*\]\s*)*/.exec(context.slice(body))![0].length;
    const end = afterGroup(context, body);
    const calls = new RegExp(`\\\\${name}(?![A-Za-z@])`);
    const open = context.indexOf('{', body);
    if (!SIZES.test(name) && !(open >= 0 && calls.test(context.slice(open, end)))) continue;
    out =
      out.slice(0, match.index) +
      out.slice(match.index, end).replace(/[^\n]/g, ' ') +
      out.slice(end);
  }
  return out;
}
