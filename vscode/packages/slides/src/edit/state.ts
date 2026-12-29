/**
 * A document while operations change it one after the other. Ids and offsets of an operation are those of the document
 * as it was at the start, so the state follows each element through the changes. At the end the changes are one list
 * against the first source.
 */
import { flattenElements, parseDeck } from '../parse';
import {
  type Box,
  type Deck,
  type MeasuredPage,
  type MeasuredText,
  type Measurements,
  type Slide,
  type SlideEdit,
  SlideEditRefused,
  type SlideElement,
  type TextChange,
  type TextRange,
} from '../types';

export interface EditContext {
  /** Of the source as it is before the edit. Needed to place what TeX arranges, and to align. */
  measurements?: Measurements;
  /** The step whose positions count for an element that moves between steps. The first one it shows on when absent. */
  step?: number;
  /** The preamble of the root document, when the source is a part that another file inputs. */
  preamble?: string;
}

export function refuse(message: string): never {
  throw new SlideEditRefused(message);
}

/** Text that a change takes along from another place. */
export interface Moved {
  range: TextRange;
  /** Which change of the list holds it, and where in its text it starts. */
  change: TextChange;
  offset: number;
}

/**
 * What an operation writes: new source, blocks around what is there, or what the deck has already in another place or
 * once more.
 */
export type Origin = 'new' | 'placed' | 'known';

/** A piece of the text: a part of the first source, or something new. */
type Piece = { from: number; to: number } | { text: string; origin: Origin };

const lengthOf = (piece: Piece): number =>
  'text' in piece ? piece.text.length : piece.to - piece.from;

function cut(piece: Piece, from: number, to: number): Piece {
  return 'text' in piece
    ? { ...piece, text: piece.text.slice(from, to) }
    : { from: piece.from + from, to: piece.from + to };
}

const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** A change without the text at its ends that stays the same. */
function smallest(source: string, { range, text }: TextChange): TextChange {
  let { from, to } = range;
  let start = 0;
  let end = text.length;
  while (from < to && start < end && source[from] === text[start]) {
    from++;
    start++;
  }
  while (to > from && end > start && source[to - 1] === text[end - 1]) {
    to--;
    end--;
  }
  if (
    start > 0 &&
    (isLowSurrogate(source.charCodeAt(from)) || isLowSurrogate(text.charCodeAt(start)))
  ) {
    from--;
    start--;
  }
  if (isLowSurrogate(source.charCodeAt(to)) || isLowSurrogate(text.charCodeAt(end))) {
    to = Math.min(range.to, to + 1);
    end = Math.min(text.length, end + 1);
  }
  return { range: { from, to }, text: text.slice(start, end) };
}

const RELAX = '\\relax';

interface Anchor {
  /** Start of the element itself, or -1 when it is gone. */
  at: number;
  kind: string;
}

export class EditState {
  source: string;
  deck: Deck;
  /** What to select afterwards, as offsets into the current source. */
  private selected: number[] = [];
  private pieces: Piece[];
  /** Of the operation that runs. */
  origin: Origin = 'new';
  /** By the id at the start. */
  private readonly anchors = new Map<string, Anchor>();
  private readonly slideAnchors: number[];
  private readonly sectionAnchors: number[];
  private readonly offsets = new Map<number, number>();
  private readonly pins: { at: number }[] = [];
  /** How far an element was moved from where it was measured. */
  readonly shifts = new Map<string, { x: number; y: number }>();

  constructor(
    readonly first: string,
    readonly context: EditContext,
  ) {
    this.source = first;
    this.deck = this.parse();
    this.pieces = [{ from: 0, to: first.length }];
    this.slideAnchors = this.deck.slides.map((slide) => slide.range.from);
    this.sectionAnchors = this.deck.sections.map((section) => section.range.from);
    for (const slide of this.deck.slides) {
      for (const element of flattenElements(slide.elements)) {
        this.anchors.set(element.id, { at: element.innerRange.from, kind: element.kind });
      }
    }
  }

  private parse(): Deck {
    const { preamble } = this.context;
    return parseDeck(this.source, preamble === undefined ? {} : { preamble });
  }

  /** Follow an offset of the first source, for a range that an operation names. */
  follow(offsets: readonly number[]): void {
    for (const offset of offsets) this.offsets.set(offset, offset);
  }

  /** An offset of the current source that goes along with later changes. */
  pin(at: number): { readonly at: number } {
    const pin = { at };
    this.pins.push(pin);
    return pin;
  }

  offset(offset: number): number {
    const now = this.offsets.get(offset) ?? -1;
    if (now < 0) refuse('The text that this names was changed by an earlier operation.');
    return now;
  }

  /** The slide that had this index at the start. */
  slide(index: number): Slide {
    const at = Number.isInteger(index) ? this.slideAnchors[index] : undefined;
    if (at === undefined) {
      const count = this.slideAnchors.length;
      refuse(
        count === 0
          ? 'The document has no slide.'
          : `There is no slide ${index}. Slides go from 0 to ${count - 1}.`,
      );
    }
    if (at < 0) refuse(`Slide ${index} was deleted by an earlier operation.`);
    const slide = this.slideAt(at);
    return slide ?? refuse(`Slide ${index} can no longer be read after the earlier operations.`);
  }

  get slideCount(): number {
    return this.slideAnchors.length;
  }

  /** The section that had this index at the start, as its index in the current deck. */
  section(index: number): number {
    const at = Number.isInteger(index) ? this.sectionAnchors[index] : undefined;
    if (at === undefined) {
      const count = this.sectionAnchors.length;
      refuse(
        count === 0
          ? 'The document has no section.'
          : `There is no section ${index}. Sections go from 0 to ${count - 1}.`,
      );
    }
    const now = this.deck.sections.findIndex((section) => section.range.from === at);
    if (at < 0 || now < 0) refuse(`Section ${index} was deleted by an earlier operation.`);
    return now;
  }

  /** The element that had this id at the start. */
  element(id: string): SlideElement {
    const anchor = this.anchors.get(id);
    if (!anchor) refuse(`There is no element ${id}.`);
    if (anchor.at < 0) refuse(`Element ${id} was deleted by an earlier operation.`);
    return (
      this.elementAt(anchor.at, anchor.kind) ??
      refuse(`Element ${id} can no longer be read after the earlier operations.`)
    );
  }

  private elementAt(at: number, kind?: string): SlideElement | undefined {
    const slide = this.slideAt(at);
    if (!slide) return undefined;
    const all = flattenElements(slide.elements);
    const inside = all.filter((element) => element.innerRange.from === at);
    return (
      inside.find((element) => element.kind === kind) ??
      inside[0] ??
      all.find((element) => element.range.from === at) ??
      // A new text that starts with a space or a comment.
      all.find((element) => element.range.from <= at && at < element.range.to) ??
      // A new text behind the space or the `\relax` that an edit put before it.
      all.find(
        ({ range }) =>
          range.from > at && /^\s*(?:\\relax\s*)?$/.test(this.source.slice(at, range.from)),
      )
    );
  }

  private slideAt(at: number): Slide | undefined {
    return this.deck.slides.find((slide) => slide.range.from <= at && at < slide.range.to);
  }

  slideOf(element: SlideElement): Slide {
    return this.deck.slides[Number(element.id.split('/')[0])] as Slide;
  }

  parentOf(element: SlideElement): SlideElement | undefined {
    const [slide, path = ''] = element.id.split('/');
    const parent = path.split('.').slice(0, -1).join('.');
    return parent === ''
      ? undefined
      : flattenElements((this.deck.slides[Number(slide)] as Slide).elements).find(
          (e) => e.id === `${slide}/${parent}`,
        );
  }

  /** The elements beside this one, itself included. */
  siblings(element: SlideElement): SlideElement[] {
    return this.parentOf(element)?.children ?? this.slideOf(element).elements;
  }

  /** The id at the start of an element of the current deck. */
  firstId(element: SlideElement): string | undefined {
    for (const [id, anchor] of this.anchors) {
      if (anchor.at === element.innerRange.from && this.element(id).id === element.id) return id;
    }
    return undefined;
  }

  /** Whether an element of the first source is one that TeX sets as wide as the text. */
  wasWide(id: string): boolean {
    return /^(text|list|block)$/.test(this.anchors.get(id)?.kind ?? '');
  }

  /** The page that says where an element is. */
  private pageOf(id: string): MeasuredPage | undefined {
    const slide = Number(id.split('/')[0]);
    const pages = (this.context.measurements?.pages ?? []).filter(
      (page) => page.slide === slide && page.boxes[id],
    );
    const { step } = this.context;
    return pages.find((page) => step !== undefined && page.step === step) ?? pages[0];
  }

  /** Where TeX put an element, with the moves since then. */
  box(id: string | undefined): Box | undefined {
    const box = id === undefined ? undefined : this.pageOf(id)?.boxes[id];
    if (!box) return undefined;
    const shift = this.shifts.get(id as string);
    return shift ? { ...box, x: box.x + shift.x, y: box.y + shift.y } : box;
  }

  /** Where TeX was before the space above an element. */
  top(id: string): number | undefined {
    return this.pageOf(id)?.tops?.[id];
  }

  /** The line of the first text of an element. */
  firstLine(id: string): MeasuredText | undefined {
    return this.pageOf(id)
      ?.texts.filter((text) => text.id === id)
      .sort((a, b) => a.part - b.part)[0];
  }

  /** How far an element was moved since TeX put it on its page. */
  shiftOf(id: string): { x: number; y: number } {
    return this.shifts.get(id) ?? { x: 0, y: 0 };
  }

  shift(id: string, x: number, y: number): void {
    const known = this.shiftOf(id);
    this.shifts.set(id, { x: known.x + x, y: known.y + y });
  }

  /**
   * Beamer takes a brace at the start of a frame for its title or subtitle, also on a later line. Where the text of a
   * change would lead to that, a command has to stand before the brace. Returns its place in the text.
   */
  private guardAt({ range, text }: TextChange): number | undefined {
    const slide = this.deck.slides.find(
      ({ bodyRange }) => bodyRange.from <= range.from && range.from <= bodyRange.to,
    );
    if (!slide || !this.source.startsWith('\\begin', slide.range.from)) return undefined;
    const { from, to } = slide.bodyRange;
    if (this.source.slice(from, range.from).trim() !== '') return undefined;
    // Right behind the options it is meant as a title.
    if (range.from === from && text.startsWith('{')) return undefined;
    const lead = text.length - text.trimStart().length;
    if (lead < text.length) return text[lead] === '{' ? lead : undefined;
    return range.to > range.from && this.source.slice(range.to, to).trimStart().startsWith('{')
      ? lead
      : undefined;
  }

  /** Whether a letter would now follow a command whose name ended at the start of a change. */
  private joinsCommand({ from, to }: TextRange, text: string): boolean {
    const next = text === '' ? this.source.charAt(to) : text.charAt(0);
    if (!/[A-Za-z]/.test(next) || /[A-Za-z]/.test(this.source.charAt(from))) return false;
    const command = /(\\+)[A-Za-z]+$/.exec(this.source.slice(Math.max(0, from - 60), from));
    return command !== null && (command[1] as string).length % 2 === 1;
  }

  /** Makes changes of the current source, which must not overlap, and reads the deck again. */
  apply(changes: readonly TextChange[], moved: readonly Moved[] = []): void {
    const taken = new Set(moved.map((move) => move.change));
    const pairs = changes
      .map((change) => ({
        change,
        small: taken.has(change) ? change : smallest(this.source, change),
      }))
      .filter(({ small }) => small.text !== '' || small.range.to > small.range.from)
      .sort(
        (a, b) => a.small.range.from - b.small.range.from || a.small.range.to - b.small.range.to,
      );
    if (pairs.length === 0) return;
    const guards = new Map<TextChange, number>();
    for (const pair of pairs) {
      const at = this.guardAt(pair.small);
      if (at === undefined) continue;
      guards.set(pair.change, at);
      const { range, text } = pair.small;
      pair.small = { range, text: text.slice(0, at) + RELAX + text.slice(at) };
    }
    for (const pair of pairs) {
      const { range, text } = pair.small;
      if (!taken.has(pair.change) && this.joinsCommand(range, text)) {
        pair.small = { range, text: ` ${text}` };
      }
    }
    let source = '';
    let at = 0;
    const starts = new Map<TextChange, number>();
    const pieces: Piece[] = [];
    let index = 0;
    let before = 0;
    /** Copies the pieces up to an offset of the current source, or drops them. */
    const take = (to: number, keep: boolean): void => {
      let from = at;
      while (from < to) {
        const piece = this.pieces[index] as Piece;
        const length = lengthOf(piece);
        const stop = Math.min(to, before + length);
        if (keep && stop > from) pieces.push(cut(piece, from - before, stop - before));
        from = stop;
        if (stop === before + length) {
          before += length;
          index++;
        }
      }
      at = to;
    };
    for (const { change, small } of pairs) {
      if (small.range.from < at) refuse('Two changes of this edit touch the same text.');
      source += this.source.slice(at, small.range.from);
      take(small.range.from, true);
      starts.set(change, source.length);
      source += small.text;
      if (small.text !== '') pieces.push({ text: small.text, origin: this.origin });
      take(small.range.to, false);
    }
    source += this.source.slice(at);
    take(this.source.length, true);

    const map = (offset: number): number => {
      if (offset < 0) return -1;
      for (const { range, change, offset: into } of moved) {
        if (offset >= range.from && offset < range.to) {
          const guard = guards.get(change);
          const late = guard !== undefined && guard <= into ? RELAX.length : 0;
          return (starts.get(change) as number) + late + into + offset - range.from;
        }
      }
      let shift = 0;
      for (const { small, change } of pairs) {
        const { from, to } = small.range;
        if (offset < from) break;
        if (offset >= to) shift += small.text.length - (to - from);
        else return offset === from && small.text !== '' ? (starts.get(change) as number) : -1;
      }
      return offset + shift;
    };
    for (const anchor of this.anchors.values()) anchor.at = map(anchor.at);
    this.slideAnchors.forEach((offset, i) => (this.slideAnchors[i] = map(offset)));
    this.sectionAnchors.forEach((offset, i) => (this.sectionAnchors[i] = map(offset)));
    for (const [key, offset] of this.offsets) this.offsets.set(key, map(offset));
    for (const pin of this.pins) pin.at = map(pin.at);
    this.selected = this.selected.map(map).filter((offset) => offset >= 0);
    this.source = source;
    this.pieces = pieces;
    this.deck = this.parse();
  }

  /** Selects elements of the current deck when the edit is done. */
  select(elements: readonly SlideElement[]): void {
    this.selected = elements.map((element) => element.innerRange.from);
  }

  /** Selects the element that is at an offset of the current source. */
  selectAt(offset: number): void {
    const element = this.elementAt(offset);
    if (element) this.select([element]);
  }

  selection(): SlideElement[] {
    return this.selected.flatMap((offset) => this.elementAt(offset) ?? []);
  }

  /** The offsets that are selected. */
  takeSelected(): number[] {
    return this.selected;
  }

  selectOffsets(offsets: readonly number[]): void {
    this.selected = [...offsets];
  }

  /**
   * Sources that replaced others. A change keeps what the old and the new text share, so that a command that is new can
   * lack its first letters in {@link added}.
   */
  readonly replaced: { before: string; after: string }[] = [];

  /** The text of an origin that was not in the first source. */
  added(origin: Origin): string {
    return this.pieces
      .map((piece) => ('text' in piece && piece.origin === origin ? piece.text : '\n'))
      .join('');
  }

  edit(): SlideEdit {
    const changes: TextChange[] = [];
    let at = 0;
    let text = '';
    const flush = (to: number): void => {
      if (text !== '' || to > at) {
        const change = smallest(this.first, { range: { from: at, to }, text });
        if (change.text !== '' || change.range.to > change.range.from) changes.push(change);
      }
      text = '';
    };
    for (const piece of this.pieces) {
      if ('text' in piece) text += piece.text;
      else {
        flush(piece.from);
        at = piece.to;
      }
    }
    flush(this.first.length);
    const select = this.selected.flatMap((offset) => this.elementAt(offset)?.id ?? []);
    return {
      source: this.source,
      changes,
      ...(select.length > 0 ? { select: [...new Set(select)] } : {}),
    };
  }
}
