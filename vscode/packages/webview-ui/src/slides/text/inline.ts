/**
 * A line of LaTeX text as the rich text field shows it: characters, each with the source it came from and the
 * formatting around it. Writing a line back keeps the source of everything that did not change.
 */
import {
  ACCENTS,
  commentEnd,
  controlEnd,
  environmentName,
  groupEnd,
  isSpace,
  TEXT_SYMBOLS,
  VERB_COMMANDS,
  verbEnd,
} from '../engine';

export type FormatName =
  'bold' | 'italic' | 'underline' | 'mono' | 'alert' | 'color' | 'size' | 'link';
export type Format = Partial<Record<FormatName, string>>;

/** A group in the source around some characters: `\textbf{...}`, `{\large ...}`. */
export interface Mark {
  readonly open: string;
  readonly close: string;
  readonly format: Format;
}

export interface Atom {
  /**
   * `hidden` atoms take no room: declarations such as `\centering`, comments, spaces at the ends. `token` is LaTeX
   * that is shown as one piece.
   */
  readonly kind: 'char' | 'break' | 'token' | 'value' | 'hidden';
  readonly text: string;
  readonly src: string;
  readonly marks: readonly Mark[];
  /** Formatting that declarations before it set, for the look only. */
  readonly inherited: Format;
}

export interface Line {
  atoms: Atom[];
  /** The source the line was read from. */
  origin?: { readonly src: string; readonly atoms: readonly Atom[] };
}

const WRAPPERS: Record<string, Format> = {
  textbf: { bold: 'textbf' },
  textit: { italic: 'textit' },
  textsl: { italic: 'textsl' },
  emph: { italic: 'emph' },
  underline: { underline: 'underline' },
  uline: { underline: 'uline' },
  texttt: { mono: 'texttt' },
  alert: { alert: 'alert' },
  structure: {},
  textrm: {},
  textsf: {},
  textsc: {},
  textnormal: {},
  textmd: {},
  textup: {},
  mbox: {},
  only: {},
  uncover: {},
  onslide: {},
  visible: {},
  invisible: {},
  textcolor: {},
  href: {},
};

const DECLARATIONS: Record<string, Format> = {
  bfseries: { bold: 'textbf' },
  itshape: { italic: 'textit' },
  em: { italic: 'emph' },
  slshape: { italic: 'textsl' },
  ttfamily: { mono: 'texttt' },
  rmfamily: {},
  sffamily: {},
  scshape: {},
  normalfont: {},
  centering: {},
  raggedright: {},
  raggedleft: {},
  noindent: {},
  tiny: { size: 'tiny' },
  scriptsize: { size: 'scriptsize' },
  footnotesize: { size: 'footnotesize' },
  small: { size: 'small' },
  normalsize: { size: 'normalsize' },
  large: { size: 'large' },
  Large: { size: 'Large' },
  LARGE: { size: 'LARGE' },
  huge: { size: 'huge' },
  Huge: { size: 'Huge' },
};

export const SIZES = [
  'tiny',
  'scriptsize',
  'footnotesize',
  'small',
  'normalsize',
  'large',
  'Large',
  'LARGE',
  'huge',
  'Huge',
] as const;

const ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '%': '\\%',
  '&': '\\&',
  '#': '\\#',
  _: '\\_',
  $: '\\$',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
  '<': '\\textless{}',
  '>': '\\textgreater{}',
  '|': '\\textbar{}',
  '\u00a0': '~',
  '\u2026': '\\dots{}',
};

/** The LaTeX of a typed character. */
export function escapeChar(char: string): string {
  return ESCAPES[char] ?? char;
}

export const escapeText = (text: string): string => [...text].map(escapeChar).join('');

export function charAtom(text: string, like?: Pick<Atom, 'marks' | 'inherited'>): Atom {
  return {
    kind: text === '\n' ? 'break' : 'char',
    text,
    src: text === '\n' ? '\\\\\n' : escapeChar(text),
    marks: like?.marks ?? [],
    inherited: like?.inherited ?? {},
  };
}

const VALUE = /^\\acadusvalue\s*\{([^{}]*)\}$/;

export function valueAtom(id: string, like?: Pick<Atom, 'marks' | 'inherited'>): Atom {
  return {
    kind: 'value',
    text: id,
    src: `\\acadusvalue{${id}}`,
    marks: like?.marks ?? [],
    inherited: like?.inherited ?? {},
  };
}

export function tokenAtom(src: string, like?: Pick<Atom, 'marks' | 'inherited'>): Atom {
  const value = VALUE.exec(src);
  if (value) return valueAtom(value[1]!.trim(), like);
  return {
    kind: 'token',
    text: src,
    src,
    marks: like?.marks ?? [],
    inherited: like?.inherited ?? {},
  };
}

/** The formatting of an atom: what its groups say, the innermost last. */
export function formatOf(atom: Pick<Atom, 'marks' | 'inherited'>): Format {
  return Object.assign({}, atom.inherited, ...atom.marks.map((mark) => mark.format)) as Format;
}

const LIGATURES: [string, string][] = [
  ['---', '\u2014'],
  ['--', '\u2013'],
  ['``', '\u201c'],
  ["''", '\u201d'],
  ['`', '\u2018'],
  ["'", '\u2019'],
];

export function parseInline(source: string): Atom[] {
  const atoms: Atom[] = [];
  read(source, 0, source.length, [], {}, atoms);
  // Spaces at the ends of a line do not print.
  hideEnds(atoms);
  return atoms;
}

function hideEnds(atoms: Atom[]): void {
  const hide = (from: number, step: number) => {
    for (let i = from; i >= 0 && i < atoms.length; i += step) {
      const atom = atoms[i]!;
      if (atom.kind === 'hidden') continue;
      if (atom.kind !== 'char' || !/^\s+$/.test(atom.src)) break;
      atoms[i] = { ...atom, kind: 'hidden', text: '' };
    }
  };
  hide(0, 1);
  hide(atoms.length - 1, -1);
}

function read(
  source: string,
  from: number,
  to: number,
  marks: readonly Mark[],
  inherited: Format,
  out: Atom[],
): void {
  let at = from;
  let format = inherited;
  const push = (kind: Atom['kind'], text: string, end: number) => {
    out.push({ kind, text, src: source.slice(at, end), marks, inherited: format });
    at = end;
  };
  /** A group whose content starts at `inner` and ends before the brace at `end - 1`. */
  const group = (inner: number, end: number, own: Format) => {
    const mark: Mark = { open: source.slice(at, inner), close: '}', format: own };
    const before = out.length;
    read(source, inner, end - 1, [...marks, mark], format, out);
    if (out.length === before) {
      // An empty group, as in `\dots{}`, has no character to carry it.
      out.push({ kind: 'hidden', text: '', src: source.slice(at, end), marks, inherited: format });
    }
    at = end;
  };

  while (at < to) {
    const code = source.charCodeAt(at);
    const char = source[at]!;
    if (char === '%') push('hidden', '', Math.min(to, commentEnd(source, at)));
    else if (isSpace(code)) {
      let end = at;
      while (end < to && isSpace(source.charCodeAt(end))) end++;
      push('char', ' ', end);
    } else if (char === '~') push('char', '\u00a0', at + 1);
    else if (char === '{') {
      const end = groupEnd(source, at, to);
      if (end === undefined) return push('token', source.slice(at, to), to);
      const { inner, own } = declarations(source, at + 1, end - 1);
      group(inner, end, own);
    } else if (char === '$') {
      const display = source[at + 1] === '$';
      const end = mathEnd(source, at + (display ? 2 : 1), to, display ? '$$' : '$');
      push('token', source.slice(at, end), end);
    } else if (char === '\\') {
      const nameEnd = Math.min(to, controlEnd(source, at));
      const name = source.slice(at + 1, nameEnd);
      if (name === '\\' || name === 'newline' || name === 'linebreak') {
        let end = nameEnd;
        if (source[end] === '*') end++;
        if (source[end] === '[') end = groupEnd(source, end, to) ?? end;
        while (end < to && isSpace(source.charCodeAt(end))) end++;
        push('break', '\n', end);
      } else if (name === '(' || name === '[') {
        const close = source.indexOf(name === '(' ? '\\)' : '\\]', nameEnd);
        const end = close < 0 || close + 2 > to ? to : close + 2;
        push('token', source.slice(at, end), end);
      } else if (name in DECLARATIONS) {
        const own = DECLARATIONS[name]!;
        let end = nameEnd;
        while (end < to && isSpace(source.charCodeAt(end))) end++;
        push('hidden', '', end);
        format = name === 'normalfont' ? {} : { ...format, ...own };
      } else if (name === 'color' && source[nameEnd] === '{') {
        const end = groupEnd(source, nameEnd, to);
        if (end === undefined) return push('token', source.slice(at, to), to);
        const color = source.slice(nameEnd + 1, end - 1);
        let after = end;
        while (after < to && isSpace(source.charCodeAt(after))) after++;
        push('hidden', '', after);
        format = { ...format, color };
      } else if (name in WRAPPERS) {
        const opened = wrapper(source, at, nameEnd, name, to);
        if (opened) group(opened.inner, opened.end, opened.own);
        else push('token', source.slice(at, nameEnd), nameEnd);
      } else if (name in ACCENTS && accent(source, nameEnd, to, name)) {
        const { end, text } = accent(source, nameEnd, to, name)!;
        push('char', text, end);
      } else if (name in TEXT_SYMBOLS && [...TEXT_SYMBOLS[name]!].length <= 1) {
        let end = nameEnd;
        // A command eats the spaces after it. An empty group after it ends it.
        if (/^[A-Za-z@]+$/.test(name)) {
          if (source.startsWith('{}', end) && end + 2 <= to) end += 2;
          else while (end < to && isSpace(source.charCodeAt(end))) end++;
        }
        const text = TEXT_SYMBOLS[name]!;
        push(text === '' ? 'hidden' : 'char', text, end);
      } else {
        const end = tokenEnd(source, at, nameEnd, name, to);
        const value = VALUE.exec(source.slice(at, end));
        push(value ? 'value' : 'token', value ? value[1]!.trim() : source.slice(at, end), end);
      }
    } else {
      const ligature = LIGATURES.find(
        ([src]) => source.startsWith(src, at) && at + src.length <= to,
      );
      if (ligature) push('char', ligature[1], at + ligature[0].length);
      else {
        const text = String.fromCodePoint(source.codePointAt(at)!);
        push('char', text, at + text.length);
      }
    }
  }
}

/** The declarations a group starts with, which act as its formatting. */
function declarations(source: string, from: number, to: number): { inner: number; own: Format } {
  const own: Format = {};
  let inner = from;
  while (source[inner] === '\\' && inner < to) {
    const end = controlEnd(source, inner);
    const name = source.slice(inner + 1, end);
    let next = end;
    if (name === 'color' && source[end] === '{') {
      const close = groupEnd(source, end, to);
      if (close === undefined) break;
      own.color = source.slice(end + 1, close - 1);
      next = close;
    } else if (name in DECLARATIONS) Object.assign(own, DECLARATIONS[name]);
    else break;
    while (next < to && isSpace(source.charCodeAt(next))) next++;
    inner = next;
  }
  return { inner, own };
}

function wrapper(
  source: string,
  at: number,
  nameEnd: number,
  name: string,
  to: number,
): { inner: number; end: number; own: Format } | undefined {
  let open = nameEnd;
  let own = WRAPPERS[name]!;
  if (source[open] === '<') open = groupEnd(source, open, to) ?? open;
  if (name === 'textcolor' || name === 'href') {
    let model = '';
    if (source[open] === '[') {
      const end = groupEnd(source, open, to);
      if (end === undefined) return undefined;
      model = source.slice(open + 1, end - 1);
      open = end;
    }
    if (source[open] !== '{') return undefined;
    const end = groupEnd(source, open, to);
    if (end === undefined) return undefined;
    const value = source.slice(open + 1, end - 1);
    own =
      name === 'href'
        ? { link: value.replace(/\\([%#&_~])/g, '$1') }
        : { color: model ? `${model}:${value}` : value };
    open = end;
  }
  if (source[open] !== '{') return undefined;
  const end = groupEnd(source, open, to);
  return end === undefined || end > to ? undefined : { inner: open + 1, end, own };
}

function accent(
  source: string,
  nameEnd: number,
  to: number,
  name: string,
): { end: number; text: string } | undefined {
  let at = nameEnd;
  if (/[A-Za-z]/.test(name)) while (at < to && source[at] === ' ') at++;
  let base: string;
  let end: number;
  if (source[at] === '{') {
    end = groupEnd(source, at, to) ?? 0;
    base = source.slice(at + 1, end - 1);
  } else if (source[at] === '\\') {
    end = controlEnd(source, at);
    base = source.slice(at, end);
  } else {
    base = source[at] ?? '';
    end = at + 1;
  }
  if (end > to) return undefined;
  if (base === '\\i') base = 'i';
  if (base === '\\j') base = 'j';
  if (!/^\p{L}$/u.test(base)) return undefined;
  const text = (base + ACCENTS[name]!).normalize('NFC');
  return [...text].length === 1 ? { end, text } : undefined;
}

function mathEnd(source: string, from: number, to: number, close: string): number {
  for (let i = from; i < to; i++) {
    if (source[i] === '\\') i++;
    else if (source.startsWith(close, i)) return i + close.length;
  }
  return to;
}

/** The end of a command that is shown as it is written, with its arguments. */
function tokenEnd(source: string, at: number, nameEnd: number, name: string, to: number): number {
  if (VERB_COMMANDS.has(name)) return Math.min(to, verbEnd(source, name, nameEnd));
  if (name === 'begin') {
    const environment = environmentName(source, nameEnd);
    if (environment) {
      const close = `\\end{${environment.name}}`;
      let depth = 1;
      let i = environment.to;
      while (depth > 0) {
        const end = source.indexOf(close, i);
        if (end < 0 || end >= to) return to;
        const nested = source.indexOf(`\\begin{${environment.name}}`, i);
        if (nested >= 0 && nested < end) {
          depth++;
          i = nested + close.length;
        } else {
          depth--;
          i = end + close.length;
        }
      }
      return Math.min(to, i);
    }
  }
  let end = nameEnd;
  if (source[end] === '*') end++;
  const bare = end === nameEnd && /^[A-Za-z@]/.test(name) && !/[{[<]/.test(source[end] ?? '');
  while (bare && end < to && isSpace(source.charCodeAt(end))) end++;
  while (!bare && end < to && (source[end] === '{' || source[end] === '[' || source[end] === '<')) {
    const next = groupEnd(source, end, to);
    if (next === undefined) return to;
    end = next;
  }
  return Math.max(end, at + 1);
}

// Writing.

const sameMarks = (a: readonly Mark[], b: readonly Mark[]) =>
  a.length === b.length && a.every((mark, i) => mark === b[i]);

function sameMark(a: Mark, b: Mark): boolean {
  return a === b || (a.open === b.open && a.close === b.close);
}

function sameAtom(a: Atom, b: Atom): boolean {
  return a === b || (a.src === b.src && a.kind === b.kind && sameMarks(a.marks, b.marks));
}

/** Two pieces of source next to each other, with `{}` where they would run into each other. */
export function join(left: string, right: string): string {
  if (left === '' || right === '') return left + right;
  const command = /(\\+)[A-Za-z@]+(\s*)$/.exec(left);
  if (command && command[1]!.length % 2 === 1) {
    // A command reads on into letters, and eats the spaces after it.
    if (command[2] === '' ? /^[A-Za-z@\s]/.test(right) : /^\s/.test(right))
      return `${left}{}${right}`;
  }
  if (/\\\\\s*$/.test(left) && /^[[*]/.test(right)) return `${left}{}${right}`;
  return left + right;
}

/** The source of atoms, whose first `depth` marks are open already. */
export function emit(atoms: readonly Atom[], depth = 0, before = ''): string {
  let out = '';
  let i = 0;
  const add = (piece: string) => {
    const seam = join(before + out, piece);
    out = seam.slice(before.length);
  };
  while (i < atoms.length) {
    const mark = atoms[i]!.marks[depth];
    if (!mark) {
      add(atoms[i]!.src);
      i++;
      continue;
    }
    let end = i;
    while (
      end < atoms.length &&
      atoms[end]!.marks[depth] &&
      sameMark(atoms[end]!.marks[depth]!, mark)
    )
      end++;
    const visible = atoms.slice(i, end);
    add(mark.open + emit(visible, depth + 1, mark.open) + mark.close);
    i = end;
  }
  return out;
}

/** Where each atom starts and ends in the source it was read from, and which groups surround it. */
function layout(source: string, atoms: readonly Atom[]): { from: number; to: number }[] {
  const places: { from: number; to: number }[] = [];
  let at = 0;
  let open: readonly Mark[] = [];
  for (const atom of atoms) {
    let shared = 0;
    while (shared < open.length && open[shared] === atom.marks[shared]) shared++;
    for (let i = open.length - 1; i >= shared; i--) at += open[i]!.close.length;
    for (let i = shared; i < atom.marks.length; i++) at += atom.marks[i]!.open.length;
    open = atom.marks;
    places.push({ from: at, to: at + atom.src.length });
    at += atom.src.length;
  }
  return at <= source.length ? places : [];
}

/**
 * The source of a line after an edit. Only the part between the first and the last atom that differ is written anew,
 * grown to whole groups where the edit crosses their borders.
 */
export function writeLine(line: Line): string {
  const { origin, atoms } = line;
  if (!origin) return emit(atoms).replace(/(\\\\\s*)+$/, '');
  const old = origin.atoms;
  let start = 0;
  while (start < old.length && start < atoms.length && sameAtom(old[start]!, atoms[start]!))
    start++;
  if (start === old.length && start === atoms.length) return origin.src;
  let end = 0;
  while (
    end < old.length - start &&
    end < atoms.length - start &&
    sameAtom(old[old.length - 1 - end]!, atoms[atoms.length - 1 - end]!)
  )
    end++;
  const places = layout(origin.src, old);
  if (places.length !== old.length) return emit(atoms);

  for (;;) {
    const left = start > 0 ? old[start - 1]!.marks : [];
    const right = end > 0 ? old[old.length - end]!.marks : [];
    const middle = atoms.slice(start, atoms.length - end);
    const removed = old.slice(start, old.length - end);
    // The groups that are open on both sides of the edit and that everything in it is part of.
    let depth = 0;
    const shared = (i: number) => {
      const mark = left[i];
      return (
        mark !== undefined &&
        right[i] === mark &&
        middle.every((atom) => atom.marks[i] === mark) &&
        removed.every((atom) => atom.marks[i] === mark)
      );
    };
    while (shared(depth)) depth++;
    // A border may lie next to a deeper group that the edit does not reach into. Otherwise the edit takes the group along.
    const mark = left[depth];
    if (mark) {
      const ends = old[start]?.marks[depth] !== mark;
      if (!ends || middle.some((atom) => atom.marks[depth] === mark)) {
        while (start > 0 && old[start - 1]!.marks[depth] === mark) start--;
        continue;
      }
    }
    const next = right[depth];
    if (next) {
      const begins = old[old.length - end - 1]?.marks[depth] !== next;
      if (!begins || middle.some((atom) => atom.marks[depth] === next)) {
        while (end > 0 && old[old.length - end]!.marks[depth] === next) end--;
        continue;
      }
    }
    const length = (marks: readonly Mark[], side: 'open' | 'close') =>
      marks.slice(depth).reduce((n, m) => n + m[side].length, 0);
    const from = start > 0 ? places[start - 1]!.to + length(left, 'close') : 0;
    const to = end > 0 ? places[old.length - end]!.from - length(right, 'open') : origin.src.length;
    const head = origin.src.slice(0, from);
    const tail = origin.src.slice(to);
    return join(head + emit(middle, depth, head), tail);
  }
}

// Changing.

export const isVisible = (atom: Atom): boolean => atom.kind !== 'hidden';

export function visibleLength(atoms: readonly Atom[]): number {
  return atoms.reduce((n, atom) => n + (isVisible(atom) ? 1 : 0), 0);
}

/**
 * Where to insert at a caret with `offset` visible atoms before it: after the declarations a line starts with, and
 * before the spaces it ends with.
 */
export function indexAt(atoms: readonly Atom[], offset: number): number {
  if (offset <= 0) {
    const first = atoms.findIndex(isVisible);
    if (first >= 0) return first;
    let end = atoms.length;
    while (end > 0 && /^\s*$/.test(atoms[end - 1]!.src)) end--;
    return end;
  }
  let seen = 0;
  for (let i = 0; i < atoms.length; i++) {
    if (isVisible(atoms[i]!) && ++seen === offset) return i + 1;
  }
  return atoms.length;
}

/** What typing at a place takes over: the formatting of the character before it, else of the one after it. */
export function contextAt(
  atoms: readonly Atom[],
  index: number,
): Pick<Atom, 'marks' | 'inherited'> {
  const before = atoms
    .slice(0, index)
    .reverse()
    .find((a) => a.kind !== 'hidden');
  const after = atoms.slice(index).find(isVisible);
  const from = before ?? after ?? atoms[index - 1];
  if (!from) return { marks: [], inherited: {} };
  // A link ends where its text ends.
  const inherited = atoms[index - 1]?.inherited ?? from.inherited;
  if (before && !after?.marks.some((m) => m.format.link !== undefined && before.marks.includes(m)))
    return { marks: before.marks.filter((mark) => mark.format.link === undefined), inherited };
  return { marks: from.marks, inherited };
}

/** Removes the visible atoms from `from` to `to`. Declarations between them stay. */
export function removeRange(atoms: readonly Atom[], from: number, to: number): Atom[] {
  let seen = 0;
  return atoms.filter((atom) => {
    if (!isVisible(atom)) return !(seen > from && seen < to && /^%/.test(atom.src));
    const at = seen++;
    return at < from || at >= to;
  });
}

const OPENING: Record<FormatName, (value: string) => string> = {
  bold: () => '\\textbf{',
  italic: (value) => (value === 'emph' ? '\\emph{' : '\\textit{'),
  underline: () => '\\underline{',
  mono: () => '\\texttt{',
  alert: () => '\\alert{',
  color: (value) => {
    const model = /^([A-Za-z]+):([^:]*)$/.exec(value);
    return model ? `\\textcolor[${model[1]}]{${model[2]}}{` : `\\textcolor{${value}}{`;
  },
  size: (value) => `{\\${value} `,
  link: (value) => `\\href{${value.replace(/[%#\\{}]/g, (c) => `\\${c}`)}}{`,
};

export function makeMark(name: FormatName, value: string): Mark {
  return { open: OPENING[name](value), close: '}', format: { [name]: value } };
}

/** A shared mark per call, so that the characters it covers are one group. */
export function applyFormat(
  atoms: readonly Atom[],
  from: number,
  to: number,
  name: FormatName,
  value: string | undefined,
): Atom[] {
  const mark = value === undefined ? undefined : makeMark(name, value);
  const rebuilt = new Map<Mark, Mark[]>();
  const without = (marks: readonly Mark[]): Mark[] =>
    marks.flatMap((m) => {
      if (m.format[name] === undefined) return [m];
      let rest = rebuilt.get(m);
      if (!rest) {
        rest = (Object.entries(m.format) as [FormatName, string][])
          .filter(([key]) => key !== name)
          .map(([key, v]) => makeMark(key, v));
        rebuilt.set(m, rest);
      }
      return rest;
    });
  let seen = 0;
  return atoms.map((atom) => {
    const at = seen;
    if (isVisible(atom)) seen++;
    if (at < from || at >= to || !isVisible(atom)) return atom;
    const base = without(atom.marks);
    return { ...atom, marks: mark ? [mark, ...base] : base };
  });
}

/** What the characters of a range have in common. */
export function commonFormat(atoms: readonly Atom[], from: number, to: number): Format {
  const picked = atoms.filter(isVisible).slice(from, to);
  if (picked.length === 0) return {};
  const first = formatOf(picked[0]!);
  for (const atom of picked.slice(1)) {
    const format = formatOf(atom);
    for (const key of Object.keys(first) as FormatName[])
      if (format[key] !== first[key]) delete first[key];
  }
  return first;
}

/** The text without formatting, for the clipboard and for lists of slides. */
export function plainText(atoms: readonly Atom[]): string {
  return atoms
    .filter(isVisible)
    .map((atom) => atom.text)
    .join('');
}

export function readLine(source: string): Line {
  const atoms = parseInline(source);
  return { atoms, origin: { src: source, atoms: [...atoms] } };
}
