import {
  type Box,
  type Deck,
  type MarkedSource,
  type MarkOptions,
  type Measurements,
  type MeasuredPage,
  type MeasuredText,
  type Slide,
  type SlideElement,
} from './engine';
import type { PageBitmaps } from './bitmaps';
import { match } from './model/match';
import type { DeckPdf } from './pdf';
import type { CompileProblem, CompileResult } from './protocol';

/** Compiled slides: when to run TeX, and which page belongs to which slide of the document as it is now. */

export interface DeckText {
  source: string;
  deck: Deck;
  /** What TeX reads before `\begin{document}`, also when another file has it. */
  preamble: string;
  version: number;
}

/** The last good pages of one slide. */
export interface SlideView {
  pdf: DeckPdf;
  /** One per step, with element ids as they were when TeX ran. */
  pages: MeasuredPage[];
  /** Index of the slide in the deck that was compiled. */
  slide: number;
  text: string;
  preamble: string;
  version: number;
  elements: readonly SlideElement[];
  source: string;
  /** What TeX had to say about this slide although it made it. */
  problems: CompileProblem[];
  /** What TeX said, when it made these pages in spite of an error. */
  failed?: { log: string } | undefined;
  /** Colors that only TeX knows. */
  colors: Readonly<Record<string, string>>;
  /** From a compile of all slides, so its page numbers and outline are right. */
  whole: boolean;
}

export interface ViewsEngine {
  markSource(
    source: string,
    deck: Deck,
    options?: MarkOptions & { preamble?: string },
  ): MarkedSource;
  parseMarks(marks: string, deck: Deck): Measurements;
}

export interface ViewsState {
  /** Which compiles are running. */
  running: { slide: boolean; deck: boolean };
  noTex: boolean;
  /** Why the current slide or the deck has no new page. */
  problems: CompileProblem[];
  log: string;
}

export interface ViewsOptions {
  compile(source: MarkedSource, scope: 'slide' | 'deck'): Promise<CompileResult>;
  open(pdfBase64: string): Promise<DeckPdf>;
  engine: ViewsEngine;
  bitmaps: Pick<PageBitmaps, 'forget'>;
  changed(): void;
  slideDelayMs?: number;
  deckDelayMs?: number;
}

/** Views kept beside those on screen. Each may hold on to the PDF of a whole deck. */
const RECENT = 8;
const MAX_DECK_DELAY = 12_000;

export const slideText = (text: Pick<DeckText, 'source'>, slide: Slide): string =>
  text.source.slice(slide.range.from, slide.range.to);

/** `1.0` of `3/1.0`. */
export const pathOf = (id: string): string => id.slice(id.indexOf('/') + 1);

const isIn = (source: string, slide: Slide, line: number): boolean => {
  const at = (offset: number) => source.slice(0, offset).split('\n').length;
  return line >= at(slide.range.from) && line <= at(slide.range.to);
};

export class Views {
  state: ViewsState = {
    running: { slide: false, deck: false },
    noTex: false,
    problems: [],
    log: '',
  };
  #text: DeckText | undefined;
  #views: (SlideView | undefined)[] = [];
  #current = 0;
  /** Views by the text they were made from, so that undo shows its page at once. */
  readonly #recent = new Map<string, SlideView>();
  readonly #pdfs = new Set<DeckPdf>();
  #slideTimer: ReturnType<typeof setTimeout> | undefined;
  #deckTimer: ReturnType<typeof setTimeout> | undefined;
  #slideRun = 0;
  #deckRun = 0;
  #deckDone: { source: string; preamble: string } | undefined;
  #slideFailed:
    { text: string; preamble: string; problems: CompileProblem[]; log: string } | undefined;
  /** Why the last compile of all slides made none. */
  #deckFailed: { problems: CompileProblem[]; log: string } | undefined;
  #deckMs = 0;
  #disposed = false;

  constructor(private readonly options: ViewsOptions) {}

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#slideTimer);
    clearTimeout(this.#deckTimer);
    for (const pdf of this.#pdfs) pdf.destroy();
  }

  /** Whether a compile runs or is about to. */
  get busy(): boolean {
    return (
      this.state.running.slide ||
      this.state.running.deck ||
      this.#slideTimer !== undefined ||
      this.#deckTimer !== undefined
    );
  }

  view(index: number): SlideView | undefined {
    return this.#views[index];
  }

  /** Whether the page of a slide shows the slide as it is written now. */
  isCurrent(index: number): boolean {
    const view = this.#views[index];
    const slide = this.#text?.deck.slides[index];
    return !!view && !!slide && this.#matches(view, slide);
  }

  #matches(view: SlideView, slide: Slide): boolean {
    const text = this.#text!;
    return view.preamble === text.preamble && view.text === slideText(text, slide);
  }

  setText(text: DeckText, delay = this.options.slideDelayMs ?? 250): void {
    const before = this.#text;
    this.#text = text;
    if (before) {
      const old = before.deck.slides.map((slide) => slideText(before, slide));
      const now = text.deck.slides.map((slide) => slideText(text, slide));
      const from = match(old, now);
      this.#views = from.map((index) => (index === undefined ? undefined : this.#views[index]));
    } else this.#views = text.deck.slides.map(() => undefined);
    this.#reuse();
    this.#judgeAndTell();
    this.#schedule(delay);
  }

  setCurrent(index: number): void {
    if (index === this.#current) return;
    this.#current = index;
    this.#judgeAndTell();
    if (this.#text && !this.isCurrent(index)) this.#scheduleSlide(0);
  }

  /** An image or a style changed on disk, or TeX was installed: nothing compiled so far counts. */
  invalidate(): void {
    this.#recent.clear();
    this.#views = this.#views.map((view) => (view ? { ...view, text: '\0' } : undefined));
    this.#deckDone = undefined;
    this.#slideFailed = undefined;
    this.state = { ...this.state, noTex: false };
    this.#schedule(0);
  }

  /** For when no compile follows that would tell. */
  #judgeAndTell(): void {
    const before = this.state;
    this.#judge();
    const { problems, log } = this.state;
    if (problems !== before.problems || log !== before.log) this.options.changed();
  }

  /** What is wrong with the slide on screen. */
  #judge(): void {
    const slide = this.#text?.deck.slides[this.#current];
    const view = this.#views[this.#current];
    let problems: CompileProblem[] = [];
    let log = '';
    if (slide && this.isCurrent(this.#current)) {
      ({ problems } = view!);
      log = view!.failed?.log ?? '';
      // An error outside the slides, such as one in the preamble, concerns all of them.
      if (problems.length === 0 && this.#deckFailed) {
        const { deck, source } = this.#text!;
        problems = this.#deckFailed.problems.filter(
          ({ line }) => line === undefined || !deck.slides.some((s) => isIn(source, s, line)),
        );
        if (problems.length > 0) ({ log } = this.#deckFailed);
      }
    } else if (
      slide &&
      this.#slideFailed?.text === slideText(this.#text!, slide) &&
      this.#slideFailed.preamble === this.#text!.preamble
    )
      ({ problems, log } = this.#slideFailed);
    else if (this.#deckFailed && !this.state.running.slide) ({ problems, log } = this.#deckFailed);
    else if (this.state.running.slide || this.#slideTimer !== undefined) return;
    this.state = { ...this.state, problems, log };
  }

  #reuse(): void {
    this.#text!.deck.slides.forEach((slide, i) => {
      const view = this.#views[i];
      if (view && this.#matches(view, slide)) return;
      const known = this.#recent.get(this.#key(slide));
      if (known) this.#views[i] = known;
    });
  }

  #key = (slide: Slide): string => `${this.#text!.preamble}\0${slideText(this.#text!, slide)}`;

  #schedule(delay: number): void {
    if (this.state.noTex) return;
    this.#scheduleSlide(delay);
    this.#scheduleDeck();
  }

  #scheduleSlide(delay: number): void {
    clearTimeout(this.#slideTimer);
    if (this.state.noTex) return;
    this.#slideTimer = setTimeout(() => {
      this.#slideTimer = undefined;
      void this.#compileSlide();
    }, delay);
  }

  #scheduleDeck(): void {
    clearTimeout(this.#deckTimer);
    const text = this.#text;
    if (
      !text ||
      this.state.noTex ||
      text.deck.slides.length === 0 ||
      (this.#deckDone?.source === text.source && this.#deckDone.preamble === text.preamble)
    ) {
      this.#deckTimer = undefined;
      return;
    }
    // A long deck is compiled when the person pauses for longer.
    const base = this.options.deckDelayMs ?? 1500;
    const delay = this.#deckDone ? Math.min(MAX_DECK_DELAY, Math.max(base, this.#deckMs)) : 0;
    this.#deckTimer = setTimeout(() => this.#deckWhenFree(), delay);
  }

  /** The slide on screen comes first. */
  #deckWhenFree(): void {
    if (this.#slideTimer !== undefined || this.state.running.slide) {
      this.#deckTimer = setTimeout(() => this.#deckWhenFree(), 150);
      return;
    }
    this.#deckTimer = undefined;
    void this.#compileDeck();
  }

  #set(patch: Partial<ViewsState>): void {
    this.state = { ...this.state, ...patch };
    this.options.changed();
  }

  async #compileSlide(): Promise<void> {
    const text = this.#text;
    const index = this.#current;
    const slide = text?.deck.slides[index];
    if (!text || !slide || this.isCurrent(index)) {
      return;
    }
    const failed = this.#slideFailed;
    if (failed?.text === slideText(text, slide) && failed.preamble === text.preamble) return;
    const run = ++this.#slideRun;
    this.#set({ running: { ...this.state.running, slide: true } });
    const result = await this.#ask(text, 'slide', index);
    if (this.#disposed) return;
    const latest = run === this.#slideRun;
    if (latest) this.state = { ...this.state, running: { ...this.state.running, slide: false } };
    if (result.ok) await this.#accept(result, text, false);
    else if (latest) await this.#fail(result, text, slide);
    this.#judge();
    if (!this.#disposed) this.options.changed();
  }

  async #compileDeck(): Promise<void> {
    const text = this.#text;
    if (!text) return;
    const run = ++this.#deckRun;
    this.#set({ running: { ...this.state.running, deck: true } });
    const started = performance.now();
    const result = await this.#ask(text, 'deck');
    if (this.#disposed) return;
    if (run === this.#deckRun) {
      this.#deckMs = performance.now() - started;
      this.state = { ...this.state, running: { ...this.state.running, deck: false } };
      if ((result.ok || result.kind === 'failed') && this.#isNow(text))
        this.#deckDone = { source: text.source, preamble: text.preamble };
    }
    if (result.ok) await this.#accept(result, text, true);
    else if (run === this.#deckRun) await this.#fail(result, text);
    this.#judge();
    if (!this.#disposed) this.options.changed();
  }

  #isNow(text: DeckText): boolean {
    const now = this.#text;
    return now?.source === text.source && now.preamble === text.preamble;
  }

  async #ask(text: DeckText, scope: 'slide' | 'deck', slide?: number): Promise<CompileResult> {
    try {
      const marked = this.options.engine.markSource(text.source, text.deck, {
        ...(slide === undefined ? {} : { slide }),
        ...(text.deck.documentStart < 0 ? { preamble: text.preamble } : {}),
      });
      return await this.options.compile(marked, scope);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, kind: 'failed', problems: [{ message }] };
    }
  }

  async #accept(
    result: { pdfBase64: string; marks: string; overfull?: { line: number; cm: number }[] },
    text: DeckText,
    whole: boolean,
    failed?: { problems: CompileProblem[]; log: string },
  ): Promise<void> {
    const partial = failed !== undefined;
    let pdf: DeckPdf;
    let measured: Measurements;
    try {
      measured = this.options.engine.parseMarks(result.marks, text.deck);
      pdf = await this.options.open(result.pdfBase64);
    } catch (error) {
      if (partial) return;
      const message = error instanceof Error ? error.message : String(error);
      this.#deckFailed = {
        problems: [{ message: `The pages cannot be read. ${message}` }],
        log: '',
      };
      return;
    }
    if (this.#disposed) {
      pdf.destroy();
      return;
    }
    this.#pdfs.add(pdf);
    const bySlide = new Map<number, MeasuredPage[]>();
    for (const page of measured.pages) {
      if (page.page >= pdf.pageCount) continue;
      const list = bySlide.get(page.slide);
      if (list) list.push(page);
      else bySlide.set(page.slide, [page]);
    }
    const now = this.#text!;
    // The document may have moved on. Each page goes to the slide it was, wherever that is now.
    const to =
      now === text
        ? undefined
        : match(
            text.deck.slides.map((slide) => slideText(text, slide)),
            now.deck.slides.map((slide) => slideText(now, slide)),
          );
    for (const [index, pages] of bySlide) {
      const slide = text.deck.slides[index];
      if (!slide) continue;
      const own = failed?.problems.filter(
        ({ line }) => !whole || (line !== undefined && isIn(text.source, slide, line)),
      );
      const view: SlideView = {
        pdf,
        pages: pages.sort((a, b) => a.step - b.step),
        slide: index,
        text: slideText(text, slide),
        preamble: text.preamble,
        version: text.version,
        elements: slide.elements,
        source: text.source,
        problems: [...(own ?? []), ...tooTall(result.overfull ?? [], text, slide)],
        failed: failed && own && own.length > 0 ? { log: failed.log } : undefined,
        colors: measured.colors ?? {},
        whole,
      };
      const target = to ? to.indexOf(index) : index;
      if (target < 0) continue;
      const shown = this.#views[target];
      const better =
        !shown ||
        !this.#matches(shown, now.deck.slides[target]!) ||
        (this.#matches(view, now.deck.slides[target]!) && view.version >= shown.version);
      // Pages made in spite of an error never replace good ones of the same text.
      if (better && !(partial && shown && shown.version > view.version)) this.#views[target] = view;
      if (!partial) this.#remember(view);
    }
    if (!partial) {
      this.state = { ...this.state, noTex: false };
      this.#deckFailed = undefined;
      if (!whole) this.#slideFailed = undefined;
    }
    this.#release();
  }

  async #fail(
    result: Exclude<CompileResult, { ok: true }>,
    text: DeckText,
    slide?: Slide,
  ): Promise<void> {
    if (result.kind === 'cancelled') return;
    if (result.kind === 'no-tex') {
      clearTimeout(this.#deckTimer);
      this.#deckTimer = undefined;
      this.state = { ...this.state, noTex: true, problems: [], log: '' };
      return;
    }
    const failed = { problems: result.problems, log: result.log ?? '' };
    if (slide)
      this.#slideFailed = { text: slideText(text, slide), preamble: text.preamble, ...failed };
    // The document may have been repaired while this ran.
    else if (this.#isNow(text)) this.#deckFailed = failed;
    if (result.partial) await this.#accept(result.partial, text, !slide, failed);
  }

  #remember(view: SlideView): void {
    const key = `${view.preamble}\0${view.text}`;
    this.#recent.delete(key);
    this.#recent.set(key, view);
    for (const old of this.#recent.keys()) {
      if (this.#recent.size <= this.#views.length + RECENT) break;
      this.#recent.delete(old);
    }
  }

  /** Closes the documents no slide shows any more. */
  #release(): void {
    const used = new Set<DeckPdf>();
    for (const view of this.#views) if (view) used.add(view.pdf);
    for (const view of this.#recent.values()) used.add(view.pdf);
    for (const pdf of [...this.#pdfs]) {
      if (used.has(pdf)) continue;
      this.#pdfs.delete(pdf);
      this.options.bitmaps.forget(pdf);
      pdf.destroy();
    }
  }
}

function tooTall(
  overfull: readonly { line: number; cm: number }[],
  { source }: DeckText,
  slide: Slide,
): CompileProblem[] {
  // Themes stretch the title page beyond the page and it still looks right.
  if (slide.elements.some((element) => element.kind === 'titlepage')) return [];
  const line = (at: number) => source.slice(0, at).split('\n').length;
  const first = line(slide.range.from);
  const last = line(slide.range.to);
  return overfull
    .filter((box) => box.line >= first && box.line <= last)
    .map((box) => ({
      message: `This slide is ${box.cm.toFixed(1)} cm too tall for the page.`,
      line: box.line,
    }));
}

/** For each element of `now`, the path it had in `view`. */
export function pathsInView(
  view: Pick<SlideView, 'elements' | 'source' | 'text'>,
  slide: Slide,
  source: string,
): Map<string, string> {
  const result = new Map<string, string>();
  const same = source.slice(slide.range.from, slide.range.to) === view.text;
  const walk = (before: readonly SlideElement[], after: readonly SlideElement[]) => {
    const from = same
      ? after.map((_, i) => i)
      : match(
          before.map((e) => view.source.slice(e.range.from, e.range.to)),
          after.map((e) => source.slice(e.range.from, e.range.to)),
        );
    after.forEach((element, i) => {
      const old = from[i] === undefined ? undefined : before[from[i]];
      if (!old) return;
      result.set(pathOf(element.id), pathOf(old.id));
      if (element.children && old.children) walk(old.children, element.children);
    });
  };
  walk(view.elements, slide.elements);
  return result;
}

export function pageOf(view: SlideView, step: number): MeasuredPage | undefined {
  return view.pages[Math.max(0, Math.min(view.pages.length - 1, step - 1))];
}

/** Boxes and texts of a page under the ids that the slide has now. */
export interface PlacedPage {
  boxes: Map<string, Box>;
  texts: Map<string, MeasuredText[]>;
  /** Where a block has to start to show an element where it is. */
  tops: Map<string, number>;
}

export function placePage(view: SlideView, step: number, slide: Slide, source: string): PlacedPage {
  const boxes = new Map<string, Box>();
  const texts = new Map<string, MeasuredText[]>();
  const tops = new Map<string, number>();
  const page = pageOf(view, step);
  if (!page) return { boxes, texts, tops };
  const paths = pathsInView(view, slide, source);
  const old = new Map<string, string[]>();
  for (const [now, before] of [...paths, ['title', 'title'], ['subtitle', 'subtitle']] as [
    string,
    string,
  ][])
    old.set(before, [...(old.get(before) ?? []), `${slide.index}/${now}`]);
  for (const [id, box] of Object.entries(page.boxes))
    for (const now of old.get(pathOf(id)) ?? []) boxes.set(now, box);
  for (const [id, top] of Object.entries(page.tops ?? {}))
    for (const now of old.get(pathOf(id)) ?? []) tops.set(now, top);
  for (const text of page.texts)
    for (const now of old.get(pathOf(text.id)) ?? []) {
      const list = texts.get(now);
      if (list) list.push(text);
      else texts.set(now, [text]);
    }
  return { boxes, texts, tops };
}
