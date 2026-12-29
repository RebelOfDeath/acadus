/** Copy, paste and drop. Elements and slides travel as LaTeX, so that they also paste into any other editor. */
import type { CanvasController } from '../canvas/controller';
import { parseDeck, type SlideOperation } from '../engine';
import type { Point } from '../model/geometry';
import type { Store } from '../store';
import { escapeText } from '../text/inline';
import { insert, insertFiles, insertUris, placeFor } from './insert';
import { contextOf, editTo, perform } from './perform';
import { applyOperations } from '../engine';

const TYPE = 'application/x-acadus-slides';
/** How far a copy lies from what it was made of. */
const OFFSET = 0.5;

interface Clip {
  kind: 'elements' | 'slides';
  items: { source: string; placed: boolean }[];
  /** Colors, packages and commands of one deck may be missing in another. */
  slide: number;
}

export function copy(store: Store, data: DataTransfer, inList: boolean): boolean {
  const { source, deck } = store;
  if (!deck) return false;
  const clip: Clip = inList
    ? {
        kind: 'slides',
        items: [...store.state.slides]
          .sort((a, b) => a - b)
          .flatMap((index) => {
            const range = deck.slides[index]?.range;
            return range ? [{ source: source.slice(range.from, range.to), placed: false }] : [];
          }),
        slide: store.state.slide,
      }
    : {
        kind: 'elements',
        items: [...store.selected]
          .sort((a, b) => a.range.from - b.range.from)
          .map(({ range, placement }) => ({
            source: source.slice(range.from, range.to),
            placed: !!placement,
          })),
        slide: store.state.slide,
      };
  if (clip.items.length === 0) return false;
  data.setData(TYPE, JSON.stringify(clip));
  data.setData('text/plain', clip.items.map((item) => item.source).join('\n\n'));
  return true;
}

function readClip(data: DataTransfer): Clip | undefined {
  const text = data.getData(TYPE);
  if (!text) return undefined;
  try {
    const clip = JSON.parse(text) as Partial<Clip>;
    const { items } = clip;
    if ((clip.kind !== 'elements' && clip.kind !== 'slides') || !Array.isArray(items))
      return undefined;
    if (!items.every((item) => typeof item?.source === 'string')) return undefined;
    return { kind: clip.kind, items, slide: Number(clip.slide) };
  } catch {
    return undefined;
  }
}

function pasteSlides(store: Store, sources: readonly string[]): void {
  const count = store.deck?.slides.length ?? 0;
  const at = Math.min(count, store.state.slide + 1);
  void perform(store, sources.length === 1 ? 'Paste slide' : 'Paste slides', (context) =>
    sources.map((source) => ({
      op: 'addSlide',
      // A label can be defined once in a document.
      source: source.replace(/\\label\s*\{[^{}]*\}/g, ''),
      ...(at >= count ? {} : { at: context.slide(at) }),
    })),
  ).then((done) => {
    if (done)
      store.setSlide(
        at,
        sources.map((_, i) => at + i),
      );
  });
}

function pasteElements(store: Store, clip: Clip): void {
  store.flush();
  const { slide } = store.state;
  const after = store.selected.filter((element) => !element.placement).at(-1)?.id;
  void store.transact(clip.items.length === 1 ? 'Paste element' : 'Paste elements', (context) => {
    const { text } = context;
    const index = context.slide(slide);
    const engine = contextOf(store, text, index);
    const preamble = engine.preamble === undefined ? {} : { preamble: engine.preamble };
    let { source } = text;
    let behind = after === undefined ? undefined : context.id(after);
    const made: string[] = [];
    for (const item of clip.items) {
      const operation: SlideOperation = {
        op: 'insertElement',
        slide: index,
        element: { kind: 'source', source: item.source.replace(/\\label\s*\{[^{}]*\}/g, '') },
        ...(behind === undefined || item.placed ? {} : { after: behind }),
      };
      let edit = applyOperations(source, [operation], preamble);
      const [id] = edit.select ?? [];
      if (id !== undefined && item.placed && clip.slide === index)
        edit = applyOperations(
          edit.source,
          [{ op: 'moveElements', elements: [id], by: { x: OFFSET, y: OFFSET } }],
          preamble,
        );
      source = edit.source;
      if (id === undefined) continue;
      made.push(id);
      if (!item.placed) behind = id;
    }
    return editTo(text, source, made);
  });
}

const LATEX = /^\s*(\\(begin\s*\{|includegraphics|\[|item\b|acadusvalue)|\$\$)/;

/** Text from another program: cells of a spreadsheet become a table, LaTeX stays LaTeX, the rest is text. */
export function pasteText(store: Store, value: string, point?: Point): void {
  const text = value.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
  if (text === '') return;
  if (/^\s*\\begin\s*\{frame\}/.test(text)) {
    const { slides } = parseDeck(text);
    if (slides.length > 0)
      return pasteSlides(
        store,
        slides.map(({ range }) => text.slice(range.from, range.to)),
      );
  }
  if (LATEX.test(text)) {
    void insert(store, 'Paste', { kind: 'source', source: text }, placeFor(store, 7, 2, point));
    return;
  }
  const lines = text.split('\n');
  const cells = lines.map((line) => line.split('\t').map((cell) => escapeText(cell.trim())));
  if (lines.length > 1 && cells.every((row) => row.length > 1 && row.length === cells[0]!.length)) {
    const wide = Math.min(14, cells[0]!.length * 2.2);
    void insert(
      store,
      'Paste table',
      { kind: 'table', rows: cells },
      placeFor(store, wide, lines.length * 0.5, point),
    );
    return;
  }
  const bullet = /^\s*(?:[\u2022\u2023\u25e6*-]|\d+[.)])\s+/;
  const place = placeFor(store, 8, Math.min(6, lines.length * 0.6), point);
  if (lines.length > 1 && lines.every((line) => bullet.test(line))) {
    const items = lines.map((line) => escapeText(line.replace(bullet, '')));
    const ordered = /^\s*\d/.test(lines[0]!);
    void insert(store, 'Paste list', { kind: 'list', items, ordered }, place);
    return;
  }
  const paragraphs = lines
    .map(escapeText)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n');
  void insert(store, 'Paste text', { kind: 'text', text: paragraphs }, place);
}

export function paste(store: Store, data: DataTransfer): void {
  if (!store.editable) return;
  const clip = readClip(data);
  if (clip?.kind === 'slides')
    return pasteSlides(
      store,
      clip.items.map((item) => item.source),
    );
  if (!store.slide) return;
  if (clip) return pasteElements(store, clip);
  pasteText(store, data.getData('text/plain'));
}

export async function drop(
  store: Store,
  canvas: CanvasController,
  data: DataTransfer,
  event: { clientX: number; clientY: number },
): Promise<void> {
  if (!store.editable || !store.slide) return;
  const at = canvas.at(event);
  const point =
    at.x >= 0 && at.y >= 0 && at.x <= canvas.size.width && at.y <= canvas.size.height
      ? at
      : undefined;
  const files = [...data.files];
  // The transfer is empty once this function waits for something.
  const uris = (data.getData('application/vnd.code.uri-list') || data.getData('text/uri-list'))
    .split(/\r?\n/)
    .filter((line) => line !== '' && !line.startsWith('#'));
  const text = data.getData('text/plain');
  if (files.length > 0) return insertFiles(store, files, point);
  if (uris.some((uri) => /^(file|vscode-remote|vscode-vfs):/.test(uri)))
    return insertUris(store, uris, point);
  pasteText(store, text, point);
}
