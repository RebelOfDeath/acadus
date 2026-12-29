/**
 * Reading TeX source without running it: comments, groups, definitions and the pictures of a document. The
 * picture rules are those of the diagram engine (`scanTikzFigures`), so that a picture found here has the
 * same index as the one the engine draws.
 */

export interface TikzPictureSpan {
  /** Place in the document, from 0. */
  readonly index: number;
  /** Offset of `\begin`. */
  readonly from: number;
  /** Offset after `\end{...}`. */
  readonly to: number;
  /** Line of `\begin` and of `\end`, from 1. */
  readonly startLine: number;
  readonly endLine: number;
}

const PICTURE_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'tikzpicture',
  'tikzpicture*',
  'tikzlayer',
]);
const VERBATIM_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'verbatim',
  'verbatim*',
  'Verbatim',
  'lstlisting',
  'minted',
  'comment',
]);

/** The offset after the control sequence at `at` (`\` plus letters, or one other character). */
function controlEnd(source: string, at: number): number {
  let end = at + 1;
  while (end < source.length && /[A-Za-z@]/.test(source.charAt(end))) end++;
  return end === at + 1 ? Math.min(source.length, at + 2) : end;
}

/** The source with every comment removed. Line breaks stay, so line numbers do not move. */
export function stripComments(source: string): string {
  let out = '';
  let kept = 0;
  for (let at = 0; at < source.length; at++) {
    const char = source[at];
    if (char === '\\') {
      at++;
    } else if (char === '%') {
      out += source.slice(kept, at);
      const end = source.indexOf('\n', at);
      kept = end < 0 ? source.length : end;
      at = kept - 1;
    }
  }
  return out + source.slice(kept);
}

interface Token {
  readonly from: number;
  readonly to: number;
  /** The command with its backslash. */
  readonly name: string;
}

/** Every control sequence outside comments and verbatim text, in order. Send an offset to jump there. */
function* commands(source: string): Generator<Token, void, number | undefined> {
  let at = 0;
  while (at < source.length) {
    const char = source[at];
    if (char === '%') {
      const end = source.indexOf('\n', at);
      at = end < 0 ? source.length : end + 1;
      continue;
    }
    if (char !== '\\') {
      at++;
      continue;
    }
    const to = controlEnd(source, at);
    const name = source.slice(at, to);
    let next = to;
    if (name === '\\verb') {
      const open = source[to] === '*' ? to + 1 : to;
      const close = source.indexOf(source.charAt(open), open + 1);
      next = close < 0 ? source.length : close + 1;
    } else {
      const skipTo: number | undefined = yield { from: at, to, name };
      if (skipTo !== undefined) next = skipTo;
    }
    at = next;
  }
}

/** The environment name of `\begin` or `\end` at `token`, and the offset after its brace. */
function environment(source: string, token: Token): { name: string; to: number } | undefined {
  const match = /^\s*\{\s*([A-Za-z*]+)\s*\}/.exec(source.slice(token.to, token.to + 80));
  return match ? { name: match[1] as string, to: token.to + match[0].length } : undefined;
}

function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let at = source.indexOf('\n'); at >= 0 && at < offset; at = source.indexOf('\n', at + 1))
    line++;
  return line;
}

/** The `tikzpicture` environments of a document, outermost only. */
export function findTikzPictures(source: string): TikzPictureSpan[] {
  const found: TikzPictureSpan[] = [];
  let definitions: Definition[] | undefined;
  let begin: { from: number; name: string } | undefined;
  const scan = commands(source);
  let step = scan.next();
  while (!step.done) {
    const token = step.value;
    let skipTo: number | undefined;
    if (token.name === '\\begin' || token.name === '\\end') {
      const env = environment(source, token);
      if (env && token.name === '\\begin' && VERBATIM_ENVIRONMENTS.has(env.name)) {
        const end = source.indexOf(`\\end{${env.name}}`, env.to);
        skipTo = end < 0 ? source.length : end;
      } else if (env && PICTURE_ENVIRONMENTS.has(env.name)) {
        if (token.name === '\\begin') begin ??= { from: token.from, name: env.name };
        else if (begin?.name === env.name) {
          const { from } = begin;
          begin = undefined;
          // A picture with `#1` inside a macro body is a template and not a picture of the document.
          let template = false;
          if (/(^|[^\\#])#[0-9]/.test(stripComments(source.slice(from, token.from)))) {
            definitions ??= collectDefinitions(source);
            template = definitions.some((d) => d.from < from && from < d.to);
          }
          if (!template) {
            found.push({
              index: found.length,
              from,
              to: env.to,
              startLine: lineOf(source, from),
              endLine: lineOf(source, token.from),
            });
          }
        }
      }
    }
    step = scan.next(skipTo);
  }
  return found;
}

/** The offset after the group opening at `at` (`{` or `[`), or `undefined` when it never closes. */
export function groupEnd(source: string, at: number): number | undefined {
  const open = source[at];
  let depth = 0;
  let braces = 0;
  for (let i = at; i < source.length; i++) {
    const char = source[i];
    if (char === '\\') {
      i++;
    } else if (char === '%') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
    } else if (open === '{') {
      if (char === '{') depth++;
      else if (char === '}' && --depth === 0) return i + 1;
    } else {
      // A `]` inside braces does not end the option list.
      if (char === '{') braces++;
      else if (char === '}') braces--;
      else if (braces === 0 && char === '[') depth++;
      else if (braces === 0 && char === ']' && --depth === 0) return i + 1;
    }
  }
  return undefined;
}

function skipSpace(source: string, at: number): number {
  for (;;) {
    while (at < source.length && /\s/.test(source.charAt(at))) at++;
    if (source[at] !== '%') return at;
    const end = source.indexOf('\n', at);
    at = end < 0 ? source.length : end + 1;
  }
}

/** Required arguments of the commands that define styles, colors, macros or load libraries. */
const DEFINING: Readonly<Record<string, number>> = {
  '\\newcommand': 2,
  '\\renewcommand': 2,
  '\\providecommand': 2,
  '\\DeclareRobustCommand': 2,
  '\\DeclareMathOperator': 2,
  '\\NewDocumentCommand': 3,
  '\\DeclareDocumentCommand': 3,
  '\\newenvironment': 3,
  '\\definecolor': 3,
  '\\providecolor': 3,
  '\\colorlet': 2,
  '\\tikzset': 1,
  '\\tikzstyle': 1,
  '\\pgfplotsset': 1,
  '\\usetikzlibrary': 1,
  '\\usepgflibrary': 1,
  '\\usepgfplotslibrary': 1,
  '\\pgfdeclarelayer': 1,
  '\\pgfsetlayers': 1,
  '\\newlength': 1,
  '\\setlength': 2,
  '\\def': 0,
  '\\edef': 0,
  '\\gdef': 0,
};

/** The offset after one definition whose command ends at `at`. */
function definitionEnd(source: string, name: string, at: number): number | undefined {
  if (source[at] === '*') at++;
  if (name.endsWith('def')) {
    const open = source.indexOf('{', at);
    return open < 0 ? undefined : groupEnd(source, open);
  }
  if (name === '\\tikzstyle') {
    const match = /^\s*(\{[^{}]*\}|[^=+[{}\n]+)\s*\+?=\s*/.exec(source.slice(at));
    if (!match) return undefined;
    const open = at + match[0].length;
    return source[open] === '[' ? groupEnd(source, open) : undefined;
  }
  let required = DEFINING[name] as number;
  let end = at;
  while (required > 0) {
    const next = skipSpace(source, end);
    const char = source[next];
    if (char === '{' || char === '[') {
      const close = groupEnd(source, next);
      if (close === undefined) return undefined;
      end = close;
      if (char === '{') required--;
    } else if (char === '\\') {
      // `\newcommand\name`, `\newlength\name`, `\setlength\name{...}`.
      end = controlEnd(source, next);
      required--;
    } else {
      return undefined;
    }
  }
  return end;
}

export interface Definition {
  readonly from: number;
  readonly to: number;
  readonly command: string;
  readonly text: string;
}

/**
 * The definitions of `source` that are not inside another group: macros, colors, styles, lengths, layers and
 * library loads. Definitions inside the spans of `skip` (other pictures) stay local to them and are left out.
 */
export function collectDefinitions(
  source: string,
  skip: readonly { from: number; to: number }[] = [],
): Definition[] {
  const found: Definition[] = [];
  let depth = 0;
  let counted = 0;
  const braces = (to: number): void => {
    for (let i = counted; i < to; i++) {
      const char = source[i];
      if (char === '\\') i++;
      else if (char === '%') {
        const end = source.indexOf('\n', i);
        i = end < 0 ? to : end;
      } else if (char === '{') depth++;
      else if (char === '}') depth = Math.max(0, depth - 1);
    }
    counted = to;
  };
  const scan = commands(source);
  let step = scan.next();
  while (!step.done) {
    const token = step.value;
    let skipTo: number | undefined;
    const inside = skip.find((s) => token.from >= s.from && token.from < s.to);
    if (inside) {
      braces(token.from);
      counted = inside.to;
      skipTo = inside.to;
    } else if (Object.hasOwn(DEFINING, token.name)) {
      braces(token.from);
      const end = depth === 0 ? definitionEnd(source, token.name, token.to) : undefined;
      if (end !== undefined) {
        found.push({
          from: token.from,
          to: end,
          command: token.name,
          text: source.slice(token.from, end),
        });
        counted = end;
        skipTo = end;
      }
    }
    step = scan.next(skipTo);
  }
  return found;
}

/** Offset of the first uncommented `\begin{document}`, or `-1`. */
export function documentStart(source: string): number {
  for (const token of commands(source)) {
    if (token.name === '\\begin' && environment(source, token)?.name === 'document')
      return token.from;
  }
  return -1;
}

/** Whether the source brings its own preamble. */
export function hasOwnPreamble(source: string): boolean {
  return /\\documentclass/.test(stripComments(source)) && documentStart(source) >= 0;
}

/**
 * `source` with everything outside `keep` turned into comment lines, so that a line of the result is the same
 * line of the document and an error TeX reports there needs no translation.
 */
export function keepLines(source: string, keep: readonly { from: number; to: number }[]): string {
  const spans = [...keep].sort((a, b) => a.from - b.from);
  const lines: string[] = [];
  let offset = 0;
  for (const line of source.split('\n')) {
    const end = offset + line.length;
    let text = '';
    for (const span of spans) {
      if (span.to <= offset || span.from > end) continue;
      text += source.slice(Math.max(span.from, offset), Math.min(span.to, end));
    }
    lines.push(text === '' ? '%' : text);
    offset = end + 1;
  }
  return lines.join('\n');
}

/** The names `\includegraphics` and `\pgfimage` are given, as written, in order and without repeats. */
export function graphicsNames(source: string): string[] {
  const text = stripComments(source);
  const names = new Set<string>();
  const pattern =
    /\\(?:includegraphics\*?|pgfimage)\s*(?:<[^<>]*>\s*)?(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g;
  for (const match of text.matchAll(pattern)) {
    const name = (match[1] as string).trim();
    if (name) names.add(name);
  }
  return [...names];
}

/** The folders of `\graphicspath{{a/}{b/}}`, the last declaration winning. Each ends in `/`. */
export function graphicsPaths(source: string): string[] {
  const text = stripComments(source);
  let folders: string[] = [];
  for (const match of text.matchAll(/\\graphicspath\s*(?=\{)/g)) {
    const open = match.index + match[0].length;
    const end = groupEnd(text, open);
    if (end === undefined) continue;
    folders = [...text.slice(open + 1, end - 1).matchAll(/\{([^{}]*)\}/g)]
      .map((m) => (m[1] as string).trim())
      .filter((folder) => folder !== '')
      .map((folder) => (folder.endsWith('/') ? folder : `${folder}/`));
  }
  return folders;
}
