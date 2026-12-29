/** The way from a command of the page to one change of the document. */
import {
  applyOperations,
  type EditContext,
  type MeasuredPage,
  type Measurements,
  type SlideEdit,
  type SlideOperation,
  type TextChange,
} from '../engine';
import type { PlanContext, Store } from '../store';
import { smallest } from '../text/write';
import { type DeckText, placePage } from '../views';

/** Changes as one edit. They are those of `text` and do not overlap. */
export function editOf(text: DeckText, changes: TextChange[], select?: string[]): SlideEdit {
  let source = text.source;
  for (const { range, text: value } of [...changes].sort((a, b) => b.range.from - a.range.from))
    source = source.slice(0, range.from) + value + source.slice(range.to);
  return { source, changes, ...(select ? { select } : {}) };
}

/** The edit that makes `source` of a text, as one small change in the preamble and one in the body. */
export function editTo(text: DeckText, source: string, select?: string[]): SlideEdit {
  const marker = '\\begin{document}';
  const before = Math.max(0, text.deck.documentStart);
  const after = before === 0 ? 0 : source.indexOf(marker);
  const changes =
    before > 0 && after > 0
      ? [
          ...smallest(text.source, { from: 0, to: before }, source.slice(0, after)),
          ...smallest(text.source, { from: before, to: text.source.length }, source.slice(after)),
        ]
      : smallest(text.source, { from: 0, to: text.source.length }, source);
  return { source, changes, ...(select ? { select } : {}) };
}

/** What TeX measured on a slide, under the ids that its elements have now. */
export function measuredSlide(store: Store, text: DeckText, index: number): Measurements {
  const { widthCm, heightCm, slides } = text.deck;
  const slide = slides[index];
  const view = store.views.view(index);
  if (!slide || !view) return { widthCm, heightCm, pages: [] };
  const pages = view.pages.map((page, i): MeasuredPage => {
    const placed = placePage(view, i + 1, slide, text.source);
    return {
      page: page.page,
      slide: index,
      step: i + 1,
      boxes: Object.fromEntries(placed.boxes),
      tops: Object.fromEntries(placed.tops),
      texts: [...placed.texts].flatMap(([id, texts]) => texts.map((t) => ({ ...t, id }))),
    };
  });
  return { widthCm, heightCm, pages, colors: view.colors };
}

export function contextOf(store: Store, text: DeckText, index: number): EditContext {
  return {
    measurements: measuredSlide(store, text, index),
    step: store.state.step,
    ...(text.deck.documentStart < 0 ? { preamble: text.preamble } : {}),
  };
}

/** Runs operations of the engine as one undo step. `make` gets the document as it is when they run. */
export function perform(
  store: Store,
  label: string,
  make: (context: PlanContext) => SlideOperation[],
): Promise<boolean> {
  store.flush();
  const index = store.state.slide;
  return store.transact(label, (context) => {
    const operations = make(context);
    if (operations.length === 0) return undefined;
    const { text } = context;
    const slide = text.deck.slides.length === 0 ? 0 : context.slide(index);
    return applyOperations(text.source, operations, contextOf(store, text, slide));
  });
}

/**
 * Text of a plain field as LaTeX. Characters that LaTeX would take for something else are escaped, and what is already
 * LaTeX, such as a formula or a command, stays.
 */
export function typed(value: string): string {
  let out = '';
  let math = false;
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i]!;
    if (char === '\\') {
      out += char + (value[++i] ?? '\\');
      continue;
    }
    if (char === '$') math = !math;
    if (char === '{') depth++;
    if (char === '}') depth--;
    if (/[%#&]/.test(char)) out += `\\${char}`;
    else if (char === '_' && !math && depth === 0) out += '\\_';
    else out += char;
  }
  // One dollar sign alone is money.
  return math ? out.replace(/(^|[^\\])\$/, '$1\\$') : out;
}
