/**
 * Where the pictures of a document are. The rules are those of `findTikzPictures` in core, and a test compares
 * the two, because `figureIndex` opens a picture in the diagram editor.
 */
import { controlEnd, groupEnd, stripComments } from './tex';

const PICTURES: ReadonlySet<string> = new Set(['tikzpicture', 'tikzpicture*', 'tikzlayer']);
const SKIPPED: ReadonlySet<string> = new Set([
  'verbatim',
  'verbatim*',
  'Verbatim',
  'lstlisting',
  'minted',
  'comment',
]);
const DEFINING =
  /\\(?:(?:re|provide)?newcommand|providecommand|DeclareRobustCommand|(?:New|Declare)DocumentCommand|newenvironment|tikzset|[eg]?def|tikzstyle|pgfplotsset)(?![A-Za-z@])/g;

function definitionSpans(source: string): { from: number; to: number }[] {
  const spans: { from: number; to: number }[] = [];
  for (const match of source.matchAll(DEFINING)) {
    let at = match.index + match[0].length;
    const line = at;
    for (;;) {
      while (/[\s*]/.test(source.charAt(at))) at++;
      const char = source[at];
      if (char === '{' || char === '[') {
        const end = groupEnd(source, at);
        if (end === undefined) break;
        at = end;
      } else if (char === '\\') at = controlEnd(source, at);
      else if (char === '#') at += 2;
      else break;
    }
    if (at > line) spans.push({ from: match.index, to: at });
  }
  return spans;
}

/** The offset of `\begin` of each picture, outermost only, in order. */
export function pictureOffsets(source: string): number[] {
  const found: number[] = [];
  if (!source.includes('tikz')) return found;
  let definitions: { from: number; to: number }[] | undefined;
  let begin: { from: number; name: string } | undefined;
  const pattern =
    /\\(?:(begin|end)(?![A-Za-z@])\s*\{\s*([A-Za-z*]+)\s*\}|verb(?![A-Za-z@])\*?(.)|[A-Za-z@]+|[^])|%/g;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    if (match[0] === '%') {
      const end = source.indexOf('\n', match.index);
      if (end < 0) break;
      pattern.lastIndex = end + 1;
    } else if (match[3] !== undefined) {
      const end = source.indexOf(match[3], pattern.lastIndex);
      if (end < 0) break;
      pattern.lastIndex = end + 1;
    } else if (match[1] === 'begin' && SKIPPED.has(match[2] as string)) {
      const end = source.indexOf(`\\end{${match[2]}}`, pattern.lastIndex);
      if (end < 0) break;
      pattern.lastIndex = end;
    } else if (match[2] && PICTURES.has(match[2])) {
      if (match[1] === 'begin') begin ??= { from: match.index, name: match[2] };
      else if (begin?.name === match[2]) {
        const { from } = begin;
        begin = undefined;
        // A picture with `#1` inside a macro body is a template and not a picture of the document.
        let template = false;
        if (/(^|[^\\#])#[0-9]/.test(stripComments(source.slice(from, match.index)))) {
          definitions ??= definitionSpans(source);
          template = definitions.some((span) => span.from < from && from < span.to);
        }
        if (!template) found.push(from);
      }
    }
  }
  return found;
}
