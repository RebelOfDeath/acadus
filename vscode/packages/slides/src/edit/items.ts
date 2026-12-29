/** Edits of the items of a list: add, remove, indent, outdent and move. */
import {
  commentEnd,
  controlEnd,
  environmentName,
  VERB_COMMANDS,
  VERBATIM_ENVIRONMENTS,
  verbEnd,
} from '../tex';
import type { ListItem, SlideElement, TextRange } from '../types';
import { noItem } from './content';
import {
  checked,
  indentAt,
  indented,
  insertAt,
  lineEnd,
  startsLine,
  remove,
  shifted,
} from './lines';
import { type EditState, refuse } from './state';

interface ListNode {
  name: string;
  /** All of the environment. */
  range: TextRange;
  /** Between its opening and its end. */
  inner: TextRange;
  items: ItemNode[];
  parent?: ItemNode;
}

interface ItemNode {
  index: number;
  item: ListItem;
  list: ListNode;
  lists: ListNode[];
}

const LIST = /^(itemize|enumerate|description)$/;

/** The environments of a list element, with the items that belong to each. */
function readTree(source: string, element: SlideElement): ItemNode[] {
  const { items = [] } = element;
  const { from, to } = element.innerRange;
  const starts = new Map(items.map((item, index) => [item.range.from, index]));
  const nodes: ItemNode[] = [];
  const stack: ListNode[] = [];
  let at = from;
  while (at < to) {
    const char = source[at];
    if (char === '%') at = commentEnd(source, at);
    else if (char === '\\') {
      const start = at;
      const end = controlEnd(source, at);
      const name = source.slice(at + 1, end);
      at = end;
      const index = starts.get(start);
      const top = stack.at(-1);
      if (index !== undefined && top) {
        const node: ItemNode = { index, item: items[index] as ListItem, list: top, lists: [] };
        nodes[index] = node;
        top.items.push(node);
      } else if (VERB_COMMANDS.has(name)) at = verbEnd(source, name, at);
      else if (name === 'begin' || name === 'end') {
        const environment = environmentName(source, at);
        if (!environment) continue;
        at = environment.to;
        if (VERBATIM_ENVIRONMENTS.has(environment.name)) {
          const close = source.indexOf(`\\end{${environment.name}}`, at);
          if (name === 'begin' && close >= 0) at = close + environment.name.length + 6;
        } else if (LIST.test(environment.name)) {
          if (name === 'begin') {
            const parent = top?.items.at(-1);
            const list: ListNode = {
              name: environment.name,
              range: { from: start, to },
              inner: { from: at, to },
              items: [],
              ...(parent ? { parent } : {}),
            };
            parent?.lists.push(list);
            stack.push(list);
          } else if (top) {
            top.inner.to = start;
            top.range.to = at;
            stack.pop();
          }
        }
      }
    } else at++;
  }
  if (nodes.length !== items.length || nodes.some((node) => node === undefined)) {
    refuse('This list is written in a way that cannot be edited item by item. Change its source.');
  }
  return nodes;
}

function nodeOf(state: EditState, element: SlideElement, index: number): ItemNode {
  if (!element.items?.[index]) refuse(noItem(element, index));
  return readTree(state.source, element)[index] as ItemNode;
}

/** An item that an overlay command holds cannot leave it without changing when it shows. */
function free(state: EditState, node: ItemNode): void {
  const { source } = state;
  const { range } = node.item;
  const behind = source.slice(range.to, node.list.inner.to);
  if (
    /^\s*(%[^\n]*\n\s*)*\}/.test(behind) ||
    /\{\s*$/.test(source.slice(node.list.inner.from, range.from))
  ) {
    refuse(
      'This item is inside an overlay command such as \\uncover. Change the source of the list.',
    );
  }
}

const textOf = (source: string, range: TextRange): string => source.slice(range.from, range.to);

export interface NewItem {
  text: string;
  /** Behind this item and what is nested in it. Before the first when -1, at the end when absent. */
  after?: number;
  /** One level deeper than the item it follows. */
  nested?: boolean;
}

export function addItem(
  state: EditState,
  element: SlideElement,
  { text, after, nested }: NewItem,
): void {
  const { items } = element;
  if (!items) refuse('This element is not a list.');
  const { source } = state;
  let value = checked(text.trim());
  if (/^[[<]/.test(value)) value = `{}${value}`;
  state.select([element]);
  const nodes = readTree(source, element);
  const line = (indent: string): string =>
    `\\item${value === '' ? '' : ` ${indented(value, `${indent}  `)}`}`;
  const previous =
    after === undefined ? nodes.filter((node) => node.item.level === 0).at(-1) : nodes[after];
  if (!previous) {
    if (after !== undefined && after !== -1) refuse(noItem(element, after));
    const first = nodes[0];
    if (first) {
      const indent = indentAt(source, first.item.range.from);
      state.apply([insertAt(first.item.range.from, `${line(indent)}\n${indent}`)]);
      return;
    }
    const end = source.lastIndexOf('\\end', element.innerRange.to);
    const indent = indentAt(source, element.innerRange.from);
    state.apply([
      insertAt(
        end,
        `${startsLine(source, end) ? '  ' : `\n${indent}  `}${line(`${indent}  `)}\n${indent}`,
      ),
    ]);
    return;
  }
  const { range } = previous.item;
  const indent = indentAt(source, range.from);
  if (nested) {
    const list = previous.lists[0];
    const first = list?.items[0];
    if (first) {
      const inner = indentAt(source, first.item.range.from);
      state.apply([insertAt(first.item.range.from, `${line(inner)}\n${inner}`)]);
      return;
    }
    const inner = `${indent}  `;
    const { textRange } = previous.item;
    state.apply([
      insertAt(
        Math.max(textRange.to, range.from + '\\item'.length),
        `\n${inner}\\begin{${previous.list.name}}\n${inner}  ${line(`${inner}  `)}\n${inner}\\end{${previous.list.name}}`,
      ),
    ]);
    return;
  }
  // A new item with an overlay command around the old one goes behind the command.
  let at = range.to;
  const close = /^\s*\}/.exec(source.slice(at, previous.list.inner.to));
  if (close) at += close[0].length;
  const rest = source.slice(at, lineEnd(source, at));
  if (/^\s*%/.test(rest)) at = lineEnd(source, at);
  const lead = `\n${indent}`;
  state.apply([insertAt(at, `${lead}${line(indent)}${/^\s*(%.*)?$/.test(rest) ? '' : lead}`)]);
}

export function removeItem(state: EditState, element: SlideElement, index: number): void {
  const node = nodeOf(state, element, index);
  const { list, item } = node;
  if (list.items.length === 1) {
    // A list without items is an error in LaTeX.
    state.apply([remove(state.source, list.parent ? list.range : element.range)]);
    if (list.parent) state.selectAt(element.innerRange.from);
    return;
  }
  state.select([element]);
  const { source } = state;
  const wrapped = overlayAround(source, item.range);
  state.apply([remove(source, wrapped ?? item.range)]);
}

/** `\uncover<2->{\item ...}` when it holds this one item and nothing else. */
function overlayAround(source: string, range: TextRange): TextRange | undefined {
  const before = /\\(only|uncover|visible|onslide)\s*(<[^<>]*>)?\s*\{\s*$/.exec(
    source.slice(Math.max(0, range.from - 200), range.from),
  );
  const after = /^\s*\}/.exec(source.slice(range.to));
  return before && after
    ? { from: range.from - before[0].length, to: range.to + after[0].length }
    : undefined;
}

/** Makes an item a child of the one before it on its level. */
export function indentItem(state: EditState, element: SlideElement, index: number): void {
  const node = nodeOf(state, element, index);
  const { list, item } = node;
  const previous = list.items[list.items.indexOf(node) - 1];
  if (!previous) refuse('The first item of a list has none before it to go under.');
  if (item.level >= 2) refuse('LaTeX has three levels of lists on a slide.');
  free(state, node);
  free(state, previous);
  const { source } = state;
  const { range } = item;
  const was = indentAt(source, range.from);
  const last = previous.lists.at(-1);
  const lastItem = last?.items.at(-1);
  // Only a list at the very end of the item can take another item.
  const joins = last && lastItem && last.range.to === previous.item.range.to;
  let change;
  if (joins) {
    const now = indentAt(source, lastItem.item.range.from);
    const lead = `\n${now}`;
    change = insertAt(lastItem.item.range.to, `${lead}${shifted(textOf(source, range), was, now)}`);
  } else {
    const inner = `${indentAt(source, previous.item.range.from)}  `;
    const lead = `\n${inner}\\begin{${list.name}}\n${inner}  `;
    change = insertAt(
      previous.item.range.to,
      `${lead}${shifted(textOf(source, range), was, `${inner}  `)}\n${inner}\\end{${list.name}}`,
    );
  }
  state.select([element]);
  state.apply([change, remove(source, range)]);
}

/** Takes an item one level up, behind the item it was under. The items after it become its children. */
export function outdentItem(state: EditState, element: SlideElement, index: number): void {
  const node = nodeOf(state, element, index);
  const { list, item } = node;
  const { parent } = list;
  if (!parent) refuse('The item is on the first level already.');
  free(state, node);
  free(state, parent);
  const { source } = state;
  if (parent.lists.length > 1 || source.slice(list.range.to, parent.item.range.to).trim() !== '') {
    refuse('Something follows the list that this item is in. Change the source of the list.');
  }
  const position = list.items.indexOf(node);
  const following = list.items.slice(position + 1);
  const now = indentAt(source, parent.item.range.from);
  const was = indentAt(source, item.range.from);
  let text = `\n${now}${shifted(textOf(source, item.range), was, now)}`;
  if (following.length > 0) {
    const end = (following.at(-1) as ItemNode).item.range.to;
    const start = (following[0] as ItemNode).item.range.from;
    const inner = `${now}  `;
    const rest = shifted(source.slice(start, end), indentAt(source, start), `${inner}  `);
    text += `\n${inner}\\begin{${list.name}}\n${inner}  ${rest}\n${inner}\\end{${list.name}}`;
  }
  state.select([element]);
  if (position === 0) {
    const cut = remove(source, list.range);
    state.apply([
      {
        range: {
          from: Math.min(cut.range.from, trimEnd(source, list.range.from)),
          to: list.range.to,
        },
        text,
      },
    ]);
    return;
  }
  const kept = list.items[position - 1] as ItemNode;
  state.apply([
    { range: { from: kept.item.range.to, to: trimEnd(source, list.inner.to) }, text: '' },
    insertAt(list.range.to, text),
  ]);
}

function trimEnd(source: string, at: number): number {
  while (at > 0 && /\s/.test(source[at - 1] ?? '')) at--;
  return at;
}

/** Moves an item, with what is nested in it, among the items of its level. */
export function moveItem(
  state: EditState,
  element: SlideElement,
  index: number,
  to: 'up' | 'down',
): void {
  const node = nodeOf(state, element, index);
  const { list } = node;
  if (to !== 'up' && to !== 'down') refuse('An item moves up or down.');
  const position = list.items.indexOf(node);
  const other = list.items[position + (to === 'down' ? 1 : -1)];
  if (!other) return;
  const { source } = state;
  const [first, second] = to === 'down' ? [node, other] : [other, node];
  const a = overlayAround(source, first.item.range) ?? first.item.range;
  const b = overlayAround(source, second.item.range) ?? second.item.range;
  if (b.from < a.to) refuse('These items cannot change places. Change the source of the list.');
  state.select([element]);
  state.apply([
    { range: a, text: textOf(source, b) },
    { range: b, text: textOf(source, a) },
  ]);
}
