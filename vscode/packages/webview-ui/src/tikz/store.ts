import type {
  EditAction,
  EditOutcome,
  GraphicAsset,
  SessionSnapshot,
  TikzSession,
  WorldPoint,
} from '@acadus/tikz-engine';
import { createClient, type ProtocolClient, type WithCommon } from '../protocol';
import type { MessageTransport } from '../protocol';
import type { Editor, EditorState, Tool, IconSource } from './editor';
import type { EngineModule } from './engine';
import { imageType, rasterizeSvg, toBase64 } from './images';
import { PT_PER_CM, type Point } from './model/geometry';
import { remapId, remapIds, samePicture } from './model/remap';
import { SceneIndex } from './model/scene';
import { addNodeName, addPictureStyles, freeName } from './model/source';
import type {
  EditorSettings,
  ExportFormat,
  ImportResult,
  OpenState,
  TikzProtocol,
} from './protocol';

export type Client = ProtocolClient<WithCommon<TikzProtocol>>;

/** What one step of a change produces, or why it cannot be done. */
export type Change =
  | { ok: true; source: string; selectIds?: string[] | undefined; note?: string | undefined }
  | { ok: false; reason: string; range?: { from: number; to: number } | undefined };

/** Maps an id of the picture a change was planned on to the picture it is made on. */
export type IdMap = (id: string) => string | undefined;

/** A drag in progress. Nothing reaches the host until `commit`. */
export interface Gesture {
  /** The picture the drag started on, or a later one when the source changed somewhere else meanwhile. */
  readonly index: SceneIndex;
  readonly cancelled: boolean;
  map: IdMap;
  apply(action: EditAction, pointerTolerancePt?: number): EditOutcome;
  /** Draw the result of an outcome. The newest wins. `done` runs when this source is on screen. */
  show(source: string, done?: (ms: number) => void): void;
  commit(label: string, change: (map: IdMap) => Change | Promise<Change>): Promise<boolean>;
  cancel(): void;
}

export interface StoreOptions {
  previewDelayMs?: number;
  staleTimeoutMs?: number;
}

const MESSAGE_MS = 8000;
const NOT_DRAWN = 'The source cannot be drawn right now, so the picture cannot be edited.';
const LOST_PICTURE =
  'The source changed, and the editor cannot tell which picture this edit was for, so it was not made.';
const DRAG_LOST = 'The source changed under the drag, so the drag was cancelled.';

export function smallestChange(before: string, after: string) {
  const max = Math.min(before.length, after.length);
  let start = 0;
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  if (start > 0 && isSurrogate(before.charCodeAt(start - 1), 0xd800)) start--;
  let end = 0;
  while (end < max - start && before[before.length - 1 - end] === after[after.length - 1 - end])
    end++;
  if (end > 0 && isSurrogate(before.charCodeAt(before.length - end), 0xdc00)) end--;
  return {
    range: { from: start, to: before.length - end },
    text: after.slice(start, after.length - end),
  };
}
const isSurrogate = (unit: number, first: number) => unit >= first && unit < first + 0x400;

const HANDLE = /^handle:(.*):(node-position|path-point|path-control|path-bend):(\d+)$/;

/** The same action with every id mapped, or undefined when one of them is gone. */
export function mapAction(action: EditAction, map: IdMap): EditAction | undefined {
  let lost = false;
  const id = (value: string): string => {
    const handle = HANDLE.exec(value);
    const mapped = handle ? map(handle[1]!) : map(value);
    if (mapped === undefined) {
      lost = true;
      return value;
    }
    return handle ? `handle:${mapped}:${handle[2]}:${handle[3]}` : mapped;
  };
  const walk = (value: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...value };
    for (const [key, v] of Object.entries(out)) {
      if (
        /^(elementId|handleId|nodeSourceId|nodeId|hostPathSourceId|anchorElementId|targetId|matrixSourceId|parentSourceId|childSourceId|siblingSourceId|axisId|plotId)$/.test(
          key,
        )
      ) {
        if (typeof v === 'string') out[key] = id(v);
      } else if (key === 'elementIds' && Array.isArray(v)) out[key] = v.map((x: string) => id(x));
      else if (key === 'actions' && Array.isArray(v))
        out[key] = v.map((x) => walk(x as Record<string, unknown>));
    }
    return out;
  };
  const mapped = walk(action) as unknown as EditAction;
  return lost ? undefined : mapped;
}

export class Store implements Editor {
  #state: EditorState = {
    open: undefined,
    snapshot: undefined,
    selection: [],
    tool: 'select',
    settings: { snap: true, grid: true, autoPreview: false },
    preview: undefined,
    previewRunning: false,
    message: undefined,
  };
  readonly #listeners = new Set<() => void>();
  readonly client: Client;
  readonly engine: EngineModule;
  readonly #session: TikzSession;
  readonly #temp: TikzSession;
  readonly #scratch: TikzSession;
  readonly #graphics = new Map<string, GraphicAsset>();
  readonly #requestedGraphics = new Set<string>();
  readonly #unsubscribe: (() => void)[] = [];
  #doc = { source: '', version: -1 };
  #context = '';
  #figureIndex = 0;
  #index: SceneIndex | undefined;
  #shown: SceneIndex | undefined;
  #stale = false;
  #syncing: Promise<void> | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #queued = 0;
  #versionWaiters: (() => void)[] = [];
  #gesture: ActiveGesture | undefined;
  #nextSelection: { source: string; ids: string[] } | undefined;
  /** The wanted temporary source: undefined shows the document. */
  #wanted: { source: string; done?: (ms: number) => void } | undefined;
  #tempRunning = false;
  #previewSequence = 0;
  #previewTimer: ReturnType<typeof setTimeout> | undefined;
  #messageTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #previewDelay: number;
  readonly #staleTimeout: number;
  /** Set by the canvas: where new things go when no place is given. */
  viewCenter: (() => Point) | undefined;
  /** How long the last full render took. */
  renderMs = 0;
  /** Whether the TeX preview is on screen: automatic compiles only run then. */
  #previewVisible = false;
  /** Called before anything else changes the document, so that pending keyboard moves are written first. */
  flushPending: (() => void) | undefined;

  constructor(transport: MessageTransport, engine: EngineModule, options: StoreOptions = {}) {
    this.client = createClient<WithCommon<TikzProtocol>>(transport, { timeoutMs: 600_000 });
    this.engine = engine;
    this.#session = new engine.TikzSession();
    this.#temp = new engine.TikzSession();
    this.#scratch = new engine.TikzSession();
    this.#previewDelay = options.previewDelayMs ?? 900;
    this.#staleTimeout = options.staleTimeoutMs ?? 5000;
    this.#unsubscribe.push(
      this.client.on('open', (open) => this.#onOpen(open)),
      this.client.on('document', (document) => this.#onDocument(document)),
      this.client.on('sourceSelection', ({ range }) => this.#onSourceSelection(range)),
      this.client.on('graphicsChanged', ({ names }) => this.#onGraphicsChanged(names)),
      this.client.on('settings', (settings) => {
        this.#set({ settings });
        this.#schedulePreview();
      }),
    );
  }

  start(): void {
    this.client.notify('ready' as never);
  }

  dispose(): void {
    for (const off of this.#unsubscribe) off();
    clearTimeout(this.#previewTimer);
    clearTimeout(this.#messageTimer);
    this.client.dispose();
  }

  get state(): EditorState {
    return this.#state;
  }

  /** The index of `state.snapshot`. */
  get index(): SceneIndex | undefined {
    return this.#shown;
  }

  /** Whether a change or a render is still on its way. */
  get busy(): boolean {
    return this.#queued > 0 || this.#syncing !== undefined || this.#stale;
  }

  get version(): number {
    return this.#doc.version;
  }

  get source(): string {
    return this.#doc.source;
  }

  get context(): string {
    return this.#context;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch: Partial<EditorState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of [...this.#listeners]) listener();
  }

  /** `range` is source the message is about, which the status line then offers to show. */
  notify(message: string | undefined, range?: { from: number; to: number }): void {
    clearTimeout(this.#messageTimer);
    if (message !== undefined) {
      this.#messageTimer = setTimeout(() => this.#set({ message: undefined }), MESSAGE_MS);
    }
    if (message !== this.#state.message || range) {
      this.#set({ message, messageRange: range });
    }
  }

  setTool(tool: Tool): void {
    this.flushPending?.();
    if (tool !== this.#state.tool) this.#set({ tool });
  }

  setSettings(settings: Partial<EditorSettings>): void {
    const next = { ...this.#state.settings, ...settings };
    this.#set({ settings: next });
    this.client.notify('setSettings', next);
    if (settings.autoPreview) this.#schedulePreview(0);
  }

  select(ids: readonly string[], mode: 'replace' | 'toggle' | 'add' = 'replace'): void {
    this.#select(ids, mode, true);
  }

  #select(ids: readonly string[], mode: 'replace' | 'toggle' | 'add', echo: boolean): void {
    const current = this.#state.selection;
    let next: string[];
    if (mode === 'replace') next = [...new Set(ids)];
    else if (mode === 'add') next = [...new Set([...current, ...ids])];
    else {
      next = current.filter((id) => !ids.includes(id));
      next.push(...ids.filter((id) => !current.includes(id)));
    }
    if (next.length === current.length && next.every((id, i) => id === current[i])) return;
    this.#set({ selection: next });
    if (echo) this.#reportSelection();
  }

  #reportSelection(): void {
    const index = this.#shown;
    if (!index) return;
    const ranges = this.#state.selection.flatMap((id) => {
      const item = index.items.get(id);
      return item ? [{ from: item.from, to: item.to }] : [];
    });
    this.client.notify('selection', { ranges });
  }

  openSource(range?: { from: number; to: number }): void {
    const item = this.#shown?.items.get(this.#state.selection[0] ?? '');
    const at = range ?? (item ? { from: item.from, to: item.to } : undefined);
    this.client.notify('openSource', at ? { range: at } : {});
  }

  undo(): void {
    this.flushPending?.();
    void this.#enqueue(() => Promise.resolve(this.client.notify('undo')));
  }

  redo(): void {
    this.flushPending?.();
    void this.#enqueue(() => Promise.resolve(this.client.notify('redo')));
  }

  setFigure(index: number): void {
    this.flushPending?.();
    this.#gesture?.cancel();
    this.#figureIndex = index;
    this.client.notify('figure', { index });
    this.#set({ selection: [], preview: undefined });
    this.#index = undefined;
    this.#invalidate();
  }

  // Events of the host.

  #onOpen(open: OpenState): void {
    this.#gesture?.cancel();
    this.#doc = { source: open.source, version: open.version };
    this.#context = open.context;
    this.#figureIndex = open.figureIndex;
    this.#index = undefined;
    this.#set({ open, settings: open.settings, selection: [], preview: undefined });
    this.#invalidate();
    this.#schedulePreview(0);
  }

  #onDocument(document: { source: string; version: number; context: string }): void {
    const contextChanged = document.context !== this.#context;
    if (document.version < this.#doc.version) return;
    if (
      document.version === this.#doc.version &&
      document.source === this.#doc.source &&
      !contextChanged
    )
      return;
    this.#doc = { source: document.source, version: document.version };
    this.#context = document.context;
    for (const resolve of this.#versionWaiters.splice(0)) resolve();
    this.#changed();
  }

  #changed(): void {
    if (this.#state.preview) this.#set({ preview: { ...this.#state.preview, outdated: true } });
    this.#invalidate();
    this.#schedulePreview();
  }

  #onSourceSelection(range: { from: number; to: number }): void {
    const index = this.#shown;
    if (!index) return;
    let best: string | undefined;
    let size = Infinity;
    for (const item of index.items.values()) {
      if (
        item.from <= range.from &&
        range.to <= item.to &&
        item.to - item.from < size &&
        item.bounds
      ) {
        best = item.id;
        size = item.to - item.from;
      }
    }
    this.#select(best ? [best] : [], 'replace', false);
  }

  #onGraphicsChanged(names: string[]): void {
    for (const name of names) {
      this.#graphics.delete(name);
      this.#requestedGraphics.delete(name);
    }
    // The compiled picture was made with the old files.
    this.#changed();
  }

  // Rendering.

  #invalidate(): void {
    this.#stale = true;
    void this.sync();
  }

  /** Resolves when the picture on screen is the current document's. */
  sync(): Promise<void> {
    this.#syncing ??= this.#render().finally(() => {
      this.#syncing = undefined;
    });
    return this.#syncing;
  }

  async #render(): Promise<void> {
    while (this.#stale && this.#state.open) {
      this.#stale = false;
      const started = performance.now();
      let snapshot: SessionSnapshot;
      try {
        snapshot = await this.#session.update(this.#input(this.#doc.source));
      } catch (error) {
        this.notify(
          `The picture could not be drawn: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
      }
      this.renderMs = performance.now() - started;
      // Something newer arrived while drawing: draw that instead of publishing this.
      if (this.#stale) continue;
      this.#publish(snapshot);
    }
  }

  #input(source: string) {
    return {
      source,
      figureIndex: this.#figureIndex,
      context: this.#context,
      graphics: this.#graphics,
    };
  }

  #publish(snapshot: SessionSnapshot): void {
    const before = this.#index;
    const after = new SceneIndex(snapshot);
    this.#index = after;
    this.#figureIndex = snapshot.figureIndex;
    const planned = this.#nextSelection;
    let selection: string[];
    if (planned && planned.source === snapshot.source) {
      selection = planned.ids.filter((id) => after.items.has(id));
      this.#nextSelection = undefined;
    } else if (before) {
      selection = remapIds(this.#shown ?? before, after, this.#state.selection);
    } else selection = [];

    this.#gesture?.rebase(after);
    if (!this.#gesture) this.#wanted = undefined;
    this.#shown = after;
    const changed = selection.join() !== this.#state.selection.join();
    this.#set({ snapshot, selection });
    if (changed || before) this.#reportSelection();
    void this.#loadGraphics(snapshot.missingGraphics);
  }

  async #loadGraphics(names: readonly string[]): Promise<void> {
    const wanted = names.filter((name) => !this.#requestedGraphics.has(name));
    if (wanted.length === 0) return;
    for (const name of wanted) this.#requestedGraphics.add(name);
    try {
      const loaded = await this.client.request('loadGraphics', { names: wanted });
      for (const [name, asset] of Object.entries(loaded)) this.#graphics.set(name, asset);
      this.#invalidate();
    } catch {
      for (const name of wanted) this.#requestedGraphics.delete(name);
      this.notify('The images of this picture could not be loaded.');
    }
  }

  // Temporary pictures.

  preview(action: EditAction | null): void {
    if (this.#gesture) return;
    if (!action) {
      this.#dropTemp();
      return;
    }
    const outcome = this.#session.apply(action);
    if (outcome.ok) this.#showTemp(outcome.source);
    else this.notify(outcome.reason);
  }

  #showTemp(source: string, done?: (ms: number) => void): void {
    this.#wanted = done ? { source, done } : { source };
    void this.#runTemp();
  }

  async #runTemp(): Promise<void> {
    if (this.#tempRunning) return;
    this.#tempRunning = true;
    try {
      let shownSource: string | undefined;
      while (this.#wanted && this.#wanted.source !== shownSource) {
        const wanted = this.#wanted;
        shownSource = wanted.source;
        // A macrotask between renders keeps the pointer responsive.
        await new Promise((resolve) => setTimeout(resolve));
        const started = performance.now();
        const snapshot = await this.#temp.update(this.#input(wanted.source));
        const ms = performance.now() - started;
        if (!this.#wanted) break;
        this.#shown = new SceneIndex(snapshot);
        wanted.done?.(ms);
        const base = this.#gesture?.index ?? this.#index;
        const selection = base
          ? remapIds(base, this.#shown, this.#gesture?.selection ?? this.#state.selection)
          : [];
        this.#set({
          snapshot,
          selection: selection.length > 0 ? selection : this.#state.selection,
        });
      }
    } finally {
      this.#tempRunning = false;
    }
  }

  #dropTemp(): void {
    this.#wanted = undefined;
    const index = this.#index;
    if (!index || this.#shown === index) return;
    this.#shown = index;
    this.#set({ snapshot: index.snapshot });
  }

  beginGesture(): Gesture | undefined {
    const index = this.#index;
    if (!index || this.#stale || this.#gesture || !this.#state.open?.editable) return undefined;
    if (index.snapshot.source !== this.#doc.source) {
      this.notify(NOT_DRAWN);
      return undefined;
    }
    const gesture = new ActiveGesture(index, [...this.#state.selection], {
      apply: (action, tolerance) =>
        this.#session.apply(
          action,
          tolerance === undefined ? {} : { pointerTolerancePt: tolerance },
        ),
      show: (source, done) => this.#showTemp(source, done),
      end: () => {
        this.#gesture = undefined;
      },
      drop: () => this.#dropTemp(),
      commit: (label, change, planned) => this.#transaction(label, change, planned),
      notify: (message) => this.notify(message),
    });
    this.#gesture = gesture;
    return gesture;
  }

  // Changes.

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    this.#queued++;
    const next = this.#queue.then(task, task);
    this.#queue = next.catch(() => undefined).finally(() => this.#queued--);
    return next;
  }

  /**
   * Makes one change of the document: one request to the host, one undo step. `change` runs on the current picture and
   * gets a map from the ids of `planned`, the picture the caller saw. It runs again when the document turns out to be
   * newer than the page knew.
   */
  #transaction(
    label: string,
    change: (map: IdMap) => Change | Promise<Change>,
    planned: SceneIndex | undefined = this.#index,
  ): Promise<boolean> {
    this.#wanted = undefined;
    return this.#enqueue(async () => {
      if (!this.#state.open?.editable) {
        this.notify('This document cannot be edited.');
        this.#dropTemp();
        return false;
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        if (planned && !this.#follow(planned)) {
          this.notify(LOST_PICTURE);
          this.#dropTemp();
          return false;
        }
        await this.sync();
        const index = this.#index;
        if (!index || !planned) return false;
        // Offsets of the change count from this picture, so it must show the document as it is now.
        if (index.snapshot.source !== this.#doc.source) {
          this.notify(NOT_DRAWN);
          this.#dropTemp();
          return false;
        }
        const baseVersion = this.#doc.version;
        const map: IdMap = (id) => (index === planned ? id : remapId(planned, index, id));
        const result = await change(map);
        if (!result.ok) {
          this.notify(result.reason, result.range);
          this.#dropTemp();
          return false;
        }
        const replacement = smallestChange(index.snapshot.source, result.source);
        if (replacement.text === '' && replacement.range.from === replacement.range.to) {
          if (result.note) this.notify(result.note);
          this.#dropTemp();
          return true;
        }
        let answer;
        try {
          answer = await this.client.request('applyChange', { baseVersion, ...replacement, label });
        } catch (error) {
          this.notify(error instanceof Error ? error.message : String(error));
          this.#dropTemp();
          return false;
        }
        if (answer.ok) {
          if (result.selectIds)
            this.#nextSelection = { source: result.source, ids: result.selectIds };
          if (this.#doc.version < answer.version) {
            this.#doc = { source: result.source, version: answer.version };
            this.#changed();
          } else if (result.selectIds) this.#invalidate();
          await this.sync();
          this.notify(result.note);
          return true;
        }
        if (!answer.stale) {
          this.notify(answer.reason);
          this.#dropTemp();
          return false;
        }
        await this.#newerThan(baseVersion);
      }
      this.notify('The document kept changing, so the edit was not made.');
      this.#dropTemp();
      return false;
    });
  }

  /**
   * Keeps showing the picture the change was planned on, wherever the document has it now. The host says which
   * picture it follows only later.
   */
  #follow(planned: SceneIndex): boolean {
    const before = planned.snapshot;
    const source = this.#doc.source;
    if (source === before.source && this.#figureIndex === before.figureIndex) return true;
    const change = smallestChange(before.source, source);
    const found = samePicture(
      before,
      before.figureIndex,
      { source, figures: this.engine.parseFigures(source) },
      change.range,
      change.text.length,
    );
    if (found === undefined) return false;
    if (found !== this.#figureIndex) {
      this.#figureIndex = found;
      this.#invalidate();
    }
    return true;
  }

  #newerThan(version: number): Promise<void> {
    if (this.#doc.version > version) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.#staleTimeout);
      this.#versionWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  run(action: EditAction, label: string): Promise<boolean> {
    this.flushPending?.();
    return this.#transaction(label, (map) => {
      const mapped = mapAction(action, map);
      if (!mapped) return { ok: false, reason: 'What you edited is no longer in the source.' };
      return this.#session.applyChecked(mapped);
    });
  }

  /** A change built from several engine actions or text edits, as one undo step. */
  transaction(label: string, change: (map: IdMap) => Change | Promise<Change>): Promise<boolean> {
    this.flushPending?.();
    return this.#transaction(label, change);
  }

  /** The outcome of one action on the current document. */
  apply(action: EditAction): EditOutcome {
    return this.#session.apply(action);
  }

  /** A drag's last action as it is going to be written: drawn and compared with what was asked. */
  async applyMapped(action: EditAction, map: IdMap, pointerTolerancePt: number): Promise<Change> {
    const mapped = mapAction(action, map);
    return mapped
      ? this.#session.applyChecked(mapped, { pointerTolerancePt })
      : { ok: false, reason: DRAG_LOST };
  }

  /** The outcome of one action on a text that is not the document yet. */
  async applyTo(source: string, action: (index: SceneIndex) => EditAction): Promise<EditOutcome> {
    const snapshot = await this.#scratch.update(this.#input(source));
    return this.#scratch.apply(action(new SceneIndex(snapshot)));
  }

  async renderScratch(source: string): Promise<SceneIndex> {
    return new SceneIndex(await this.#scratch.update(this.#input(source)));
  }

  readonly icons: IconSource = {
    status: () => this.client.request('iconStatus', {}),
    search: (query) => this.client.request('searchIcons', { query }),
    setOnline: (online) => this.client.request('setOnlineIcons', { online }),
    changePack: (id, installed) => this.client.request('changeIconPack', { id, installed }),
  };

  insert(
    snippet: { statements: string; styles?: Readonly<Record<string, string>> },
    label: string,
    at?: WorldPoint,
  ): Promise<boolean> {
    const target = at ?? this.#center();
    return this.transaction(label, async () => {
      const styles = snippet.styles ?? {};
      const wrapped = addPictureStyles(
        `\\begin{tikzpicture}\n${snippet.statements}\n\\end{tikzpicture}\n`,
        0,
        styles,
        this.#context,
      );
      const parsed = new SceneIndex(
        await this.#scratch.update({
          source: wrapped,
          context: this.#context,
          graphics: this.#graphics,
        }),
      );
      const all = [...parsed.items.values()]
        .filter((item) => item.from >= 0)
        .sort((a, b) => a.from - b.from);
      const statements = all.filter((item) => !item.parent && item.kind !== 'attached');
      const snippets = statements.map((item) => parsed.snapshot.source.slice(item.from, item.to));
      if (snippets.length === 0)
        return { ok: false, reason: 'There is no TikZ statement to insert.' };
      const center = parsed.bounds
        ? {
            x: (parsed.bounds.minX + parsed.bounds.maxX) / 2,
            y: (parsed.bounds.minY + parsed.bounds.maxY) / 2,
          }
        : { x: 0, y: 0 };
      const snapshot = this.#index!.snapshot;
      const figure = snapshot.figures[snapshot.figureIndex];
      if (!figure) return { ok: false, reason: 'The document has no tikzpicture to insert into.' };
      const styled = addPictureStyles(snapshot.source, figure.range.from, styles, this.#context);
      return this.applyTo(styled, () => ({
        kind: 'pasteStatements',
        snippets,
        delta: this.engine.worldPoint(
          this.engine.pt(target.x - center.x),
          this.engine.pt(target.y - center.y),
        ),
      }));
    });
  }

  #center(): WorldPoint {
    const c = this.viewCenter?.() ?? { x: 0, y: 0 };
    return this.engine.worldPoint(this.engine.pt(c.x), this.engine.pt(c.y));
  }

  async insertImages(
    images: readonly ImportResult[] | readonly File[],
    at?: WorldPoint,
  ): Promise<void> {
    const target = at ?? this.#center();
    const results: ImportResult[] = [];
    for (const image of images) {
      if (image instanceof File) results.push(await this.#import(image));
      else results.push(image);
    }
    await this.#place(results, target);
  }

  async dropUris(uris: string[], at?: WorldPoint): Promise<void> {
    const target = at ?? this.#center();
    try {
      await this.#place(await this.client.request('importUris', { uris }), target);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : String(error));
    }
  }

  async pickImages(at?: WorldPoint): Promise<void> {
    const target = at ?? this.#center();
    try {
      await this.#place(await this.client.request('pickImages', {}), target);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : String(error));
    }
  }

  async #import(file: File): Promise<ImportResult> {
    const type = imageType(file);
    if (!type)
      return {
        ok: false,
        needsRaster: false,
        reason: `${file.name} is not a PNG, JPG, PDF or SVG file.`,
      };
    try {
      const send = async (name: string, mimeType: string, blob: Blob) =>
        this.client.request('importImage', { name, mimeType, dataBase64: await toBase64(blob) });
      const result = await send(file.name, type, file);
      if (result.ok || !result.needsRaster) return result;
      return await send(
        file.name.replace(/\.svg$/i, '.png'),
        'image/png',
        await rasterizeSvg(file),
      );
    } catch (error) {
      return {
        ok: false,
        needsRaster: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async #place(results: readonly ImportResult[], at: Point): Promise<void> {
    const good = results.flatMap((r) => (r.ok ? [r.image] : []));
    const failed = results.find((r) => !r.ok && !r.needsRaster);
    const problem = failed && !failed.ok && !failed.needsRaster ? failed.reason : undefined;
    if (good.length === 0) {
      this.notify(problem);
      return;
    }
    for (const image of good) {
      this.#graphics.set(image.path, image.asset);
      this.#requestedGraphics.add(image.path);
    }
    const notes = [problem, ...good.map((image) => image.note)].filter(Boolean).join(' ');
    await this.transaction(good.length > 1 ? 'Insert images' : 'Insert image', async () => {
      let source = this.#index!.snapshot.source;
      let x = at.x;
      const ids: string[] = [];
      let selectIds: string[] = [];
      for (const image of good) {
        const natural = image.asset.status === 'resolved' ? image.asset.widthPt : 4 * PT_PER_CM;
        const width = Math.min(natural, 6 * PT_PER_CM);
        const here = this.engine.worldPoint(this.engine.pt(x), this.engine.pt(at.y));
        const added = await this.applyTo(source, () => ({
          kind: 'addElement',
          template: {
            kind: 'image',
            path: image.path,
            ...(natural > width ? { widthCm: width / PT_PER_CM } : {}),
          },
          at: here,
        }));
        if (!added.ok) return added;
        source = added.source;
        ids.push(...(added.selectIds ?? []));
        const index = await this.renderScratch(source);
        const item = index.items.get(added.selectIds?.[0] ?? '');
        const named = item
          ? addNodeName(source, item.from, freeName(index.nodeNames(), 'image'))
          : undefined;
        source = named ?? source;
        x += width + 12;
        selectIds = ids;
      }
      return { ok: true, source, selectIds, note: notes || undefined };
    });
  }

  // TeX.

  async renderPreview(): Promise<void> {
    this.flushPending?.();
    clearTimeout(this.#previewTimer);
    await this.#queue;
    const version = this.#doc.version;
    const sequence = ++this.#previewSequence;
    this.#set({ previewRunning: true });
    try {
      const result = await this.client.request('renderPreview', { version });
      if (sequence !== this.#previewSequence) return;
      if (!result.ok && result.kind === 'cancelled') this.#set({ previewRunning: false });
      else {
        this.#set({
          previewRunning: false,
          preview: { result, outdated: result.version !== this.#doc.version },
        });
      }
    } catch (error) {
      if (sequence !== this.#previewSequence) return;
      this.#set({ previewRunning: false });
      this.notify(error instanceof Error ? error.message : String(error));
    }
  }

  setPreviewVisible(visible: boolean): void {
    if (visible === this.#previewVisible) return;
    this.#previewVisible = visible;
    const preview = this.#state.preview;
    if (visible && (!preview || preview.outdated)) void this.renderPreview();
  }

  #schedulePreview(delay = this.#previewDelay): void {
    clearTimeout(this.#previewTimer);
    if (!this.#state.settings.autoPreview || !this.#previewVisible) return;
    this.#previewTimer = setTimeout(() => void this.renderPreview(), delay);
  }

  async addLibraries(libraries: string[]): Promise<void> {
    try {
      await this.client.request('addLibraries', { libraries });
    } catch (error) {
      this.notify(error instanceof Error ? error.message : String(error));
    }
  }

  async exportPicture(format: ExportFormat): Promise<void> {
    try {
      const done = await this.client.request('exportPicture', { format });
      if (done) this.notify(`Exported as ${format.toUpperCase()}.`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : String(error));
    }
  }
}

interface GestureHooks {
  apply(action: EditAction, tolerance: number | undefined): EditOutcome;
  show(source: string, done?: (ms: number) => void): void;
  end(): void;
  drop(): void;
  commit(
    label: string,
    change: (map: IdMap) => Change | Promise<Change>,
    planned: SceneIndex,
  ): Promise<boolean>;
  notify(message: string): void;
}

class ActiveGesture implements Gesture {
  cancelled = false;
  #done = false;
  /** The index the drag's ids are valid in. */
  readonly #original: SceneIndex;

  constructor(
    public index: SceneIndex,
    public selection: string[],
    readonly hooks: GestureHooks,
  ) {
    this.#original = index;
  }

  map: IdMap = (id) =>
    this.index === this.#original ? id : remapId(this.#original, this.index, id);

  apply(action: EditAction, pointerTolerancePt?: number): EditOutcome {
    if (this.cancelled) return { ok: false, reason: DRAG_LOST };
    const mapped = mapAction(action, this.map);
    if (!mapped) return { ok: false, reason: DRAG_LOST };
    return this.hooks.apply(mapped, pointerTolerancePt);
  }

  show(source: string, done?: (ms: number) => void): void {
    if (!this.cancelled && !this.#done) this.hooks.show(source, done);
  }

  /** The document changed while the person drags: go on only when what is dragged is as it was. */
  rebase(next: SceneIndex): void {
    if (this.#done) return;
    const text = (index: SceneIndex, id: string | undefined) => {
      const item = id === undefined ? undefined : index.items.get(id);
      return item && index.snapshot.source.slice(item.from, item.to);
    };
    const same = this.selection.every((id) => {
      const before = text(this.#original, id);
      return before === text(next, remapId(this.#original, next, id));
    });
    if (!same || next.snapshot.figureIndex !== this.index.snapshot.figureIndex) {
      this.cancel();
      this.hooks.notify(DRAG_LOST);
      return;
    }
    this.index = next;
  }

  commit(label: string, change: (map: IdMap) => Change | Promise<Change>): Promise<boolean> {
    if (this.cancelled || this.#done) return Promise.resolve(false);
    this.#done = true;
    this.hooks.end();
    // `map` turns ids of the drag into ids of the current picture; the transaction maps those again if it has to retry.
    const planned = this.index;
    return this.hooks.commit(
      label,
      (again) =>
        change((id) => {
          const current = this.map(id);
          return current === undefined ? undefined : again(current);
        }),
      planned,
    );
  }

  cancel(): void {
    if (this.#done) return;
    this.#done = true;
    this.cancelled = true;
    this.hooks.end();
    this.hooks.drop();
  }
}
