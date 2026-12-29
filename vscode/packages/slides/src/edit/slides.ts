/** Edits of whole slides: their order, title, options, transition and notes. */
import { LAYOUTS } from '../layouts';
import { argument, nextCommand, skipSpace } from '../tex';
import type { Deck, Slide, TextChange, TextRange } from '../types';
import {
  aboveComments,
  checked,
  indentAt,
  inComment,
  insertAt,
  lineEnd,
  lineStart,
  remove,
  startsLine,
} from './lines';
import { type EditState, type Moved, refuse } from './state';

/** The transitions of Beamer, without the backslash. */
export const TRANSITIONS = [
  'transfade',
  'transdissolve',
  'transpush',
  'transcover',
  'transuncover',
  'transwipe',
  'transblindshorizontal',
  'transblindsvertical',
  'transboxin',
  'transboxout',
  'transglitter',
  'transsplithorizontalin',
  'transsplithorizontalout',
  'transsplitverticalin',
  'transsplitverticalout',
  'transfly',
  'transreplace',
] as const;

/** A slide that `\maketitle` makes outside a frame. */
const isBare = (slide: Slide): boolean =>
  slide.range.from === slide.bodyRange.from && slide.range.to === slide.bodyRange.to;

/** A frame with its text, whatever made it before. */
export function asFrame(state: EditState, slide: Slide): Slide {
  if (!isBare(slide)) return slide;
  const { index } = slide;
  // The title page keeps its place in the text, so that its id goes on naming it.
  state.apply([
    insertAt(slide.range.from, '\\begin{frame}\n  '),
    { range: slide.range, text: '\\titlepage' },
    insertAt(slide.range.to, '\n\\end{frame}'),
  ]);
  return state.deck.slides[index] as Slide;
}

/** The slide with the notes that follow it. */
function whole(state: EditState, slide: Slide): TextRange {
  let { to } = slide.range;
  for (const note of slide.notes) {
    if (note.range.from >= to && /^\s*$/.test(state.source.slice(to, note.range.from))) {
      to = note.range.to;
    }
  }
  return { from: slide.range.from, to };
}

/** Notes that stand elsewhere, for example after a comment. */
const farNotes = (state: EditState, slide: Slide): TextRange[] => {
  const { to } = whole(state, slide);
  return slide.notes.map((note) => note.range).filter((range) => range.from >= to);
};

/** Inserts source as a paragraph of its own before or after an offset. */
function between(
  state: EditState,
  at: number,
  text: string,
  side: 'before' | 'after',
): TextChange & { lead: number } {
  const { source } = state;
  if (side === 'before') {
    const lead = startsLine(source, at) ? '' : '\n';
    return { ...insertAt(at, `${lead}${text}\n\n${indentAt(source, at)}`), lead: lead.length };
  }
  const rest = source.slice(at, lineEnd(source, at));
  const lead = `\n\n${indentAt(source, lineStart(source, at))}`;
  // A comment behind the slide stays on its line.
  if (/^\s*%/.test(rest)) {
    const end = lineEnd(source, at);
    return { ...insertAt(end, `${lead}${text}`), lead: lead.length };
  }
  return { ...insertAt(at, `${lead}${text}${rest.trim() === '' ? '' : '\n'}`), lead: lead.length };
}

/** Where a new slide goes so that it has the given index afterwards. */
function placeFor(state: EditState, index: number, text: string): TextChange & { lead: number } {
  const { slides, documentStart } = state.deck;
  const count = slides.length;
  if (!Number.isInteger(index) || index < 0 || index > count) {
    refuse(`A new slide can have an index from 0 to ${count}.`);
  }
  if (index > 0) {
    const previous = slides[index - 1] as Slide;
    return between(state, whole(state, previous).to, text, 'after');
  }
  const first = slides[0];
  if (first) return between(state, first.range.from, text, 'before');
  const { source } = state;
  const end = source.indexOf('\\end{document}', Math.max(0, documentStart));
  if (end >= 0) return between(state, end, text, 'before');
  return between(state, source.trimEnd().length, text, 'after');
}

export interface NewSlide {
  /** The index it gets. After the last one when absent. */
  at?: number;
  /** Id of a layout. `content` when neither this nor `source` is given. */
  layout?: string;
  /** A whole frame. */
  source?: string;
  title?: string;
  /** What is in the frame, in place of what the layout has. */
  body?: string;
}

export function addSlide(state: EditState, options: NewSlide): void {
  let text: string;
  if (options.source === undefined) {
    const layout = LAYOUTS.find((entry) => entry.id === (options.layout ?? 'content'));
    if (!layout) refuse(`The layouts are ${LAYOUTS.map((entry) => entry.id).join(', ')}.`);
    text = layout.source;
    if (options.body !== undefined) {
      const body = checked(options.body);
      const lines =
        body.includes('\\begin{verbatim}') || body.includes('lstlisting')
          ? body
          : body.replace(/^(?=.)/gm, '  ');
      const head = /^\\begin\{frame\}(\{Title\})?/.exec(text)?.[0] ?? '\\begin{frame}';
      const fragile = /\\begin\s*\{(verbatim|lstlisting|minted|Verbatim)|\\verb/.test(body);
      text = `${fragile ? head.replace('{frame}', '{frame}[fragile]') : head}\n${lines}\n\\end{frame}`;
    }
  } else {
    text = options.source.replace(/\r\n?/g, '\n').trim();
    if (!/^\\begin\s*\{frame\}[\s\S]*\\end\s*\{frame\}$/.test(text)) {
      refuse('The source of a new slide goes from \\begin{frame} to \\end{frame}.');
    }
    checked(text.replace(/^\\begin\s*\{frame\}/, '').replace(/\\end\s*\{frame\}$/, ''));
  }
  // An index counts the slides of the start, which earlier operations may have moved.
  const { at } = options;
  const index =
    at === undefined || at === state.slideCount ? state.deck.slides.length : state.slide(at).index;
  const change = placeFor(state, index, text);
  const start = change.range.from + change.lead;
  state.apply([change]);
  const slide = state.deck.slides.find((s) => s.range.from === start);
  if (slide && options.title !== undefined) setTitle(state, slide, 'title', options.title);
}

export function duplicateSlide(state: EditState, slide: Slide): void {
  const range = whole(state, slide);
  // A label can be defined once.
  const text = state.source.slice(range.from, range.to).replace(/\\label\s*\{[^{}]*\}/g, '');
  state.apply([between(state, range.to, text, 'after')]);
}

export function deleteSlides(
  state: EditState,
  slides: readonly Slide[],
  withSections = false,
): void {
  if (slides.length === 0) refuse('Name the slides to delete.');
  const before = new Set(emptySections(state.source, state.deck));
  const pins = state.deck.sections.flatMap((section, i) =>
    before.has(i) ? [] : [state.pin(section.range.from)],
  );
  state.apply(
    slides.flatMap((slide) => [
      remove(state.source, whole(state, slide)),
      ...farNotes(state, slide).map((range) => remove(state.source, range)),
    ]),
  );
  if (!withSections) return;
  const { sections } = state.deck;
  const gone = emptySections(state.source, state.deck).filter((i) =>
    pins.some((pin) => pin.at === sections[i]?.range.from),
  );
  state.apply(gone.map((i) => remove(state.source, (sections[i] as Section).range)));
}

/**
 * Slides in a new order with the space between them left as it is. Returns whether that was needed: where empty lines
 * part all of them, one slide can move without the others being written anew.
 */
function exchanged(state: EditState, order: readonly Slide[]): boolean {
  const { source, deck } = state;
  const places = order.flatMap((slide, i) => (slide.index === i ? [] : [i]));
  const [from = 0, to = 0] = [places[0], places.at(-1)];
  const spots = deck.slides.slice(from, to + 1).map((slide) => whole(state, slide));
  const gaps = spots.slice(1).map((spot, i) => source.slice((spots[i] as TextRange).to, spot.from));
  if (gaps.some((gap) => gap.trim() !== '')) return false;
  const start = source.slice(0, (spots[0] as TextRange).from);
  if (/\n[ \t]*\n[ \t]*$/.test(start) && gaps.every((gap) => gap === '\n\n')) return false;
  const moved: Moved[] = [];
  const changes = spots.map((spot, i): TextChange => {
    const range = whole(state, order[from + i] as Slide);
    const change = { range: spot, text: source.slice(range.from, range.to) };
    moved.push({ range, change, offset: 0 });
    return change;
  });
  state.apply(changes, moved);
  return true;
}

/** Moves slides so that the first of them has the index `to` among all slides afterwards. */
export function moveSlides(state: EditState, slides: readonly Slide[], to: number): void {
  const all = state.deck.slides;
  const moving = [...new Set(slides)].sort((a, b) => a.index - b.index);
  const first = moving[0];
  if (!first) refuse('Name the slides to move.');
  const rest = all.filter((slide) => !moving.includes(slide));
  if (!Number.isInteger(to) || to < 0 || to > rest.length) {
    refuse(`These slides can move to an index from 0 to ${rest.length}.`);
  }
  if (moving.every((slide, i) => slide.index === to + i)) return;
  if (exchanged(state, [...rest.slice(0, to), ...moving, ...rest.slice(to)])) return;
  const previous = rest[to - 1];
  const next = rest[to];
  // Towards the end a slide goes behind another one, towards the start before one: it joins that section.
  const behind = previous && (!next || first.index < previous.index);
  const place = behind ? whole(state, previous).to : (next as Slide).range.from;
  const { source } = state;
  const parts = moving.map((slide) => whole(state, slide));
  const text = parts.map((range) => source.slice(range.from, range.to)).join('\n\n');
  const change = between(state, place, text, behind ? 'after' : 'before');
  const moved: Moved[] = [];
  let offset = change.lead;
  for (const range of parts) {
    moved.push({ range, change, offset });
    offset += range.to - range.from + 2;
  }
  state.apply([...parts.map((range) => remove(source, range)), change], moved);
}

/** Where the options of `\begin{frame}` are, and where they would go. */
function optionsOf(state: EditState, slide: Slide): { ranges: TextRange[]; at: number } {
  const { source } = state;
  const head = source.slice(slide.range.from, slide.bodyRange.from);
  const open = /^\\begin\s*\{frame\}|^\\frame(?![A-Za-z])/.exec(head);
  let at = slide.range.from + (open?.[0].length ?? 0);
  const ranges: TextRange[] = [];
  for (;;) {
    const next = skipSpace(source, at, true);
    const char = source[next];
    if (next >= slide.bodyRange.from || (char !== '[' && char !== '<')) break;
    let depth = 0;
    let end = next;
    for (; end < slide.bodyRange.from; end++) {
      if (source[end] === '{') depth++;
      else if (source[end] === '}') depth--;
      else if (depth === 0 && source[end] === (char === '[' ? ']' : '>') && end > next) break;
    }
    if (char === '[' && source[next + 1] !== '<') ranges.push({ from: next + 1, to: end });
    at = end + 1;
  }
  return { ranges, at };
}

/** Sets or removes one option, such as `plain`, `t` or `fragile`. */
export function setSlideOption(state: EditState, slide: Slide, option: string, on: boolean): void {
  if (!/^[A-Za-z]+(=[\w.\\ ]+)?$/.test(option)) refuse(`${option} is not an option of a frame.`);
  slide = asFrame(state, slide);
  const key = option.split('=')[0] as string;
  const { ranges, at } = optionsOf(state, slide);
  const { source } = state;
  const parts = ranges.map((range) =>
    source
      .slice(range.from, range.to)
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  );
  const same = (part: string): boolean => {
    const name = part.split('=')[0]?.trim();
    // A slide has one vertical alignment.
    return name === key || (on && /^[tcb]$/.test(key) && /^[tcb]$/.test(name ?? ''));
  };
  if (
    on &&
    parts.flat().includes(option) &&
    !(/^[tcb]$/.test(key) && parts.flat().filter(same).length > 1)
  )
    return;
  const kept = parts.map((list) => list.filter((part) => !same(part)));
  if (on) {
    if (kept.length === 0) {
      state.apply([insertAt(at, `[${option}]`)]);
      return;
    }
    (kept[0] as string[]).push(option);
  }
  state.apply(
    ranges.flatMap((range, i) => {
      const list = kept[i] as string[];
      if (
        list.length === (parts[i] as string[]).length &&
        list.every((p, j) => p === parts[i]?.[j])
      )
        return [];
      return list.length === 0
        ? [{ range: { from: range.from - 1, to: range.to + 1 }, text: '' }]
        : [{ range, text: list.join(',') }];
    }),
  );
}

/** Writes or removes the title or the subtitle of a slide. The text is LaTeX. */
export function setTitle(
  state: EditState,
  slide: Slide,
  which: 'title' | 'subtitle',
  text: string | null,
): void {
  slide = asFrame(state, slide);
  const { source } = state;
  const value = text === null ? '' : checked(text.trim(), false);
  const command = which === 'title' ? '\\frametitle' : '\\framesubtitle';
  const known = slide[which];
  /** Whether a title is an argument of the frame. */
  const inHead = (range: TextRange): boolean => range.to < slide.bodyRange.from;
  if (known) {
    if (value !== '') {
      state.apply([{ range: known.range, text: value }]);
      return;
    }
    if (inHead(known.range)) {
      const last = known.range.to + 1 === slide.bodyRange.from;
      const next = source.charAt(skipSpace(source, slide.bodyRange.from));
      state.apply([
        last && next !== '{'
          ? { range: { from: known.range.from - 1, to: known.range.to + 1 }, text: '' }
          : { range: known.range, text: '' },
      ]);
      return;
    }
    const from = source.lastIndexOf(command, known.range.from);
    state.apply([remove(source, { from, to: known.range.to + 1 })]);
    return;
  }
  if (value === '') return;
  const environment = source.startsWith('\\begin', slide.range.from);
  if (which === 'title' && environment && !slide.subtitle) {
    state.apply([insertAt(slide.bodyRange.from, `{${value}}`)]);
    return;
  }
  const { title } = slide;
  if (which === 'subtitle' && title && environment && title.range.to + 1 === slide.bodyRange.from) {
    state.apply([insertAt(slide.bodyRange.from, `{${value}}`)]);
    return;
  }
  const at = title && !inHead(title.range) ? title.range.to + 1 : slide.bodyRange.from;
  state.apply([insertAt(at, `\n${bodyIndent(state, slide)}${command}{${value}}`)]);
}

/** The indentation that the content of a slide has. */
export function bodyIndent(state: EditState, slide: Slide): string {
  const { source } = state;
  for (const element of slide.elements) {
    if (startsLine(source, element.range.from) && element.kind !== 'code') {
      return indentAt(source, element.range.from);
    }
  }
  return `${indentAt(source, slide.range.from)}  `;
}

function transitionRange(state: EditState, slide: Slide): TextRange | undefined {
  if (!slide.transition) return undefined;
  const { source } = state;
  let command = nextCommand(source, slide.bodyRange.from, slide.bodyRange.to);
  while (command) {
    if (command.name === slide.transition) return command;
    command = nextCommand(source, command.to, slide.bodyRange.to);
  }
  return undefined;
}

export function setTransition(state: EditState, slide: Slide, transition: string | null): void {
  if (transition !== null && !(TRANSITIONS as readonly string[]).includes(transition)) {
    refuse(`The transitions are ${TRANSITIONS.join(', ')}.`);
  }
  slide = asFrame(state, slide);
  const { source } = state;
  const known = transitionRange(state, slide);
  if (known) {
    if (transition !== null) {
      state.apply([{ range: known, text: `\\${transition}` }]);
      return;
    }
    let { to } = known;
    for (const [open, close] of [
      ['<', '>'],
      ['[', ']'],
    ] as const) {
      if (source[to] === open) to = source.indexOf(close, to) + 1 || to;
    }
    state.apply([remove(source, { from: known.from, to })]);
    return;
  }
  if (transition === null) return;
  const line = `\n${bodyIndent(state, slide)}\\${transition}`;
  const next = source[slide.bodyRange.from] ?? '';
  // The body can start on the line of the frame, and its first letter would join the name of the command.
  state.apply([insertAt(slide.bodyRange.from, /[\n]/.test(next) ? line : `${line}\n`)]);
}

/** Replaces the notes of a slide with one, or removes them. The text is LaTeX. */
export function setNotes(state: EditState, slide: Slide, text: string | null): void {
  const { source } = state;
  const value = text === null ? '' : checked(text.trim());
  const [first, ...others] = slide.notes;
  if (value === '') {
    if (first) state.apply(slide.notes.map((note) => remove(source, note.range)));
    return;
  }
  if (first) {
    state.apply([
      { range: first.textRange, text: value },
      ...others.map((note) => remove(source, note.range)),
    ]);
    return;
  }
  if (isBare(slide)) {
    state.apply([insertAt(slide.range.to, `\n\\note{${value}}`)]);
    return;
  }
  const end = bodyEnd(state, slide);
  state.apply([
    insertAt(end, `\n${bodyIndent(state, slide)}\\note{${value}}${tail(state, slide, end)}`),
  ]);
}

/** The offset behind the last text in the body of a frame. */
export function bodyEnd(state: EditState, slide: Slide): number {
  const { source } = state;
  let at = slide.bodyRange.to;
  while (at > slide.bodyRange.from && /\s/.test(source[at - 1] ?? '')) at--;
  return at;
}

/** A line break when `\end{frame}` stands on the line of the last text. */
export function tail(state: EditState, slide: Slide, at: number): string {
  return state.source.slice(at, slide.bodyRange.to).includes('\n') ? '' : '\n';
}

/** Starts a section before a slide. */
export function addSection(state: EditState, slide: Slide, title: string): void {
  const value = checked(title.trim(), false);
  if (value === '') refuse('A section needs a title.');
  state.apply([between(state, slide.range.from, `\\section{${value}}`, 'before')]);
}

type Section = Deck['sections'][number];

/** Sections without a slide. Some themes make a page for each of them all the same. */
export function emptySections(source: string, deck: Deck): number[] {
  return deck.sections.flatMap((section, i) => {
    const next = deck.sections[i + 1];
    if ((next?.beforeSlide ?? deck.slides.length) > section.beforeSlide) return [];
    // A slide that is shown again, or slides of another file.
    let command = nextCommand(source, section.range.to, next?.range.from ?? source.length);
    while (command) {
      if (/^(againframe|input|include|subfile|import)$/.test(command.name)) return [];
      if (command.name === 'end') break;
      command = nextCommand(source, command.to, next?.range.from ?? source.length);
    }
    return [i];
  });
}

/** Changes the title of a section. A short title in brackets was for the old one and goes. */
export function renameSection(state: EditState, index: number, title: string): void {
  const value = checked(title.trim(), false);
  if (value === '') refuse('A section needs a title.');
  const { source } = state;
  const { range } = state.deck.sections[state.section(index)] as Section;
  let at = (/^\\section\*?\s*(?:<[^>]*>)?\s*/.exec(source.slice(range.from, range.to)) ?? [''])[0]
    .length;
  at += range.from;
  const short = argument(source, at, '[', range.to);
  const text = argument(source, short?.to ?? at, '{', range.to);
  if (!text) refuse('This section cannot be read. Change its source.');
  state.apply([
    ...(short ? [{ range: { from: short.from, to: short.to }, text: '' }] : []),
    { range: { from: text.from + 1, to: text.to - 1 }, text: value },
  ]);
}

/** Takes a section away. Its slides join the section before it. */
export function deleteSection(state: EditState, index: number): void {
  const { range } = state.deck.sections[state.section(index)] as Section;
  state.apply([remove(state.source, range)]);
}

/** Moves a section with its slides to another place among the sections, or only its start to before a slide. */
export function moveSection(
  state: EditState,
  index: number,
  where: { to?: number; before?: Slide },
): void {
  const { source, deck } = state;
  const { sections } = deck;
  const now = state.section(index);
  const { range } = sections[now] as Section;
  if (where.before) {
    if (where.to !== undefined) refuse('Give to or slide, not both.');
    const change = between(
      state,
      where.before.range.from,
      source.slice(range.from, range.to),
      'before',
    );
    const next = sections[now + 1];
    // It is there already.
    if (
      (sections[now] as Section).beforeSlide === where.before.index &&
      (next?.beforeSlide ?? Infinity) > where.before.index
    )
      return;
    state.apply([remove(source, range), change], [{ range, change, offset: change.lead }]);
    return;
  }
  const { to } = where;
  if (to === undefined) refuse('Say where the section goes: to, or slide.');
  if (!Number.isInteger(to) || to < 0 || to >= sections.length) {
    refuse(`This section can get a number from 0 to ${sections.length - 1}.`);
  }
  if (to === now) return;
  const [low, high] = [Math.min(now, to), Math.max(now, to)];
  const starts = sections.map((section) => aboveComments(source, section.range.from));
  const blocks = sections.slice(low, high + 1).map((section, i): TextRange => {
    const from = starts[low + i] as number;
    const next = starts[low + i + 1];
    const last = deck.slides.at(-1);
    let end =
      next ??
      Math.max(
        section.range.to,
        last && last.range.from > section.range.from ? whole(state, last).to : 0,
      );
    while (end > from && /\s/.test(source.charAt(end - 1))) end--;
    return { from, to: end };
  });
  if (blocks.some((block) => !startsLine(source, block.from))) {
    refuse('These sections are not on lines of their own. Change the source.');
  }
  const first = blocks[0] as TextRange;
  const last = blocks.at(-1) as TextRange;
  for (
    let c = nextCommand(source, first.from, last.to);
    c;
    c = nextCommand(source, c.to, last.to)
  ) {
    if (c.name === 'appendix' || c.name === 'part') {
      refuse(`\\${c.name} stands between these sections. Change the source.`);
    }
  }
  const order = blocks.map((_, i) => i);
  order.splice(to - low, 0, ...order.splice(now - low, 1));
  // The blocks change places, and what is between them stays.
  let text = '';
  const change: TextChange = { range: { from: first.from, to: last.to }, text };
  const moved = order.map((old, i): Moved => {
    const block = blocks[old] as TextRange;
    const offset = text.length;
    text += source.slice(block.from, block.to);
    const next = blocks[i + 1];
    if (next) text += source.slice((blocks[i] as TextRange).to, next.from);
    else if (inComment(source, block.to) && source[last.to] !== '\n') text += '\n';
    return { range: block, change, offset };
  });
  change.text = text;
  state.apply([change], moved);
}
