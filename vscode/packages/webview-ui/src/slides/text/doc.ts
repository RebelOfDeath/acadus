import {
  applyFormat,
  type Atom,
  charAtom,
  commonFormat,
  contextAt,
  type Format,
  type FormatName,
  formatOf,
  indexAt,
  isVisible,
  type Line,
  removeRange,
  visibleLength,
} from './inline';

/** The text of one field: paragraphs, or the items of a list. Every change gives a new document. */

export interface TextLine extends Line {
  /** 0 for a paragraph, from 1 for a list item. */
  level: number;
  ordered: boolean;
  /** Which paragraph or item of the source this line was. */
  from?: number;
}

export interface TextDoc {
  lines: readonly TextLine[];
}

export interface Caret {
  line: number;
  at: number;
}

export interface Selection {
  anchor: Caret;
  focus: Caret;
}

export interface Edited {
  doc: TextDoc;
  selection: Selection;
}

export const caret = (line: number, at: number): Selection => ({
  anchor: { line, at },
  focus: { line, at },
});

const before = (a: Caret, b: Caret) => a.line < b.line || (a.line === b.line && a.at <= b.at);

export const ends = ({ anchor, focus }: Selection): [Caret, Caret] =>
  before(anchor, focus) ? [anchor, focus] : [focus, anchor];

export const isCollapsed = ({ anchor, focus }: Selection): boolean =>
  anchor.line === focus.line && anchor.at === focus.at;

export const lengthOf = (line: Line): number => visibleLength(line.atoms);

export function everything(doc: TextDoc): Selection {
  const last = doc.lines.length - 1;
  return { anchor: { line: 0, at: 0 }, focus: { line: last, at: lengthOf(doc.lines[last]!) } };
}

/** Puts a selection inside a document that may have become shorter. */
export function clamped(doc: TextDoc, selection: Selection): Selection {
  const fit = (c: Caret): Caret => {
    const line = Math.max(0, Math.min(doc.lines.length - 1, c.line));
    return { line, at: Math.max(0, Math.min(lengthOf(doc.lines[line]!), c.at)) };
  };
  return { anchor: fit(selection.anchor), focus: fit(selection.focus) };
}

const replaced = (doc: TextDoc, from: number, to: number, lines: readonly TextLine[]): TextDoc => ({
  lines: [...doc.lines.slice(0, from), ...lines, ...doc.lines.slice(to + 1)],
});

export function remove(doc: TextDoc, selection: Selection): Edited {
  const [start, end] = ends(selection);
  const first = doc.lines[start.line]!;
  if (start.line === end.line) {
    const atoms = removeRange(first.atoms, start.at, end.at);
    return {
      doc: replaced(doc, start.line, start.line, [{ ...first, atoms }]),
      selection: caret(start.line, start.at),
    };
  }
  const last = doc.lines[end.line]!;
  const head = removeRange(first.atoms, start.at, lengthOf(first));
  const tail = removeRange(last.atoms, 0, end.at);
  const atoms = [
    ...head.slice(0, indexAt(head, start.at)),
    ...tail.filter(
      (atom, i) => isVisible(atom) || tail.slice(0, i).some(isVisible) || !isSpaceAtom(atom),
    ),
  ];
  // The line whose text is left keeps its place in the source.
  const keep = start.at === 0 && end.at < lengthOf(last) && lengthOf(first) > 0 ? last : first;
  return {
    doc: replaced(doc, start.line, end.line, [
      { ...keep, level: first.level, ordered: first.ordered, atoms },
    ]),
    selection: caret(start.line, start.at),
  };
}

const isSpaceAtom = (atom: Atom) => /^\s*$/.test(atom.src);

export function insertAtoms(doc: TextDoc, selection: Selection, atoms: readonly Atom[]): Edited {
  const cleared = isCollapsed(selection) ? { doc, selection } : remove(doc, selection);
  const { line, at } = cleared.selection.focus;
  const target = cleared.doc.lines[line]!;
  const index = indexAt(target.atoms, at);
  const next = [...target.atoms.slice(0, index), ...atoms, ...target.atoms.slice(index)];
  return {
    doc: replaced(cleared.doc, line, line, [{ ...target, atoms: next }]),
    selection: caret(line, at + visibleLength(atoms)),
  };
}

/** `format` overrides what the text before the caret has, for a format chosen before typing. */
export function insertText(
  doc: TextDoc,
  selection: Selection,
  text: string,
  format?: Pick<Atom, 'marks' | 'inherited'>,
): Edited {
  let state: Edited = { doc, selection };
  const context = format ?? contextOf(doc, selection);
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((part, i) => {
      if (i > 0) state = split(state.doc, state.selection);
      state = insertAtoms(
        state.doc,
        state.selection,
        [...part].map((char) => charAtom(char === '\t' ? ' ' : char, context)),
      );
    });
  return state;
}

/** The formatting that typing over a selection takes. */
export function contextOf(doc: TextDoc, selection: Selection): Pick<Atom, 'marks' | 'inherited'> {
  const [start, end] = ends(selection);
  const { atoms } = doc.lines[start.line]!;
  if (!isCollapsed({ anchor: start, focus: end })) {
    const first = atoms.filter(isVisible)[start.at];
    if (first) return { marks: first.marks, inherited: first.inherited };
  }
  return contextAt(atoms, indexAt(atoms, start.at));
}

/** Enter: a new paragraph or item. */
export function split(doc: TextDoc, selection: Selection): Edited {
  const cleared = isCollapsed(selection) ? { doc, selection } : remove(doc, selection);
  const { line, at } = cleared.selection.focus;
  const target = cleared.doc.lines[line]!;
  const { level, ordered } = target;
  const lines: TextLine[] =
    at === 0 && lengthOf(target) > 0
      ? [{ level, ordered, atoms: [] }, target]
      : [
          { ...target, atoms: removeRange(target.atoms, at, lengthOf(target)) },
          {
            level,
            ordered,
            atoms: target.atoms.slice(indexAt(target.atoms, at)).filter(isVisible),
          },
        ];
  return { doc: replaced(cleared.doc, line, line, lines), selection: caret(line + 1, 0) };
}

/** Backspace at the start of a line: out one level first, then into the line before. */
export function deleteBackward(doc: TextDoc, selection: Selection): Edited {
  if (!isCollapsed(selection)) return remove(doc, selection);
  const { line, at } = selection.focus;
  if (at > 0) return remove(doc, { anchor: { line, at: at - 1 }, focus: { line, at } });
  if (doc.lines[line]!.level > 1) return indent(doc, selection, -1);
  if (line === 0) return { doc, selection };
  return remove(doc, {
    anchor: { line: line - 1, at: lengthOf(doc.lines[line - 1]!) },
    focus: { line, at },
  });
}

export function deleteForward(doc: TextDoc, selection: Selection): Edited {
  if (!isCollapsed(selection)) return remove(doc, selection);
  const { line, at } = selection.focus;
  if (at < lengthOf(doc.lines[line]!))
    return remove(doc, { anchor: { line, at }, focus: { line, at: at + 1 } });
  if (line === doc.lines.length - 1) return { doc, selection };
  return remove(doc, { anchor: { line, at }, focus: { line: line + 1, at: 0 } });
}

export const MAX_LEVEL = 3;

/** Moves the selected items in or out. An item is at most one level below the one before it. */
export function indent(doc: TextDoc, selection: Selection, step: 1 | -1): Edited {
  const [start, end] = ends(selection);
  const lines = [...doc.lines];
  for (let i = start.line; i <= end.line; i++) {
    const line = lines[i]!;
    if (line.level === 0) continue;
    const most = i === 0 ? 1 : Math.min(MAX_LEVEL, lines[i - 1]!.level + 1);
    const level = Math.max(1, Math.min(most, line.level + step));
    if (level === line.level) continue;
    lines[i] = { ...line, level };
    // What was below a moved item follows, so that no level is skipped.
    for (let j = i + 1; j < lines.length && lines[j]!.level > lines[j - 1]!.level + 1; j++)
      lines[j] = { ...lines[j]!, level: lines[j - 1]!.level + 1 };
  }
  return { doc: { lines }, selection };
}

/** Makes the selected lines items of a list, or paragraphs again. */
export function setList(
  doc: TextDoc,
  selection: Selection,
  kind: 'none' | 'bullets' | 'numbers',
): Edited {
  const [start, end] = ends(selection);
  const lines = doc.lines.map((line, i) => {
    if (i < start.line || i > end.line) return line;
    if (kind === 'none') return { ...line, level: 0, ordered: false };
    return { ...line, level: Math.max(1, line.level), ordered: kind === 'numbers' };
  });
  return { doc: { lines }, selection };
}

function eachLine(
  doc: TextDoc,
  selection: Selection,
  change: (line: TextLine, from: number, to: number) => TextLine,
): TextDoc {
  const [start, end] = ends(selection);
  return {
    lines: doc.lines.map((line, i) => {
      if (i < start.line || i > end.line) return line;
      return change(
        line,
        i === start.line ? start.at : 0,
        i === end.line ? end.at : lengthOf(line),
      );
    }),
  };
}

export function format(
  doc: TextDoc,
  selection: Selection,
  name: FormatName,
  value: string | undefined,
): Edited {
  return {
    doc: eachLine(doc, selection, (line, from, to) =>
      from === to ? line : { ...line, atoms: applyFormat(line.atoms, from, to, name, value) },
    ),
    selection,
  };
}

/** What the selected text has in common, or what typing at the caret would get. */
export function formatAt(doc: TextDoc, selection: Selection): Format {
  if (isCollapsed(selection)) return formatOf(contextOf(doc, selection));
  let common: Format | undefined;
  eachLine(doc, selection, (line, from, to) => {
    if (from === to) return line;
    const own = commonFormat(line.atoms, from, to);
    if (!common) common = own;
    else
      for (const key of Object.keys(common) as FormatName[])
        if (common[key] !== own[key]) delete common[key];
    return line;
  });
  return common ?? {};
}

export function selectedText(doc: TextDoc, selection: Selection): string {
  const parts: string[] = [];
  eachLine(doc, selection, (line, from, to) => {
    parts.push(
      line.atoms
        .filter(isVisible)
        .slice(from, to)
        .map((atom) => (atom.kind === 'value' ? atom.src : atom.text))
        .join(''),
    );
    return line;
  });
  return parts.join('\n');
}

/** The atoms of a selection within one line, for copying with formatting. */
export function selectedAtoms(doc: TextDoc, selection: Selection): Atom[][] {
  const parts: Atom[][] = [];
  eachLine(doc, selection, (line, from, to) => {
    parts.push(line.atoms.filter(isVisible).slice(from, to));
    return line;
  });
  return parts;
}

export const sameDoc = (a: TextDoc, b: TextDoc): boolean =>
  a.lines.length === b.lines.length &&
  a.lines.every((line, i) => {
    const other = b.lines[i]!;
    return (
      line.level === other.level && line.ordered === other.ordered && line.atoms === other.atoms
    );
  });
