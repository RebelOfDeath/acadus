import {
  type Box,
  exportPptx,
  plainText,
  type PptxReport,
  type RasterLayer,
  type SlideElement,
  type TextRange,
  type Measurements,
} from './engine';
import { canvasBytes, type DeckPdf, openDeckPdf } from './pdf';
import { buildPresentation, type PresentationSlide } from './present/build';
import { toBase64 } from '../tikz/images';
import type { Store } from './store';
import type { DeckText } from './views';
import { notesOf } from './model/notes';

/** Long work on the whole deck: PowerPoint, PDF and the presentation. All of it runs in the page, with TeX of the host. */

export interface Progress {
  signal: AbortSignal;
  report(text: string): void;
}

export class JobError extends Error {}

const stop = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
};

/** Lets the page draw and react between two pieces of work. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));

interface Compiled {
  pdfBase64: string;
  measurements: Measurements;
}

async function compileLayer(
  store: Store,
  text: DeckText,
  show: RasterLayer,
  { signal }: Progress,
): Promise<Compiled> {
  const marked = store.engine.markSource(text.source, text.deck, {
    show,
    ...(text.deck.documentStart < 0 ? { preamble: text.preamble } : {}),
  });
  const result = await store.client.request('compile', {
    source: marked,
    scope: 'layer',
    // Layers that TeX makes at the same time do not cancel each other.
    lane: show,
  });
  stop(signal);
  if (!result.ok) {
    if (result.kind === 'no-tex')
      throw new JobError('No TeX program was found. The slides are drawn by TeX.');
    const problem = result.problems[0];
    throw new JobError(
      problem
        ? `TeX could not make the slides. ${problem.line === undefined ? '' : `Line ${problem.line}: `}${problem.message}`
        : 'TeX could not make the slides.',
    );
  }
  return {
    pdfBase64: result.pdfBase64,
    measurements: store.engine.parseMarks(result.marks, text.deck),
  };
}

const baseName = (store: Store): string =>
  (store.state.open?.title ?? 'slides').replace(/^.*[\\/]/, '').replace(/\.tex$/i, '') || 'slides';

const documentOf = (store: Store): DeckText => {
  const { text } = store.state;
  if (!text || text.deck.slides.length === 0) throw new JobError('The deck has no slides.');
  return text;
};

/** Returns whether the file was saved. */
export async function exportPdf(store: Store, progress: Progress): Promise<boolean> {
  store.flush();
  return store.settled(async () => {
    const text = documentOf(store);
    progress.report('TeX makes the slides.');
    const { pdfBase64 } = await compileLayer(store, text, 'all', progress);
    return store.client.request('saveFile', {
      suggestedName: `${baseName(store)}.pdf`,
      extension: 'pdf',
      dataBase64: pdfBase64,
    });
  });
}

export async function exportPowerPoint(
  store: Store,
  mode: 'editable' | 'pictures',
  progress: Progress,
): Promise<{ saved: boolean; report: PptxReport }> {
  const { signal } = progress;
  store.flush();
  const text = await store.settled(async () => documentOf(store));
  const layers = new Map<RasterLayer, DeckPdf>();
  try {
    let measurements: Measurements | undefined;
    const wanted: RasterLayer[] = mode === 'pictures' ? ['all'] : ['all', 'theme', 'elements'];
    progress.report('TeX makes the slides.');
    const compiled = await Promise.all(
      wanted.map((layer) => compileLayer(store, text, layer, progress)),
    );
    for (const [i, layer] of wanted.entries()) {
      const { pdfBase64, measurements: found } = compiled[i]!;
      measurements ??= found;
      layers.set(layer, await openDeckPdf(pdfBase64));
      stop(signal);
    }
    const values = new Map([...store.state.values].map(([id, info]) => [id, info.value]));
    const pages = measurements!.pages.length;
    const result = await exportPptx({
      source: text.source,
      deck: text.deck,
      measurements: measurements!,
      mode,
      values,
      created: new Date(),
      async loadImage(name) {
        const image = await store.client.request('readImage', { name });
        if (!image) return undefined;
        const binary = atob(image.dataBase64);
        return { type: image.type, data: Uint8Array.from(binary, (char) => char.charCodeAt(0)) };
      },
      async rasterize({
        layer,
        page,
        box,
        dpi,
      }: {
        layer: RasterLayer;
        page: number;
        box?: Box;
        dpi: number;
      }) {
        await breathe();
        stop(signal);
        progress.report(`Page ${page + 1} of ${pages}.`);
        const pdf = layers.get(layer) ?? layers.get('all')!;
        const canvas = await pdf.draw(page, Math.round((measurements!.widthCm / 2.54) * dpi), {
          ...(box ? { box } : {}),
          transparent: layer === 'elements',
          background: true,
        });
        const bytes = await canvasBytes(canvas);
        // Gives the memory back at once; a long deck draws hundreds of these.
        canvas.width = canvas.height = 0;
        return bytes;
      },
    });
    stop(signal);
    progress.report('Saving.');
    const saved = await store.client.request('saveFile', {
      suggestedName: `${baseName(store)}.pptx`,
      extension: 'pptx',
      dataBase64: await toBase64(new Blob([result.data as Uint8Array<ArrayBuffer>])),
    });
    if (saved) store.client.notify('exported', { report: result.report });
    return { saved, report: result.report };
  } finally {
    for (const pdf of layers.values()) pdf.destroy();
  }
}

/** The words of a slide for a screen reader. */
function words(
  text: DeckText,
  elements: readonly SlideElement[],
  values: ReadonlyMap<string, string>,
): string {
  return elements
    .map((element) => {
      const read = ({ from, to }: TextRange) => plainText(text.source.slice(from, to), values);
      if (element.items) return element.items.map((item) => read(item.textRange)).join('\n');
      if (element.kind === 'text') return read(element.innerRange);
      return [element.block?.title ?? '', words(text, element.children ?? [], values)]
        .filter(Boolean)
        .join('\n');
    })
    .filter(Boolean)
    .join('\n');
}

/** The title of the section that a page of the theme announces. */
function sectionOf(text: DeckText, { pages }: Measurements, page: number): string | undefined {
  const next = pages
    .filter((p) => p.page > page && p.slide >= 0)
    .sort((a, b) => a.page - b.page)[0];
  return text.deck.sections.findLast((section) => section.beforeSlide === next?.slide)?.title;
}

/** Pixels across a page of the presentation: sharp on a 1440p screen, and still a file of a few MB. */
const PRESENT_WIDTH = 2560;

export async function presentDeck(
  store: Store,
  start: number,
  progress: Progress,
): Promise<boolean> {
  const { signal } = progress;
  store.flush();
  const text = await store.settled(async () => documentOf(store));
  progress.report('TeX makes the slides.');
  const { pdfBase64, measurements } = await compileLayer(store, text, 'all', progress);
  const pdf = await openDeckPdf(pdfBase64);
  try {
    const values = new Map([...store.state.values].map(([id, info]) => [id, info.value]));
    const images: string[] = [];
    const slides: PresentationSlide[] = [];
    let current = -2;
    let from = 0;
    for (let page = 0; page < pdf.pageCount; page++) {
      await breathe();
      stop(signal);
      progress.report(`Page ${page + 1} of ${pdf.pageCount}.`);
      const canvas = await pdf.draw(page, PRESENT_WIDTH, { background: true });
      const bytes = await canvasBytes(canvas, 'image/webp');
      canvas.width = canvas.height = 0;
      images.push(
        `data:image/webp;base64,${await toBase64(new Blob([bytes as Uint8Array<ArrayBuffer>]))}`,
      );
      const index = measurements.pages.find((p) => p.page === page)?.slide ?? -1;
      const last = slides.at(-1);
      // A section page that the theme adds is a slide of its own here.
      const links = (await pdf.links(page)).map((link) => ({ ...link, page }));
      if (last && index >= 0 && index === current) {
        last.pages.push(page);
        last.links.push(...links);
        continue;
      }
      current = index;
      const slide = text.deck.slides[index];
      if (index === start) from = slides.length;
      const title = slide ? slide.title?.text : sectionOf(text, measurements, page);
      slides.push({
        pages: [page],
        title: title ? plainText(title, values) : '',
        ...(slide ? { number: index + 1 } : {}),
        notes: slide ? plainText(notesOf(text.source, slide), values) : '',
        transition: slide?.transition ?? '',
        text: slide ? words(text, slide.elements, values) : '',
        links,
      });
    }
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const nonce = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    const { title } = text.deck.metadata;
    progress.report('Opening the presentation.');
    return await store.client.request('present', {
      html: buildPresentation(
        {
          title: (title && plainText(title.text, values)) || baseName(store),
          ratio: text.deck.widthCm / text.deck.heightCm,
          images,
          slides,
          total: text.deck.slides.length,
          start: from,
        },
        nonce,
      ),
    });
  } finally {
    pdf.destroy();
  }
}
