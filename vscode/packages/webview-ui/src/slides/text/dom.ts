import type { ValueInfo } from '../protocol';
import type { Caret, Selection, TextDoc, TextLine } from './doc';
import { type Atom, type Format, formatOf, isVisible } from './inline';

/** Draws a text document into an editable element, and finds places of the one in the other. */

export interface LookContext {
  values: ReadonlyMap<string, ValueInfo>;
  /** `#rrggbb` of a color as the document writes it. */
  color(spec: string): string | undefined;
  /** The theme's color for `\alert`. */
  alertColor: string;
}

interface Piece {
  node: Node;
  /** Text length of each atom in `node`; a token or a break is one entry of 0. */
  lengths: number[];
}

const pieces = new WeakMap<HTMLElement, Piece[]>();

/** Sizes relative to the text around, as in a Beamer class of 11pt. */
export const SIZE_FACTOR: Record<string, number> = {
  tiny: 0.55,
  scriptsize: 0.73,
  footnotesize: 0.82,
  small: 0.91,
  normalsize: 1,
  large: 1.1,
  Large: 1.31,
  LARGE: 1.58,
  huge: 1.89,
  Huge: 2.27,
};

export function styleOf(format: Format, look: LookContext): Partial<CSSStyleDeclaration> {
  const color =
    (format.color && look.color(format.color)) || (format.alert ? look.alertColor : undefined);
  const lines = [format.underline ?? format.link].filter((x) => x !== undefined);
  return {
    ...(format.bold ? { fontWeight: '700' } : {}),
    ...(format.italic ? { fontStyle: 'italic' } : {}),
    ...(format.mono ? { fontFamily: 'var(--sl-mono)' } : {}),
    ...(lines.length > 0 ? { textDecoration: 'underline' } : {}),
    ...(color ? { color } : {}),
    ...(format.size && SIZE_FACTOR[format.size]
      ? { fontSize: `${SIZE_FACTOR[format.size]! / (SIZE_FACTOR['normalsize'] ?? 1)}em` }
      : {}),
  };
}

const sameFormat = (a: Format, b: Format) => {
  const keys = Object.keys(a) as (keyof Format)[];
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

export function tokenLabel(atom: Atom, values: ReadonlyMap<string, ValueInfo>): string {
  if (atom.kind === 'value') return values.get(atom.text)?.value ?? '??';
  const math = /^\$([\s\S]*)\$$/.exec(atom.src);
  return (math ? math[1]! : atom.src).trim().replace(/\s+/g, ' ');
}

export function renderToken(atom: Atom, look: LookContext): HTMLElement {
  const token = document.createElement('span');
  token.contentEditable = 'false';
  token.className = atom.kind === 'value' ? 'sl-token sl-token--value' : 'sl-token';
  token.setAttribute('role', 'button');
  token.textContent = tokenLabel(atom, look.values);
  if (atom.kind === 'value') {
    const info = look.values.get(atom.text);
    const state = !info ? 'has no result yet' : info.stale ? 'is out of date' : 'is up to date';
    token.title = `Value ${atom.text}, ${state}`;
    if (!info || info.stale) token.classList.add('sl-token--stale');
  } else token.title = 'LaTeX. Double-click to change it.';
  token.setAttribute('aria-label', `${token.title}: ${token.textContent}`);
  Object.assign(token.style, styleOf(formatOf(atom), look));
  return token;
}

const ZERO = '\u200b';

function renderLine(line: TextLine, look: LookContext, number: number): HTMLElement {
  const element = document.createElement('div');
  element.className = 'sl-line';
  if (line.level > 0) {
    element.dataset['level'] = String(line.level);
    element.dataset['marker'] = line.ordered ? `${number}.` : '';
    element.style.setProperty('--level', String(line.level));
  }
  const list: Piece[] = [];
  const text = (value: string, format: Format, lengths: number[]) => {
    const span = document.createElement('span');
    Object.assign(span.style, styleOf(format, look));
    const node = document.createTextNode(value);
    span.append(node);
    element.append(span);
    list.push({ node, lengths });
  };
  const visible = line.atoms.filter(isVisible);
  let i = 0;
  while (i < visible.length) {
    const atom = visible[i]!;
    if (atom.kind === 'char') {
      const format = formatOf(atom);
      let value = '';
      const lengths: number[] = [];
      while (
        i < visible.length &&
        visible[i]!.kind === 'char' &&
        sameFormat(formatOf(visible[i]!), format)
      ) {
        value += visible[i]!.text;
        lengths.push(visible[i]!.text.length);
        i++;
      }
      text(value, format, lengths);
      continue;
    }
    if (atom.kind === 'break') {
      const br = document.createElement('br');
      element.append(br);
      list.push({ node: br, lengths: [0] });
      // A line break at the end shows only when something follows it.
      if (i === visible.length - 1) element.append(document.createElement('br'));
    } else {
      // The caret has no place beside a token at the edge of a line without a text node there.
      if (visible[i - 1]?.kind !== 'char') text(ZERO, {}, []);
      const token = renderToken(atom, look);
      element.append(token);
      list.push({ node: token, lengths: [0] });
      if (visible[i + 1]?.kind !== 'char') text(ZERO, {}, []);
    }
    i++;
  }
  if (visible.length === 0) {
    text(ZERO, {}, []);
    element.append(document.createElement('br'));
  }
  pieces.set(element, list);
  return element;
}

/** Shows `doc`, keeping the elements of lines that did not change. */
export function renderDoc(
  root: HTMLElement,
  doc: TextDoc,
  look: LookContext,
  before: readonly TextLine[],
): void {
  const counters: number[] = [];
  const old = [...root.children] as HTMLElement[];
  const next = doc.lines.map((line, i) => {
    counters.length = Math.max(1, line.level + 1);
    const number = (counters[line.level] = (counters[line.level] ?? 0) + 1);
    const marker = line.level > 0 && line.ordered ? `${number}.` : '';
    const kept = old[i];
    if (kept && before[i] === line && (kept.dataset['marker'] ?? '') === marker) return kept;
    return renderLine(line, look, number);
  });
  next.forEach((element, i) => {
    if (root.children[i] !== element) root.insertBefore(element, root.children[i] ?? null);
  });
  while (root.children.length > next.length) root.lastElementChild!.remove();
}

function pointOf(root: HTMLElement, at: Caret): { node: Node; offset: number } | undefined {
  const element = root.children[at.line] as HTMLElement | undefined;
  const list = element && pieces.get(element);
  if (!element || !list) return undefined;
  let left = at.at;
  for (let i = 0; i < list.length; i++) {
    const { node, lengths } = list[i]!;
    if (node.nodeType === Node.TEXT_NODE) {
      if (left <= lengths.length) {
        const next = list[i + 1];
        // Between a line break and the text after it, the caret belongs to the text.
        if (left === lengths.length && lengths.length === 0 && next && at.at > 0 && left > 0)
          continue;
        const offset = lengths.slice(0, left).reduce((sum, n) => sum + n, 0);
        return { node, offset: lengths.length === 0 ? node.textContent!.length : offset };
      }
      left -= lengths.length;
    } else {
      if (left === 0) return { node: node.parentNode!, offset: indexIn(node) };
      left--;
      if (left === 0 && list[i + 1]?.node.nodeType !== Node.TEXT_NODE)
        return { node: node.parentNode!, offset: indexIn(node) + 1 };
    }
  }
  return { node: element, offset: element.childNodes.length };
}

const indexIn = (node: Node) => [...node.parentNode!.childNodes].indexOf(node as ChildNode);

export function showSelection(root: HTMLElement, selection: Selection): void {
  const anchor = pointOf(root, selection.anchor);
  const focus = pointOf(root, selection.focus);
  if (!anchor || !focus) return;
  document.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
}

/** The place of a DOM position, or undefined when it is outside. */
export function caretOf(root: HTMLElement, node: Node, offset: number): Caret | undefined {
  if (node === root) {
    if (offset >= root.children.length) {
      const last = root.children.length - 1;
      return { line: last, at: atomsIn(root.children[last] as HTMLElement) };
    }
    return { line: offset, at: 0 };
  }
  if (!root.contains(node)) return undefined;
  let element = node as HTMLElement;
  while (element.parentNode !== root) element = element.parentNode as HTMLElement;
  const line = [...root.children].indexOf(element);
  const list = pieces.get(element);
  if (line < 0 || !list) return undefined;
  const point = document.createRange();
  point.setStart(node, offset);
  let at = 0;
  for (const piece of list) {
    if (piece.node === node) {
      let length = 0;
      for (const n of piece.lengths) {
        if (length + n > offset) break;
        length += n;
        at++;
      }
      return { line, at };
    }
    // -1: the piece ends before the point.
    const whole = document.createRange();
    if (piece.node.nodeType === Node.TEXT_NODE) whole.selectNodeContents(piece.node);
    else whole.selectNode(piece.node);
    if (whole.compareBoundaryPoints(Range.START_TO_END, point) > 0) break;
    at += piece.lengths.length;
  }
  return { line, at };
}

function atomsIn(element: HTMLElement): number {
  return (pieces.get(element) ?? []).reduce((n, piece) => n + piece.lengths.length, 0);
}

export function readSelection(root: HTMLElement): Selection | undefined {
  const selection = document.getSelection();
  if (!selection?.anchorNode || !selection.focusNode) return undefined;
  const anchor = caretOf(root, selection.anchorNode, selection.anchorOffset);
  const focus = caretOf(root, selection.focusNode, selection.focusOffset);
  return anchor && focus ? { anchor, focus } : undefined;
}
