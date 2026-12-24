// The operations of acadus_tikz_edit. Each is applied to a working copy of the document; the engine renders it
// again after every one, so later operations see the sizes the earlier ones made.
import type { Box, DescribedElement, EditAction } from '@acadus/tikz-engine';
import { graphicsNames, groupEnd } from '../tex';
import { findIcons, type PlacedIcon } from './icons';
import type { FoundIcon } from '../TikzIconService';
import { balanced, editOptions, optionGroups, optionKeys, type Range } from './options';
import { type Picture, toCm } from './picture';

export interface Operation {
  op: string;
  element?: string;
  elements?: string[];
  relativeTo?: string;
  side?: string;
  gap?: number;
  by?: { x?: number; y?: number };
  position?: { x?: number; y?: number };
  how?: string;
  axis?: string;
  width?: number;
  height?: number;
  text?: string;
  set?: Record<string, string>;
  remove?: string[];
  from?: string;
  to?: string;
  arrow?: string;
  route?: string;
  bend?: string;
  label?: string;
  labelSide?: string;
  options?: string;
  name?: string;
  image?: string;
  icon?: string;
  color?: string;
  tikz?: string;
  before?: string;
  direction?: string;
  withConnections?: boolean;
}

export class Refused extends Error {}

/** A color as xcolor names or mixes it. */
const COLOR = /^[A-Za-z][\w!.-]*$/;

const unitPt = (icon: PlacedIcon): number => (icon.shift.unit === 'pt' ? 1 : CM);

const iconId = (icon: PlacedIcon): string => `icon:${icon.from}`;

/** What stands next to an icon in the source: where it is from and its license. */
export const iconComment = (icon: FoundIcon): string =>
  `Icon ${icon.id} (${icon.set}, ${icon.license} license)`;

const refuse: (reason: string) => never = (reason) => {
  throw new Refused(reason);
};

const CM = 28.4527559055;
/** Nodes whose centres differ by less across a row or column count as in it: 1.5 mm. */
const IN_LINE_PT = 0.15 * CM;
const SIDES = [
  'left',
  'right',
  'above',
  'below',
  'above left',
  'above right',
  'below left',
  'below right',
];
const PLACEMENT_KEYS = [...SIDES, 'at', 'xshift', 'yshift', 'shift', 'anchor'];

interface Item {
  kind: string;
  id: string;
  span: Range;
  name?: string;
  textSpan?: Range;
  keyword?: string;
}

interface Statement {
  kind: string;
  id: string;
  span: Range;
  command?: string;
  items?: Item[];
  body?: Statement[];
  options?: { span: Range };
}

/** An element the call can refer to, followed through the edits. */
interface Tracked {
  /** The id it had when the call began, or undefined for one made since. */
  start: string | undefined;
  current: string | undefined;
  text: string;
  name: string | undefined;
}

const normal = (text: string): string => text.replace(/\s+/g, ' ').trim();

export class Editing {
  private tracked: Tracked[];
  readonly notes = new Set<string>();

  constructor(
    private readonly picture: Picture,
    /** The icons that addIcon may use, loaded before the first operation. */
    private readonly icons: ReadonlyMap<string, FoundIcon> = new Map(),
  ) {
    this.tracked = picture.description.elements.map((e) => this.track(e, e.id));
  }

  private track(element: DescribedElement, start: string | undefined): Tracked {
    return {
      start,
      current: element.id,
      text: normal(this.picture.source.slice(element.range.from, element.range.to)),
      name: element.name,
    };
  }

  /** The id each element had when the call began, or undefined, by its id now. */
  startIds(): Map<string, string> {
    return new Map(
      this.tracked.flatMap((t) =>
        t.start !== undefined && t.current !== undefined ? [[t.current, t.start] as const] : [],
      ),
    );
  }

  /**
   * Takes the new text, renders it and finds the tracked elements again: first those whose statement is
   * unchanged, then the changed ones in the order they stand.
   */
  private async replace(source: string): Promise<void> {
    if (source === this.picture.source) return;
    const errorsBefore = count(this.picture.errors());
    await this.picture.load(source);
    for (const [message, times] of count(this.picture.errors())) {
      if (times > (errorsBefore.get(message) ?? 0)) refuse(`it would leave an error: ${message}.`);
    }
    const elements = this.picture.description.elements;
    const fresh = elements.map((e) => this.track(e, undefined));
    const taken = new Set<Tracked>();
    const lost: Tracked[] = [];
    for (const old of this.tracked) {
      const same = fresh.find((f) => !taken.has(f) && f.text === old.text);
      if (same) {
        taken.add(same);
        same.start = old.start;
      } else if (old.current !== undefined) lost.push(old);
    }
    const rest = fresh.filter((f) => !taken.has(f));
    for (const old of lost) {
      const index = rest.findIndex((f) =>
        old.name !== undefined ? f.name === old.name : f.name === undefined,
      );
      if (index < 0) continue;
      rest[index]!.start = old.start;
      rest.splice(index, 1);
    }
    this.tracked = fresh;
  }

  private splice(from: number, to: number, text: string): Promise<void> {
    const source = this.picture.source;
    return this.replace(source.slice(0, from) + text + source.slice(to));
  }

  private async act(action: EditAction): Promise<void> {
    const outcome = await this.picture.apply(action);
    if (!outcome.ok) refuse(outcome.reason);
    else {
      if (outcome.note) this.notes.add(outcome.note);
      await this.replace(outcome.source);
    }
  }

  private get names(): Set<string> {
    return new Set(this.picture.snapshot.semantic.nodeAnchorTargets.map((a) => a.nodeName));
  }

  /** The element a node name or an id of the start of the call means now. */
  find(ref: string | undefined, what = 'element'): DescribedElement {
    if (ref === undefined || ref.trim() === '') return refuse(`it needs \`${what}\`.`);
    const wanted = ref.trim();
    const elements = this.picture.description.elements;
    const named = elements.find((e) => e.name === wanted);
    if (named) return named;
    const icon = this.placedIcons().find((i) => i.name === wanted);
    if (icon) return this.iconElement(icon);
    const tracked = this.tracked.find((t) => t.start === wanted);
    const byId = tracked ? elements.find((e) => e.id === tracked.current) : undefined;
    if (byId) return byId;
    const loop = elements.find((e) => e.members?.includes(wanted));
    if (loop) {
      return refuse(
        `${wanted} is made by a \\foreach (${this.tracked.find((t) => t.current === loop.id)?.start ?? loop.id}). Move or delete the loop as a whole, or edit its line in the file.`,
      );
    }
    const scope = this.picture.description.elements.some((e) => e.group === wanted);
    if (scope) return refuse(`${wanted} is a group. Name the elements in it.`);
    const known = [
      ...elements.map((e) => e.name ?? e.id),
      ...this.placedIcons().flatMap((i) => i.name ?? []),
    ].join(', ');
    return refuse(`there is no element ${wanted}. The elements are: ${known}.`);
  }

  private many(op: Operation, atLeast: number): DescribedElement[] {
    const refs = op.elements ?? (op.element === undefined ? [] : [op.element]);
    if (refs.length < atLeast) refuse(`it needs at least ${atLeast} names in \`elements\`.`);
    return refs.map((ref) => this.find(ref, 'elements'));
  }

  async apply(op: Operation): Promise<void> {
    switch (op.op) {
      case 'move':
        return this.move(op);
      case 'place':
        return this.place(this.find(op.element), op);
      case 'align':
        return this.align(op);
      case 'distribute':
        return this.distribute(op);
      case 'resize':
        return this.resize(op);
      case 'setText':
        return this.setText(op);
      case 'setStyle':
        return this.setStyle(op);
      case 'connect':
        return this.connect(op);
      case 'addNode':
        return this.addNode(op, op.text ?? '');
      case 'addImage':
        return this.addImage(op);
      case 'addIcon':
        return this.addIcon(op);
      case 'addRaw':
        return this.addRaw(op);
      case 'delete':
        return this.delete(op);
      case 'duplicate':
        return this.duplicate(op);
      case 'reorder':
        return this.reorder(op);
      case 'group':
        return this.act({ kind: 'groupElements', elementIds: this.many(op, 1).map((e) => e.id) });
      case 'ungroup':
        return this.ungroup(op);
      default:
        return refuse(`there is no operation "${op.op}".`);
    }
  }

  // Positions

  private async moveBy(ref: DescribedElement, dx: number, dy: number): Promise<void> {
    if (Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3) return;
    const icon = this.placedIcons().find((i) => iconId(i) === ref.id);
    if (icon) return this.moveIcon(icon, dx, dy);
    const before = center(ref.box);
    const track = this.tracked.find((t) => t.current === ref.id);
    const { engine } = this.picture;
    const outcome = await this.picture.apply({
      kind: 'moveElement',
      elementId: ref.id,
      delta: engine.worldPoint(engine.pt(dx), engine.pt(dy)),
    });
    if (outcome.ok) await this.replace(outcome.source);
    else if (!(await this.moveUnplaced(ref, before.x + dx, before.y + dy))) {
      refuse(
        ref.from !== undefined
          ? `${ref.id} is drawn between nodes, so it moves with them. Move the nodes, or change its route.`
          : `${outcome.reason} Its place may follow another element; use "place".`,
      );
    }
    const after =
      this.picture.description.elements.find((e) => e.id === track?.current) ??
      this.picture.element(ref.id);
    const current = track ? this.tracked.find((t) => t.start === track.start)?.current : ref.id;
    const moved = (current ? this.picture.element(current) : undefined) ?? after;
    if (moved) {
      const now = center(moved.box);
      if (Math.hypot(now.x - before.x - dx, now.y - before.y - dy) > 1.5) {
        this.notes.add(
          `${moved.name ?? ref.id} ended at x ${toCm(now.x)}, y ${toCm(now.y)} cm and not exactly where asked: its position is written relative to something else.`,
        );
      }
    }
  }

  /** A node without any position, such as `\node {x};`, gets one. */
  private async moveUnplaced(element: DescribedElement, x: number, y: number): Promise<boolean> {
    const statement = this.statement(element.id);
    const item = statement?.command === 'node' ? this.nodeItem(statement) : undefined;
    if (!item?.textSpan || !statement) return false;
    const { from, to } = this.local(statement.span);
    const text = this.picture.source.slice(from, to);
    const placed = optionGroups(this.picture.source, from, this.local(item.textSpan).from)
      .flatMap((g) => optionKeys(this.picture.source.slice(g.from, g.to)))
      .some((key) => PLACEMENT_KEYS.includes(key) && key !== 'anchor');
    if (placed || /\bat\s*\(/.test(text)) return false;
    const transform = this.picture.snapshot.semantic.scene.rootTransform;
    if (transform && (transform.b !== 0 || transform.c !== 0)) return false;
    const local = transform
      ? { x: (x - transform.e) / transform.a, y: (y - transform.f) / transform.d }
      : { x, y };
    const brace = this.local(item.textSpan).from - 1;
    const unit = this.ownsUnits() ? 'cm' : '';
    await this.splice(brace, brace, `at (${toCm(local.x)}${unit},${toCm(local.y)}${unit}) `);
    return true;
  }

  /** The picture sets its own x or y unit, so plain numbers would not be centimetres. */
  private ownsUnits(): boolean {
    const options = this.picture.snapshot.parse.figure.options;
    return !!options && /(^\[|,)\s*[xy]\s*=/.test(this.pictureOptionsText());
  }

  private pictureOptionsText(): string {
    const span = this.picture.snapshot.parse.figure.options?.span;
    if (!span) return '';
    const { from, to } = this.local(span);
    return this.picture.source.slice(from, to);
  }

  private async move(op: Operation): Promise<void> {
    const element = this.find(op.element);
    const at = center(element.box);
    if (op.by) return this.moveBy(element, (op.by.x ?? 0) * CM, (op.by.y ?? 0) * CM);
    if (op.position) {
      return this.moveBy(
        element,
        op.position.x === undefined ? 0 : op.position.x * CM - at.x,
        op.position.y === undefined ? 0 : op.position.y * CM - at.y,
      );
    }
    refuse('it needs `by` or `position`, in cm.');
  }

  private hasPositioning(): boolean {
    return /\\usetikzlibrary\s*\{[^}]*\bpositioning\b/.test(this.picture.everything);
  }

  private async place(element: DescribedElement, op: Operation): Promise<void> {
    const target = this.find(op.relativeTo, 'relativeTo');
    const side = (op.side ?? '').trim().replace(/[-_]/g, ' ');
    if (!SIDES.includes(side)) refuse(`\`side\` is one of ${SIDES.join(', ')}.`);
    if (target.id === element.id) refuse('an element cannot be placed relative to itself.');
    const gap = op.gap ?? 1;
    const statement = this.statement(element.id);
    const isNode = element.kind === 'node' || element.kind === 'image';
    if (isNode && statement && target.name !== undefined && this.hasPositioning()) {
      const item = this.nodeItem(statement);
      if (item && (await this.placeRelative(statement, item, side, gap, target.name))) return;
    }
    const mine = element.box;
    const theirs = target.box;
    const half = { x: (mine.maxX - mine.minX) / 2, y: (mine.maxY - mine.minY) / 2 };
    const goal = center(theirs);
    if (side.includes('left')) goal.x = theirs.minX - gap * CM - half.x;
    if (side.includes('right')) goal.x = theirs.maxX + gap * CM + half.x;
    if (side.includes('above')) goal.y = theirs.maxY + gap * CM + half.y;
    if (side.includes('below')) goal.y = theirs.minY - gap * CM - half.y;
    const at = center(mine);
    await this.moveBy(element, goal.x - at.x, goal.y - at.y);
  }

  /** Writes `right=1cm of name` in place of the node's coordinates. */
  private async placeRelative(
    statement: Statement,
    item: Item,
    side: string,
    gap: number,
    target: string,
  ): Promise<boolean> {
    if (!item.textSpan) return false;
    const source = this.picture.source;
    const head = this.local({ from: item.span.from, to: item.textSpan.from });
    const edits: { from: number; to: number; text: string }[] = [];
    const groups = optionGroups(source, head.from, head.to);
    const value = `${side}=${gap}cm of ${target}`;
    let written = false;
    for (const group of groups) {
      const list = source.slice(group.from, group.to);
      const next = editOptions(list, written ? {} : { [side]: `${gap}cm of ${target}` }, [
        ...PLACEMENT_KEYS.filter((k) => k !== side),
      ]);
      written = true;
      edits.push({ ...group, text: next === '[]' ? '' : next });
    }
    if (!written) {
      const at = this.afterNodeKeyword(head.from);
      edits.push({ from: at, to: at, text: `[${value}]` });
    }
    // `at (x,y)`, before or after the name, goes: the two would contradict each other.
    const whole = this.local(statement.span);
    const end = statement.command === 'node' ? whole.to : head.to;
    const start = statement.command === 'node' ? whole.from : head.from;
    const code = source.slice(start, end).slice(0, this.local(item.textSpan).from - start);
    for (const match of code.matchAll(/\s*\bat\s*(?=\()/g)) {
      const from = start + match.index;
      let depth = 0;
      let to = from + match[0].length;
      for (; to < end; to++) {
        if (source[to] === '(') depth++;
        else if (source[to] === ')' && --depth === 0) break;
      }
      if (!edits.some((e) => from >= e.from && from < e.to))
        edits.push({ from, to: to + 1, text: '' });
    }
    let next = source;
    for (const edit of edits.sort((a, b) => b.from - a.from)) {
      next = next.slice(0, edit.from) + edit.text + next.slice(edit.to);
    }
    await this.replace(next);
    return true;
  }

  private async align(op: Operation): Promise<void> {
    const elements = this.many(op, 1);
    const how = op.how ?? '';
    const refs = elements.map((e) => e.name ?? this.startIdOf(e.id));
    const reference = op.relativeTo ?? refs[0]!;
    if (!op.relativeTo && refs.length < 2)
      refuse('it needs two elements, or one and `relativeTo`.');
    for (const ref of refs) {
      if (ref === reference) continue;
      const base = this.find(reference, 'relativeTo').box;
      const element = this.find(ref);
      const box = element.box;
      let dx = 0;
      let dy = 0;
      if (how === 'left') dx = base.minX - box.minX;
      else if (how === 'right') dx = base.maxX - box.maxX;
      else if (how === 'center') dx = center(base).x - center(box).x;
      else if (how === 'top') dy = base.maxY - box.maxY;
      else if (how === 'bottom') dy = base.minY - box.minY;
      else if (how === 'middle') dy = center(base).y - center(box).y;
      else
        refuse(
          '`how` is one of left, center, right (one column) or top, middle, bottom (one row).',
        );
      await this.moveBy(element, dx, dy);
    }
  }

  private startIdOf(current: string): string {
    return this.tracked.find((t) => t.current === current)?.start ?? current;
  }

  private async distribute(op: Operation): Promise<void> {
    const vertical = op.axis === 'vertical';
    if (!vertical && op.axis !== 'horizontal') refuse('`axis` is horizontal or vertical.');
    const elements = this.many(op, op.gap === undefined ? 3 : 2);
    const low = (b: Box): number => (vertical ? b.minY : b.minX);
    const high = (b: Box): number => (vertical ? b.maxY : b.maxX);
    // A column reads from the top.
    const sorted = [...elements].sort((a, b) =>
      vertical ? center(b.box).y - center(a.box).y : center(a.box).x - center(b.box).x,
    );
    const size = (b: Box): number => high(b) - low(b);
    let gap = op.gap === undefined ? 0 : op.gap * CM;
    if (op.gap === undefined) {
      const first = sorted[0]!.box;
      const last = sorted[sorted.length - 1]!.box;
      const span = vertical ? high(first) - low(last) : high(last) - low(first);
      gap = (span - sorted.reduce((sum, e) => sum + size(e.box), 0)) / (sorted.length - 1);
    }
    const refs = sorted.map((e) => e.name ?? this.startIdOf(e.id));
    let edge = vertical ? low(sorted[0]!.box) : high(sorted[0]!.box);
    for (const [position, ref] of refs.slice(1).entries()) {
      const element = this.find(ref);
      const box = element.box;
      // A node in line with the one before it is written next to it, with the gap as TikZ reads it.
      if (
        op.gap !== undefined &&
        (await this.writtenNextTo(element, refs[position]!, vertical, op.gap))
      ) {
        const now = this.find(ref).box;
        edge = vertical ? low(now) : high(now);
        continue;
      }
      const delta = vertical ? edge - gap - high(box) : edge + gap - low(box);
      await this.moveBy(element, vertical ? 0 : delta, vertical ? delta : 0);
      edge = vertical ? low(box) + delta : high(box) + delta;
    }
  }

  private async writtenNextTo(
    element: DescribedElement,
    previous: string,
    vertical: boolean,
    gap: number,
  ): Promise<boolean> {
    const target = this.find(previous);
    const statement = this.statement(element.id);
    if (element.kind !== 'node' && element.kind !== 'image') return false;
    if (!statement || target.name === undefined || !this.hasPositioning()) return false;
    const mine = center(element.box);
    const theirs = center(target.box);
    if (Math.abs(vertical ? mine.x - theirs.x : mine.y - theirs.y) > IN_LINE_PT) return false;
    const item = this.nodeItem(statement);
    if (!item) return false;
    return this.placeRelative(statement, item, vertical ? 'below' : 'right', gap, target.name);
  }

  // Sizes, text and styles

  private async resize(op: Operation): Promise<void> {
    const element = this.find(op.element);
    if (op.width === undefined && op.height === undefined)
      refuse('it needs `width` or `height`, in cm.');
    for (const value of [op.width, op.height]) {
      if (value !== undefined && !(value > 0 && value < 500))
        refuse('a size is a positive number of cm.');
    }
    const size: Record<string, string> = {};
    if (element.kind === 'image') {
      if (op.width !== undefined) size.width = `${op.width}cm`;
      if (op.height !== undefined) size.height = `${op.height}cm`;
      const item = this.nodeItem(this.statement(element.id));
      if (!item?.textSpan) return refuse('the image is not in a node of its own.');
      const { from, to } = this.local(item.textSpan);
      const text = this.picture.source.slice(from, to);
      const found = /\\includegraphics\*?\s*/.exec(text);
      if (!found) return refuse('the image is drawn by a macro. Edit the macro call in the file.');
      const at = found.index + found[0].length;
      const end = text[at] === '[' ? (groupEnd(text, at) ?? at) : at;
      const list = end > at ? text.slice(at, end) : '[]';
      const drop = ['width', 'height', 'scale'].filter((k) => !(k in size));
      return this.splice(from + at, from + end, editOptions(list, size, drop));
    }
    if (element.kind === 'node' || element.kind === 'label') {
      const set: Record<string, string> = {};
      if (op.width !== undefined) set['minimum width'] = `${op.width}cm`;
      if (op.height !== undefined) set['minimum height'] = `${op.height}cm`;
      await this.styleNode(element, set, []);
      const now = this.find(element.name ?? this.startIdOf(element.id)).box;
      if (
        (op.width !== undefined && toCm(now.maxX - now.minX) > op.width + 0.02) ||
        (op.height !== undefined && toCm(now.maxY - now.minY) > op.height + 0.02)
      ) {
        this.notes.add(
          `${element.name ?? element.id} stays ${toCm(now.maxX - now.minX)} by ${toCm(now.maxY - now.minY)} cm: its text, inner sep or a minimum size needs that much.`,
        );
      }
      return;
    }
    if (element.kind === 'shape') {
      const { engine } = this.picture;
      const box = element.box;
      const width = op.width === undefined ? box.maxX - box.minX : op.width * CM;
      const height = op.height === undefined ? box.maxY - box.minY : op.height * CM;
      return this.act({
        kind: 'resizeElement',
        elementId: element.id,
        role: 'top-right',
        newWorld: engine.worldPoint(engine.pt(box.minX + width), engine.pt(box.minY + height)),
      });
    }
    refuse(`a ${element.kind} has no size of its own.`);
  }

  private async setText(op: Operation): Promise<void> {
    const element = this.find(op.element);
    const text = op.text ?? refuse('it needs `text`.');
    if (!balanced(text)) refuse('the text has unbalanced braces or an unescaped %.');
    if (element.kind !== 'node' && element.kind !== 'label') {
      refuse(`${element.name ?? element.id} is a ${element.kind}, which has no text to set.`);
    }
    await this.act({ kind: 'updateNodeText', elementId: element.id, text });
  }

  private async setStyle(op: Operation): Promise<void> {
    const set = op.set ?? {};
    const remove = op.remove ?? [];
    if (Object.keys(set).length === 0 && remove.length === 0) refuse('it needs `set` or `remove`.');
    for (const [key, value] of Object.entries(set)) {
      if (/[[\]{},%]/.test(key) || key.trim() === '') refuse(`"${key}" is not an option key.`);
      if (!balanced(value)) refuse(`the value of ${key} has unbalanced braces or a %.`);
    }
    const icon = this.placedIcons().find((i) => i.name === op.element?.trim());
    if (icon) {
      const color = set.color?.trim();
      if (color === undefined || Object.keys(set).length > 1 || remove.length > 0)
        refuse('an icon takes only `color`. For another size, delete it and add it again.');
      if (!COLOR.test(color)) refuse('`color` is a color name or a mix such as blue!60!black.');
      return this.splice(icon.color.from, icon.color.to, color);
    }
    if (op.element === 'picture') {
      const options = this.picture.snapshot.parse.figure.options?.span;
      if (options) return this.editList(this.local(options), set, remove);
      const begin = this.local(
        this.picture.snapshot.parse.figures.find(
          (f) => f.id === this.picture.snapshot.parse.activeFigureId,
        )!.beginSpan,
      );
      const list = editOptions('[]', set, []);
      return this.splice(begin.to, begin.to, list === '[]' ? '' : list);
    }
    const element = this.find(op.element);
    if (element.kind === 'node' || element.kind === 'label' || element.kind === 'image') {
      return this.styleNode(element, set, remove);
    }
    if (element.kind === 'loop') {
      refuse(
        'a \\foreach has no options of its own. Change a named style in the picture options, or edit the loop in the file.',
      );
    }
    const statement = this.statement(element.id);
    if (!statement) return refuse(`${element.id} is made by a macro and has no options to edit.`);
    if (statement.options) return this.editList(this.local(statement.options.span), set, remove);
    const { from, to } = this.local(statement.span);
    const command = /^\\[a-zA-Z]+\*?/.exec(this.picture.source.slice(from, to));
    if (!command) return refuse(`${element.id} has no place for options.`);
    const list = editOptions('[]', set, []);
    if (list !== '[]') await this.splice(from + command[0].length, from + command[0].length, list);
  }

  private editList(
    range: Range,
    set: Record<string, string>,
    remove: readonly string[],
  ): Promise<void> {
    const list = this.picture.source.slice(range.from, range.to);
    const next = editOptions(list, set, remove);
    return this.splice(range.from, range.to, next === '[]' ? '' : next);
  }

  private async styleNode(
    element: DescribedElement,
    set: Record<string, string>,
    remove: readonly string[],
  ): Promise<void> {
    const item = this.nodeItem(this.statement(element.id), element.id);
    if (!item?.textSpan)
      return refuse(`${element.id} is made by a macro and has no options to edit.`);
    const source = this.picture.source;
    const head = this.local({ from: item.span.from, to: item.textSpan.from });
    const groups = optionGroups(source, head.from, head.to);
    if (groups.length === 0) {
      const list = editOptions('[]', set, []);
      const at = this.afterNodeKeyword(head.from);
      if (list !== '[]') await this.splice(at, at, list);
      return;
    }
    // A key is edited in the list that has it, a new one goes to the first list.
    const lists = groups.map((g) => source.slice(g.from, g.to));
    const has = lists.map((list) => new Set(optionKeys(list)));
    let next = source;
    for (let i = groups.length - 1; i >= 0; i--) {
      const mine = Object.fromEntries(
        Object.entries(set).filter(([key]) =>
          has[i]!.has(key) ? true : i === 0 && !has.some((keys) => keys.has(key)),
        ),
      );
      const list = editOptions(lists[i]!, mine, remove);
      next =
        next.slice(0, groups[i]!.from) + (list === '[]' ? '' : list) + next.slice(groups[i]!.to);
    }
    await this.replace(next);
  }

  // New and removed elements

  /** Where a statement goes that is added at the end of the picture, or before an element. */
  private insertion(before?: DescribedElement): { at: number; indent: string } {
    const source = this.picture.source;
    const figure = this.picture.snapshot.parse.figures.find(
      (f) => f.id === this.picture.snapshot.parse.activeFigureId,
    );
    if (!figure) return refuse('the document has no picture.');
    const end = this.local(figure.endSpan).from;
    const anchor = before ? before.range.from : end;
    const lineStart = source.lastIndexOf('\n', anchor - 1) + 1;
    const lead = source.slice(lineStart, anchor);
    const at = /^\s*$/.test(lead) ? lineStart : anchor;
    const elements = this.picture.description.elements;
    const sample = before ?? elements[elements.length - 1];
    let indent = '  ';
    if (sample) {
      const start = source.lastIndexOf('\n', sample.range.from - 1) + 1;
      const space = /^[ \t]*/.exec(source.slice(start))?.[0];
      if (space !== undefined && !sample.group) indent = space;
    }
    return { at, indent };
  }

  private async insert(statements: string, before?: DescribedElement): Promise<void> {
    const source = this.picture.source;
    const { at, indent } = this.insertion(before);
    const lead = at > 0 && source[at - 1] !== '\n' ? '\n' : '';
    const text = statements
      .split('\n')
      .map((line) => (line.trim() === '' ? line : `${indent}${line}`))
      .join('\n');
    await this.splice(at, at, `${lead}${text}\n`);
  }

  private checkName(name: string): string {
    const trimmed = name.trim();
    if (trimmed === '' || /[().,:;[\]{}\\%$]/.test(trimmed)) {
      refuse(`"${name}" is not a node name: use letters, digits, spaces, - or _.`);
    }
    if (this.names.has(trimmed)) refuse(`there is a node named ${trimmed} already.`);
    return trimmed;
  }

  private async addNode(op: Operation, text: string): Promise<void> {
    if (!balanced(text)) refuse('the text has unbalanced braces or an unescaped %.');
    const options = (op.options ?? '').trim().replace(/^\[|\]$/g, '');
    if (!balanced(options)) refuse('`options` has unbalanced braces or a %.');
    const taken = this.names;
    let number = 1;
    while (taken.has(`n${number}`)) number++;
    const name = op.name === undefined ? `n${number}` : this.checkName(op.name);
    const sizes = [
      ...(op.width === undefined ? [] : [`minimum width=${op.width}cm`]),
      ...(op.height === undefined ? [] : [`minimum height=${op.height}cm`]),
    ];
    const list = [options, ...(op.image === undefined ? sizes : [])].filter(Boolean).join(', ');
    const at = op.position ?? { x: 0, y: 0 };
    const unit = this.ownsUnits() ? 'cm' : '';
    const transform = this.picture.snapshot.semantic.scene.rootTransform;
    const local = (value: number, scale: number, shift: number): number =>
      toCm((value * CM - shift) / scale);
    const x = transform ? local(at.x ?? 0, transform.a || 1, transform.e) : (at.x ?? 0);
    const y = transform ? local(at.y ?? 0, transform.d || 1, transform.f) : (at.y ?? 0);
    await this.insert(
      `\\node${list ? `[${list}]` : ''} (${name}) at (${x}${unit},${y}${unit}) {${text}};`,
    );
    if (op.relativeTo !== undefined) await this.place(this.find(name), op);
  }

  private async addImage(op: Operation): Promise<void> {
    const image =
      op.image?.trim() ?? refuse('it needs `image`, the includePath of acadus_tikz_import_image.');
    if (image === '' || /[{}\\%#$]/.test(image))
      refuse(`"${image}" cannot be written in \\includegraphics.`);
    const options = [
      ...(op.width === undefined ? [] : [`width=${op.width}cm`]),
      ...(op.height === undefined ? [] : [`height=${op.height}cm`]),
    ];
    if (options.length === 0) options.push('width=3cm');
    const extra = (op.options ?? '').trim().replace(/^\[|\]$/g, '');
    await this.addNode(
      {
        ...op,
        options: extra.includes('inner sep')
          ? extra
          : ['inner sep=0pt', extra].filter(Boolean).join(', '),
      },
      `\\includegraphics[${options.join(',')}]{${image}}`,
    );
    if (
      !/\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\b(graphicx|tikz-cd)\b/.test(this.picture.everything)
    ) {
      this.notes.add('The preamble needs \\usepackage{graphicx} for \\includegraphics.');
    }
    if (
      graphicsNames(this.picture.source).includes(image) &&
      this.picture.snapshot.missingGraphics.includes(image)
    ) {
      this.notes.add(`${image} was not found, so its size is a guess.`);
    }
  }

  // Icons: one scope each, which the engine sees as loose paths

  private placedIcons(): PlacedIcon[] {
    const span = this.picture.snapshot.parse.figures.find(
      (f) => f.id === this.picture.snapshot.parse.activeFigureId,
    )?.span;
    if (!span) return [];
    const { from, to } = this.local(span);
    return findIcons(this.picture.source, from, to);
  }

  /** A point in the units of the picture, in pt of the page, and back. */
  private get frame(): { scale: { x: number; y: number }; shift: { x: number; y: number } } {
    const t = this.picture.snapshot.semantic.scene.rootTransform;
    return {
      scale: { x: t?.a || 1, y: t?.d || 1 },
      shift: { x: t?.e ?? 0, y: t?.f ?? 0 },
    };
  }

  private iconElement(icon: PlacedIcon): DescribedElement {
    const { scale, shift } = this.frame;
    const x = icon.shift.x * unitPt(icon) * scale.x + shift.x;
    const y = icon.shift.y * unitPt(icon) * scale.y + shift.y;
    const half = {
      x: (icon.widthCm * CM * Math.abs(scale.x)) / 2,
      y: (icon.heightCm * CM * Math.abs(scale.y)) / 2,
    };
    return {
      id: iconId(icon),
      kind: 'shape',
      ...(icon.name === undefined ? {} : { name: icon.name }),
      line: this.picture.source.slice(0, icon.from).split('\n').length,
      range: { from: icon.from, to: icon.to },
      box: { minX: x - half.x, maxX: x + half.x, minY: y - half.y, maxY: y + half.y },
      style: {},
    };
  }

  private moveIcon(icon: PlacedIcon, dx: number, dy: number): Promise<void> {
    const { scale } = this.frame;
    const { from, to, x, y } = icon.shift;
    const unit = this.ownsUnits() ? 'cm' : '';
    const pt = unitPt(icon);
    return this.splice(
      from,
      to,
      `${toCm(x * pt + dx / scale.x)}${unit},${toCm(y * pt + dy / scale.y)}${unit}`,
    );
  }

  private async addIcon(op: Operation): Promise<void> {
    const id = op.icon?.trim() ?? refuse('it needs `icon`, an id of acadus_tikz_search_icons.');
    const icon =
      this.icons.get(id) ??
      refuse(`there is no icon ${id}. Find one with acadus_tikz_search_icons.`);
    const size = op.width ?? 1;
    if (!(size > 0 && size <= 30)) refuse('`width` is the size of the icon in cm.');
    const color = (op.color ?? 'black').trim();
    if (!COLOR.test(color)) refuse('`color` is a color name or a mix such as blue!60!black.');
    const taken = this.names;
    let number = 1;
    while (taken.has(`icon${number}`)) number++;
    const name = op.name === undefined ? `icon${number}` : this.checkName(op.name);
    const { scale, shift } = this.frame;
    const local = (cm: number, by: number, add: number) => (cm * CM - add) / by / CM;
    let tikz: string;
    try {
      tikz = this.picture.engine.iconToTikz(icon.shape, {
        size: size / Math.abs(scale.x),
        at: {
          x: local(op.position?.x ?? 0, scale.x, shift.x),
          y: local(op.position?.y ?? 0, scale.y, shift.y),
        },
        color,
        name,
        ownUnits: this.ownsUnits(),
        comment: iconComment(icon),
      });
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error));
    }
    if (op.color !== undefined && this.picture.engine.hasOwnColors(icon.shape)) {
      this.notes.add(
        `${id} has colors of its own, so \`color\` changes only part of it or nothing.`,
      );
    }
    await this.insert(tikz);
    if (op.relativeTo !== undefined) await this.place(this.find(name), op);
  }

  private nodeEnd(ref: string | undefined, what: string): string {
    const wanted = ref?.trim() ?? refuse(`it needs \`${what}\`, a node name.`);
    const names = this.names;
    if (names.has(wanted)) return wanted;
    const dot = wanted.lastIndexOf('.');
    if (dot > 0 && names.has(wanted.slice(0, dot))) return wanted;
    return refuse(
      `there is no node named ${wanted}. Named nodes: ${[...names].join(', ') || 'none'}.`,
    );
  }

  private async connect(op: Operation): Promise<void> {
    const from = this.nodeEnd(op.from, 'from');
    const to = this.nodeEnd(op.to, 'to');
    const arrow = op.arrow ?? '->';
    if (!['->', '<-', '<->', '-'].includes(arrow)) refuse('`arrow` is ->, <-, <-> or -.');
    const options = (op.options ?? '').trim().replace(/^\[|\]$/g, '');
    if (!balanced(options)) refuse('`options` has unbalanced braces or a %.');
    const list = [arrow === '-' ? '' : arrow, options].filter(Boolean).join(', ');
    let joint = { straight: '--', 'horizontal-vertical': '-|', 'vertical-horizontal': '|-' }[
      op.route ?? 'straight'
    ];
    if (joint === undefined)
      refuse('`route` is straight, horizontal-vertical or vertical-horizontal.');
    if (op.bend !== undefined) {
      if (op.bend !== 'left' && op.bend !== 'right') refuse('`bend` is left or right.');
      joint = `to[bend ${op.bend}=30]`;
    }
    let label = '';
    if (op.label !== undefined) {
      if (!balanced(op.label)) refuse('the label has unbalanced braces or a %.');
      const side = op.labelSide ?? 'above';
      if (!['above', 'below', 'left', 'right', 'on'].includes(side))
        refuse('`labelSide` is above, below, left, right or on.');
      const style = side === 'on' ? 'fill=white, inner sep=1pt' : side;
      label = `node[${style}, font=\\footnotesize] {${op.label}} `;
    }
    await this.insert(`\\draw${list ? `[${list}]` : ''} (${from}) ${joint} ${label}(${to});`);
    const known = this.picture.description.paths;
    const last = known[known.length - 1];
    if (last && op.label !== undefined && last.lines.length > 0) {
      const line = last.lines[0]!;
      const length = Math.hypot(line.at(-1)!.x - line[0]!.x, line.at(-1)!.y - line[0]!.y);
      if (length < 0.4 * CM) this.notes.add('The arrow with the label is shorter than 0.4 cm.');
    }
  }

  private async addRaw(op: Operation): Promise<void> {
    const tikz = op.tikz?.trim() ?? refuse('it needs `tikz`.');
    if (/\\(begin|end)\s*\{(tikzpicture|document)\}/.test(tikz))
      refuse('give statements only, without the picture itself.');
    if (/\\(write18|input|include|openout|write)\b/.test(tikz))
      refuse('statements that read or write files are not added.');
    const before = op.before === undefined ? undefined : this.find(op.before, 'before');
    const count = this.picture.description.elements.length;
    await this.insert(tikz.replace(/\r\n/g, '\n'), before);
    if (this.picture.description.elements.length === count) {
      this.notes.add(
        'The added TikZ draws nothing the engine can see. Check it with acadus_tikz_render.',
      );
    }
  }

  private async delete(op: Operation): Promise<void> {
    const elements = this.many(op, 1);
    const doomed = new Set(elements.map((e) => e.id));
    const names = new Set(
      elements.flatMap((e) => [...(e.name === undefined ? [] : [e.name]), ...(e.members ?? [])]),
    );
    const source = this.picture.source;
    const leaning = this.picture.description.elements.filter((e) => {
      if (doomed.has(e.id) || e.kind === 'label') return false;
      const text = source.slice(e.range.from, e.range.to);
      return [...names].some((name) => {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const own = new RegExp(`\\b(node|coordinate)(\\s*\\[[^\\]]*\\])?\\s*\\(${escaped}\\)`);
        return new RegExp(`[(=]\\s*${escaped}(\\.[\\w ]+)?\\)|\\bof\\s*=?\\s*${escaped}\\b`).test(
          text.replace(own, ''),
        );
      });
    });
    if (leaning.length > 0 && !op.withConnections) {
      refuse(
        `${leaning.map((e) => e.name ?? this.startIdOf(e.id)).join(', ')} refer${leaning.length === 1 ? 's' : ''} to ${[...names].join(', ')}. Delete them too with "withConnections": true, or change them first.`,
      );
    }
    // From the last to the first, so that the ids before each stay what they are.
    const all = [...elements, ...leaning].sort((a, b) => b.range.from - a.range.from);
    let next = source;
    for (const element of all) {
      let { from, to } = element.range;
      const lineStart = next.lastIndexOf('\n', from - 1) + 1;
      const lineEnd = next.indexOf('\n', to);
      if (element.kind !== 'label') {
        if (
          /^[ \t]*$/.test(next.slice(lineStart, from)) &&
          lineEnd >= 0 &&
          /^[ \t]*$/.test(next.slice(to, lineEnd))
        ) {
          from = lineStart;
          to = lineEnd + 1;
        }
      }
      next = next.slice(0, from) + next.slice(to);
    }
    this.tracked = this.tracked.filter((t) => !all.some((e) => e.id === t.current));
    await this.replace(next);
  }

  private async duplicate(op: Operation): Promise<void> {
    const element = this.find(op.element);
    if (element.kind === 'label') refuse('a label on a path is duplicated with its path.');
    const source = this.picture.source;
    let text = source.slice(element.range.from, element.range.to);
    let name: string | undefined;
    if (element.name !== undefined) {
      const taken = this.names;
      let number = 2;
      while (taken.has(`${element.name}${number}`)) number++;
      name = op.name === undefined ? `${element.name}${number}` : this.checkName(op.name);
      text = text.replace(`(${element.name})`, () => `(${name})`);
    }
    const end = source.indexOf('\n', element.range.to);
    const at = end < 0 ? element.range.to : end;
    const lineStart = source.lastIndexOf('\n', element.range.from - 1) + 1;
    const indent = /^[ \t]*/.exec(source.slice(lineStart))![0];
    const before = new Set(this.tracked.map((t) => t.current));
    const count = this.picture.description.elements.length;
    await this.splice(at, at, `\n${indent}${text}`);
    const copies = this.picture.description.elements;
    if (copies.length <= count) refuse('the copy could not be made.');
    const index = copies.findIndex((e) => e.range.from >= at);
    const copy = name === undefined ? copies[index] : copies.find((e) => e.name === name);
    if (!copy || before.size === 0) return;
    const by = op.by ?? { x: 0, y: -1 };
    await this.moveBy(copy, (by.x ?? 0) * CM, (by.y ?? 0) * CM);
  }

  private async reorder(op: Operation): Promise<void> {
    const directions = {
      front: 'bringToFront',
      back: 'sendToBack',
      forward: 'bringForward',
      backward: 'sendBackward',
    } as const;
    const direction = directions[op.direction as keyof typeof directions];
    if (!direction) refuse('`direction` is front, back, forward or backward.');
    await this.act({
      kind: 'reorderElements',
      elementIds: this.many(op, 1).map((e) => e.id),
      direction,
    });
  }

  private async ungroup(op: Operation): Promise<void> {
    const wanted =
      op.element ?? refuse('it needs `element`, a group id or an element of the group.');
    const inGroup = this.picture.description.elements.find((e) => e.group === wanted);
    const group = inGroup ? wanted : this.find(wanted).group;
    if (!group) refuse(`${wanted} is in no group.`);
    await this.act({ kind: 'ungroupElements', elementIds: [group] });
  }

  // Source positions

  private local(span: Range): Range {
    const offset = this.picture.snapshot.contextLength;
    return { from: span.from - offset, to: span.to - offset };
  }

  private afterNodeKeyword(from: number): number {
    return this.picture.source.startsWith('node', from) ? from + 4 : from;
  }

  private statement(id: string): Statement | undefined {
    const visit = (list: Statement[]): Statement | undefined => {
      for (const statement of list) {
        if (statement.id === id || statement.items?.some((item) => item.id === id))
          return statement;
        const inner = statement.body && visit(statement.body);
        if (inner) return inner;
      }
      return undefined;
    };
    return visit(this.picture.snapshot.parse.figure.body);
  }

  /** The node of a statement: the one with `id` when the element is a label on a path. */
  private nodeItem(statement: Statement | undefined, id?: string): Item | undefined {
    const nodes = statement?.items?.filter((item) => item.kind === 'Node') ?? [];
    return nodes.find((item) => item.id === id) ?? (nodes.length === 1 ? nodes[0] : undefined);
  }
}

function center(box: Box): { x: number; y: number } {
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
}

function count(messages: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const message of messages) out.set(message, (out.get(message) ?? 0) + 1);
  return out;
}
