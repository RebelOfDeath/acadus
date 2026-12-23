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

/** The sizes LaTeX's standard classes give the size commands in pt, by class option. */
const CLASS_SIZES: Record<'11pt' | '12pt', Record<string, number>> = {
  '11pt': {
    tiny: 6,
    scriptsize: 8,
    footnotesize: 9,
    small: 10,
    normalsize: 10.95,
    large: 12,
    Large: 14.4,
    LARGE: 17.28,
    huge: 20.74,
    Huge: 24.88,
  },
  '12pt': {
    tiny: 6,
    scriptsize: 8,
    footnotesize: 10,
    small: 10.95,
    normalsize: 12,
    large: 14.4,
    Large: 17.28,
    LARGE: 20.74,
    huge: 24.88,
    Huge: 24.88,
  },
};

export interface DocumentFont {
  initialFont: string;
  namedFontSizes: Record<string, number>;
  /** The same sizes with their line heights, for the size commands inside node text. */
  textSizes: Record<string, { sizePt: number; baselineSkipPt: number }>;
}

/**
 * The text sizes of a document whose class is set in 11 or 12 pt, so that nodes have the size TeX gives them.
 * Undefined for 10 pt, which the engine assumes. `beamer` sets 11 pt unless told otherwise.
 */
export function documentFont(document: string): DocumentFont | undefined {
  const found = /^[^%\n]*?\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/m.exec(document);
  if (!found) return undefined;
  const options = (found[1] ?? '').split(',').map((option) => option.trim());
  const size =
    options.find((option) => option === '10pt' || option === '11pt' || option === '12pt') ??
    (found[2]?.trim() === 'beamer' ? '11pt' : '10pt');
  if (size !== '11pt' && size !== '12pt') return undefined;
  const namedFontSizes = CLASS_SIZES[size];
  const normal = namedFontSizes['normalsize'] as number;
  return {
    initialFont: `\\fontsize{${normal}}{${size === '11pt' ? 13.6 : 14.5}}\\selectfont`,
    namedFontSizes,
    textSizes: Object.fromEntries(
      Object.entries(namedFontSizes).map(([name, sizePt]) => [
        name,
        { sizePt, baselineSkipPt: Math.round(sizePt * 12) / 10 },
      ]),
    ),
  };
}
