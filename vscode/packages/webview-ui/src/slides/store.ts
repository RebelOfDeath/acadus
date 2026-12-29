import {
  createClient,
  type MessageTransport,
  type ProtocolClient,
  type WithCommon,
} from '../protocol';
import { PageBitmaps } from './bitmaps';
import {
  type Box,
  type Deck,
  type MarkedSource,
  type Measurements,
  type MeasuredText,
  type MarkOptions,
  type Slide,
  type SlideEdit,
  SlideEditRefused,
  type SlideElement,
  type TextRange,
  findElement,
} from './engine';
import { draftPage } from './model/draft';
import { match } from './model/match';
import { type DeckPdf, openDeckPdf } from './pdf';
import type { OpenState, SlideEditorSettings, SlidesProtocol, ValueInfo } from './protocol';
import {
  type DeckText,
  pathOf,
  pathsInView,
  placePage,
  slideText,
  type SlideView,
  Views,
  type ViewsState,
} from './views';

export type Client = ProtocolClient<WithCommon<SlidesProtocol>>;

export interface Engine {
  parseDeck(source: string, options?: { preamble?: string }): Deck;
  markSource(
    source: string,
    deck: Deck,
    options?: MarkOptions & { preamble?: string },
  ): MarkedSource;
  parseMarks(marks: string, deck: Deck): Measurements;
}

export interface EditingText {
  /** Element id, `<slide>/title`, or `<slide>/subtitle`. */
  id: string;
  /** Item, paragraph or cell to start in, or the title of a block. */
  part?: string;
  /** Where the pointer was. */
  at?: { x: number; y: number };
}

export type Dialog =
  | { kind: 'layout' }
  | { kind: 'components' }
  /** `replace`: the picture or the icon whose place the icon takes. */
  | { kind: 'icons'; replace?: string }
  | { kind: 'formula'; id?: string; token?: { source: string; save: (source: string) => void } }
  | { kind: 'table' }
  | { kind: 'code'; id?: string }
  | { kind: 'latex'; source: string; save: (source: string) => void }
  | { kind: 'link'; url: string; save: (url: string) => void }
  | { kind: 'section'; title: string; save: (title: string) => void; remove?: () => void }
  | { kind: 'value'; choose: (id: string) => void }
  | { kind: 'export' }
  | { kind: 'present' }
  | { kind: 'templates' };

export interface StoreState {
  open: OpenState | undefined;
  text: DeckText | undefined;
  /** The slide on the canvas. */
  slide: number;
  /** The slides selected in the list. Has `slide`. */
  slides: readonly number[];
  /** From 1. */
  step: number;
  selection: readonly string[];
  settings: SlideEditorSettings;
  values: ReadonlyMap<string, ValueInfo>;
  views: ViewsState;
  message: string | undefined;
  messageRange: TextRange | undefined;
  editing: EditingText | undefined;
  dialog: Dialog | undefined;
}

/** What a change is planned on: the document as it is, and where the things that the person saw are in it. */
export interface PlanContext {
  text: DeckText;
  /** The id now of an element that had `id` when the change was asked for. Throws when it is gone. */
  id(id: string): string;
  slide(index: number): number;
}

export type Plan = (context: PlanContext) => SlideEdit | undefined;

export interface StoreOptions {
  engine: Engine;
  openPdf?: (pdfBase64: string) => Promise<DeckPdf>;
  staleTimeoutMs?: number;
  slideDelayMs?: number;
  deckDelayMs?: number;
}

/** Boxes and text styles of the slide on the canvas. */
export interface Scene {
  boxes: ReadonlyMap<string, Box>;
  texts: ReadonlyMap<string, readonly MeasuredText[]>;
  /** The page of TeX, or undefined when the slide is drawn roughly. */
  view: SlideView | undefined;
  /** The page shows the slide as it is written now. */
  current: boolean;
}

const MESSAGE_MS = 8000;
const LOST = 'What you edited is no longer in the document.';

export class Store {
  #state: StoreState = {
    open: undefined,
    text: undefined,
    slide: 0,
    slides: [0],
    step: 1,
    selection: [],
    settings: { snap: true, grid: false, notes: true },
    values: new Map(),
    views: { running: { slide: false, deck: false }, noTex: false, problems: [], log: '' },
    message: undefined,
    messageRange: undefined,
    editing: undefined,
    dialog: undefined,
  };
  readonly client: Client;
  readonly engine: Engine;
  readonly bitmaps = new PageBitmaps();
  readonly views: Views;
  readonly #listeners = new Set<() => void>();
  readonly #unsubscribe: (() => void)[] = [];
  readonly #staleTimeout: number;
  #queue: Promise<unknown> = Promise.resolve();
  #queued = 0;
  #versionWaiters: (() => void)[] = [];
  #messageTimer: ReturnType<typeof setTimeout> | undefined;
  #planned: { source: string; select: string[] } | undefined;
  #scene: { key: unknown[]; scene: Scene } | undefined;
  /** Set by whoever holds changes that are not written yet: a text field, moves by the keyboard, the source panel. */
  readonly pending = new Set<() => void>();

  constructor(transport: MessageTransport, options: StoreOptions) {
    // A long deck may take minutes to compile, and a file dialog may stay open for long.
    this.client = createClient<WithCommon<SlidesProtocol>>(transport, { timeoutMs: 900_000 });
    this.engine = options.engine;
    this.#staleTimeout = options.staleTimeoutMs ?? 5000;
    this.views = new Views({
      compile: (source, scope) => this.client.request('compile', { source, scope }),
      open: options.openPdf ?? openDeckPdf,
      engine: options.engine,
      bitmaps: this.bitmaps,
      changed: () => this.#viewsChanged(),
      ...(options.slideDelayMs === undefined ? {} : { slideDelayMs: options.slideDelayMs }),
      ...(options.deckDelayMs === undefined ? {} : { deckDelayMs: options.deckDelayMs }),
    });
    this.#unsubscribe.push(
      this.client.on('open', (open) => this.#onOpen(open)),
      this.client.on('document', (document) => this.#onDocument(document)),
      this.client.on('values', ({ values }) => {
        this.#set({ values: new Map(values.map((v) => [v.id, v])) });
        this.views.invalidate();
      }),
      this.client.on('filesChanged', () => this.views.invalidate()),
      this.client.on('settings', (settings) => this.#set({ settings })),
      this.client.on('showDialog', ({ dialog }) => this.setDialog({ kind: dialog })),
      this.client.on('sourceSelection', ({ range }) => this.#onSourceSelection(range)),
      this.client.on('toast', ({ message }) => this.notify(message)),
    );
  }

  start(): void {
    this.client.notify('ready' as never);
  }

  dispose(): void {
    for (const off of this.#unsubscribe) off();
    clearTimeout(this.#messageTimer);
    this.views.dispose();
    this.client.dispose();
  }

  get state(): StoreState {
    return this.#state;
  }

  get busy(): boolean {
    return this.#queued > 0;
  }

  get editable(): boolean {
    return this.#state.open?.editable ?? false;
  }

  get deck(): Deck | undefined {
    return this.#state.text?.deck;
  }

  get source(): string {
    return this.#state.text?.source ?? '';
  }

  /** The slide on the canvas. */
  get slide(): Slide | undefined {
    return this.deck?.slides[this.#state.slide];
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch: Partial<StoreState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of [...this.#listeners]) listener();
  }

  notify(message: string | undefined, range?: TextRange): void {
    clearTimeout(this.#messageTimer);
    if (message !== undefined)
      this.#messageTimer = setTimeout(
        () => this.#set({ message: undefined, messageRange: undefined }),
        MESSAGE_MS,
      );
    if (message !== this.#state.message || range) this.#set({ message, messageRange: range });
  }

  setSettings(patch: Partial<SlideEditorSettings>): void {
    const settings = { ...this.#state.settings, ...patch };
    this.#set({ settings });
    this.client.notify('setSettings', settings);
  }

  setDialog(dialog: Dialog | undefined): void {
    this.#set({ dialog });
  }

  /** Writes what is typed but not in the document yet. */
  flush(): void {
    for (const write of [...this.pending]) write();
  }

  // Selection.

  setSlide(index: number, slides?: readonly number[]): void {
    const { text } = this.#state;
    if (!text) return;
    const slide = Math.max(0, Math.min(text.deck.slides.length - 1, index));
    if (slide === this.#state.slide && !slides) return;
    const moved = slide !== this.#state.slide;
    if (moved) this.flush();
    this.#set({
      slide,
      slides: slides ?? [slide],
      ...(moved
        ? { selection: [], editing: undefined, step: text.deck.slides[slide]?.stepCount ?? 1 }
        : {}),
    });
    this.views.setCurrent(slide);
    if (moved) this.#reportSelection();
  }

  setStep(step: number): void {
    const last = this.slide?.stepCount ?? 1;
    const next = Math.max(1, Math.min(last, step));
    if (next !== this.#state.step) this.#set({ step: next });
  }

  select(ids: readonly string[], mode: 'replace' | 'toggle' = 'replace'): void {
    const current = this.#state.selection;
    const next =
      mode === 'replace'
        ? [...new Set(ids)]
        : [
            ...current.filter((id) => !ids.includes(id)),
            ...ids.filter((id) => !current.includes(id)),
          ];
    if (next.length === current.length && next.every((id, i) => id === current[i])) return;
    this.flush();
    this.#set({ selection: next });
    this.#reportSelection();
  }

  edit(editing: EditingText | undefined): void {
    if (editing && !this.editable) return;
    this.#set({ editing, ...(editing ? { selection: [editing.id] } : {}) });
  }

  element(id: string | undefined): SlideElement | undefined {
    return id === undefined || !this.deck ? undefined : findElement(this.deck, id);
  }

  get selected(): SlideElement[] {
    return this.#state.selection.flatMap((id) => this.element(id) ?? []);
  }

  #reportSelection(): void {
    const { slide, selection } = this.#state;
    const ranges = selection.flatMap((id) => {
      const range = this.rangeOf(id);
      return range ? [range] : [];
    });
    this.client.notify('selection', { slide, ranges });
  }

  rangeOf(id: string): TextRange | undefined {
    const path = pathOf(id);
    if (path === 'title') return this.slide?.title?.range;
    if (path === 'subtitle') return this.slide?.subtitle?.range;
    return this.element(id)?.range;
  }

  openSource(range?: TextRange): void {
    const at = range ?? this.rangeOf(this.#state.selection[0] ?? '') ?? this.slide?.range;
    if (at) this.client.notify('openSource', { range: at });
  }

  // The scene.

  /** Where everything on the canvas is, from the page of TeX or roughly from the source. */
  scene(): Scene {
    const { text, step, values } = this.#state;
    const slide = this.slide;
    const view = this.views.view(this.#state.slide);
    const key = [text, slide, step, view, values];
    if (this.#scene && key.every((part, i) => part === this.#scene!.key[i]))
      return this.#scene.scene;
    let scene: Scene;
    if (!text || !slide)
      scene = { boxes: new Map(), texts: new Map(), view: undefined, current: false };
    else {
      const placed = view ? placePage(view, step, slide, text.source) : undefined;
      const current = this.views.isCurrent(this.#state.slide);
      const boxes = new Map(placed?.boxes);
      const texts = new Map(placed?.texts);
      if (!current) {
        // What the page does not have yet, or has elsewhere, is where the source says.
        const draft = draftPage(slide, text.deck, text.source, values);
        const place = (elements: readonly SlideElement[]) => {
          for (const element of elements) {
            const known = boxes.get(element.id);
            const rough = draft.boxes.get(element.id);
            if (element.placement) {
              const { x, y, width } = element.placement;
              boxes.set(element.id, { x, y, width, height: known?.height ?? rough?.height ?? 1 });
            } else if (!known && !view && rough) boxes.set(element.id, rough);
            if (element.children) place(element.children);
          }
        };
        place(slide.elements);
        if (!view)
          for (const part of ['title', 'subtitle']) {
            const box = draft.boxes.get(`${slide.index}/${part}`);
            if (box) boxes.set(`${slide.index}/${part}`, box);
          }
      }
      scene = { boxes, texts, view, current };
    }
    this.#scene = { key, scene };
    return scene;
  }

  #viewsChanged(): void {
    this.#set({ views: this.views.state });
  }

  // Events of the host.

  #onOpen(open: OpenState): void {
    const deck = this.engine.parseDeck(open.source, { preamble: open.preamble });
    const text = this.#read(open.source, open.version, open.preamble, deck);
    const slide = Math.max(0, Math.min(deck.slides.length - 1, open.slide));
    this.#set({
      open,
      text,
      settings: open.settings,
      values: new Map(open.values.map((v) => [v.id, v])),
      slide,
      slides: [slide],
      step: deck.slides[slide]?.stepCount ?? 1,
      selection: [],
      editing: undefined,
      dialog: undefined,
    });
    this.views.setCurrent(slide);
    this.views.setText(text, 0);
  }

  #read(source: string, version: number, preamble: string, deck?: Deck): DeckText {
    const parsed = deck ?? this.engine.parseDeck(source, { preamble });
    return {
      source,
      version,
      deck: parsed,
      preamble: parsed.documentStart < 0 ? preamble : source.slice(0, parsed.documentStart),
    };
  }

  #onDocument(document: { source: string; version: number; preamble: string }): void {
    const { text, open } = this.#state;
    if (!text || !open || document.version < text.version) return;
    if (
      document.version === text.version &&
      document.source === text.source &&
      document.preamble === open.preamble
    )
      return;
    if (document.preamble !== open.preamble)
      this.#state = { ...this.#state, open: { ...open, preamble: document.preamble } };
    // Someone types in the source editor: wait for a pause, so that TeX does not run for every key.
    this.#show(this.#read(document.source, document.version, document.preamble), 600);
    for (const resolve of this.#versionWaiters.splice(0)) resolve();
  }

  #show(text: DeckText, delay: number): void {
    const before = this.#state.text;
    const map = before && follow(before, text);
    const count = text.deck.slides.length;
    const planned = this.#planned?.source === text.source ? this.#planned.select : undefined;
    this.#planned = planned ? undefined : this.#planned;
    let slide = map?.slide(this.#state.slide);
    if (planned?.[0]) slide = Number(planned[0].split('/')[0]);
    slide ??= Math.min(this.#state.slide, count - 1);
    slide = Math.max(0, Math.min(count - 1, slide));
    const stay = map?.slide(this.#state.slide) === slide;
    const slides = [
      ...new Set([slide, ...(stay ? this.#state.slides.flatMap((s) => map?.slide(s) ?? []) : [])]),
    ];
    const selection = (planned ?? this.#state.selection.flatMap((id) => map?.id(id) ?? [])).filter(
      (id) => this.#exists(text, id),
    );
    const before_ = before?.deck.slides[this.#state.slide]?.stepCount ?? 1;
    const steps = text.deck.slides[slide]?.stepCount ?? 1;
    // On the last step, stay there when a step is added.
    const step = !stay || this.#state.step >= before_ ? steps : Math.min(this.#state.step, steps);
    const { editing } = this.#state;
    const editingId = editing && (this.#exists(text, editing.id) ? map?.id(editing.id) : undefined);
    this.#set({
      text,
      slide,
      slides,
      selection,
      step,
      editing: editing && editingId ? { ...editing, id: editingId } : undefined,
    });
    this.views.setText(text, delay);
    this.views.setCurrent(slide);
    if (planned) this.#reportSelection();
  }

  #exists(text: DeckText, id: string): boolean {
    const path = pathOf(id);
    const slide = text.deck.slides[Number(id.split('/')[0])];
    if (path === 'title' || path === 'subtitle') return !!slide?.[path];
    return !!findElement(text.deck, id);
  }

  #onSourceSelection(range: TextRange): void {
    const { deck } = this;
    if (!deck || this.#state.editing) return;
    const slide = deck.slides.find((s) => s.range.from <= range.from && range.to <= s.range.to);
    if (!slide) return;
    const hit = smallestAt(slide.elements, range);
    if (slide.index !== this.#state.slide) {
      this.setSlide(slide.index);
    }
    const next = hit ? [hit.id] : [];
    if (next.join() !== this.#state.selection.join()) this.#set({ selection: next });
  }

  // Changes.

  undo(): void {
    this.flush();
    void this.#enqueue(async () => this.client.notify('undo'));
  }

  redo(): void {
    this.flush();
    void this.#enqueue(async () => this.client.notify('redo'));
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    this.#queued++;
    const next = this.#queue.then(task, task);
    this.#queue = next.catch(() => undefined).finally(() => this.#queued--);
    return next;
  }

  /** Runs `task` when all changes so far are in the document. */
  settled<T>(task: () => Promise<T>): Promise<T> {
    return this.#enqueue(task);
  }

  /**
   * Makes one change of the document: one request to the host, one undo step. `plan` runs on the current document, and
   * again when that turns out to be newer than the page knew. `seen` is the text the person saw, when that is older.
   */
  transact(label: string, plan: Plan, seen = this.#state.text): Promise<boolean> {
    return this.#enqueue(async () => {
      if (!this.editable || !seen) {
        this.notify('This document cannot be edited.');
        return false;
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        const text = this.#state.text!;
        let edit: SlideEdit | undefined;
        try {
          edit = plan(contextFor(seen, text));
        } catch (error) {
          if (!(error instanceof SlideEditRefused)) throw error;
          this.notify(error.message);
          return false;
        }
        if (!edit || edit.changes.length === 0 || edit.source === text.source) {
          if (edit?.select) this.select(edit.select);
          return true;
        }
        this.#planned = edit.select ? { source: edit.source, select: edit.select } : undefined;
        let answer;
        try {
          answer = await this.client.request('applyChanges', {
            baseVersion: text.version,
            changes: edit.changes.map(({ range, text: value }) => ({ range, text: value })),
            label,
          });
        } catch (error) {
          this.notify(error instanceof Error ? error.message : String(error));
          return false;
        }
        if (answer.ok) {
          if (this.#state.text!.version < answer.version)
            this.#show(
              this.#read(edit.source, answer.version, this.#state.open?.preamble ?? ''),
              120,
            );
          return true;
        }
        this.#planned = undefined;
        if (!answer.stale) {
          this.notify(answer.reason);
          return false;
        }
        await this.#newerThan(text.version);
      }
      this.notify('The document kept changing, so the edit was not made.');
      return false;
    });
  }

  #newerThan(version: number): Promise<void> {
    if (this.#state.text!.version > version) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.#staleTimeout);
      this.#versionWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

export function parentOf(deck: Deck | undefined, id: string): SlideElement | undefined {
  const walk = (
    elements: readonly SlideElement[],
    parent: SlideElement | undefined,
  ): SlideElement | undefined | null => {
    for (const element of elements) {
      if (element.id === id) return parent ?? null;
      const inside = element.children && walk(element.children, element);
      if (inside !== undefined) return inside;
    }
    return undefined;
  };
  const slide = deck?.slides[Number(id.split('/')[0])];
  return (slide && walk(slide.elements, undefined)) ?? undefined;
}

function smallestAt(elements: readonly SlideElement[], range: TextRange): SlideElement | undefined {
  const hit = elements.find((e) => e.range.from <= range.from && range.to <= e.range.to);
  if (!hit) return undefined;
  // The canvas selects columns by what is in them, and blocks as a whole.
  if ((hit.kind === 'columns' || hit.kind === 'column') && hit.children)
    return smallestAt(hit.children, range) ?? hit;
  return hit;
}

interface Follow {
  slide(index: number): number | undefined;
  id(id: string): string | undefined;
}

/** Where the slides and elements of one text are in a later one. */
export function follow(before: DeckText, after: DeckText): Follow {
  if (before === after || before.source === after.source)
    return { slide: (index) => index, id: (id) => id };
  const from = match(
    before.deck.slides.map((slide) => slideText(before, slide)),
    after.deck.slides.map((slide) => slideText(after, slide)),
  );
  const slide = (index: number) => {
    const at = from.indexOf(index);
    return at < 0 ? undefined : at;
  };
  return {
    slide,
    id(id) {
      const old = Number(id.split('/')[0]);
      const now = slide(old);
      if (now === undefined) return undefined;
      const path = pathOf(id);
      if (path === 'title' || path === 'subtitle') return `${now}/${path}`;
      const was = before.deck.slides[old]!;
      const paths = pathsInView(
        { elements: was.elements, source: before.source, text: slideText(before, was) },
        after.deck.slides[now]!,
        after.source,
      );
      for (const [path_, before_] of paths) if (before_ === path) return `${now}/${path_}`;
      return undefined;
    },
  };
}

function contextFor(seen: DeckText, text: DeckText): PlanContext {
  const map = follow(seen, text);
  const need = <T>(value: T | undefined): T => {
    if (value === undefined) throw new SlideEditRefused(LOST);
    return value;
  };
  return { text, id: (id) => need(map.id(id)), slide: (index) => need(map.slide(index)) };
}
