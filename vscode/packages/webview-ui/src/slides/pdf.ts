import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { makeBinaryDataFactory } from '../pdf/model/binaryData';
import type { Box } from './engine';
import { CM_PER_BP } from './model/units';

/** Compiled pages: opening the PDF, drawing pages and parts of pages, and keeping a bounded number of them. */

/** The folder with the worker and the decoders of pdf.js: the one the host names, or the page's own. */
const base = () => {
  const shared = document.documentElement.dataset['pdfBase'];
  return shared ? `${shared}/` : new URL('.', import.meta.url).href;
};

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

let worker: Promise<void> | undefined;

/** A page of another origin may not start a worker from a resource, so it runs from a blob. */
function ensureWorker(): Promise<void> {
  worker ??= (async () => {
    const source = await fetchBytes(`${base()}pdf.worker.js`);
    const url = URL.createObjectURL(
      new Blob([source as Uint8Array<ArrayBuffer>], { type: 'text/javascript' }),
    );
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(url, { type: 'module', name: 'pdfjs' });
  })();
  return worker;
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface PageLink {
  url: string;
  /** In fractions of the page, y from the top. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DrawOptions {
  /** Part of the page in cm. */
  box?: Box;
  transparent?: boolean;
  /** Drawn even while the page is in the background, where browsers hold back animation frames. */
  background?: boolean;
}

/** A compiled document. */
export interface DeckPdf {
  readonly id: number;
  readonly pageCount: number;
  /** Draws a page `width` pixels wide, or the box of it at the same scale. */
  draw(page: number, width: number, options?: DrawOptions): Promise<HTMLCanvasElement>;
  links(page: number): Promise<PageLink[]>;
  destroy(): void;
}

let nextId = 1;

class PdfjsDeck implements DeckPdf {
  readonly id = nextId++;
  readonly pageCount: number;
  #gone = false;

  constructor(private readonly doc: PDFDocumentProxy) {
    this.pageCount = doc.numPages;
  }

  async draw(page: number, width: number, options: DrawOptions = {}): Promise<HTMLCanvasElement> {
    if (this.#gone) throw new Error('This page is from an older compile.');
    const proxy = await this.doc.getPage(page + 1);
    const size = proxy.getViewport({ scale: 1 });
    const scale = width / size.width;
    const viewport = proxy.getViewport({ scale });
    const canvas = document.createElement('canvas');
    const perCm = scale / CM_PER_BP;
    const box = options.box;
    canvas.width = Math.max(1, Math.round(box ? box.width * perCm : viewport.width));
    canvas.height = Math.max(1, Math.round(box ? box.height * perCm : viewport.height));
    // Given only the canvas, pdf.js opens it without transparency.
    const context = options.transparent ? canvas.getContext('2d') : null;
    await proxy.render({
      ...(context ? { canvas: null, canvasContext: context } : { canvas }),
      viewport,
      ...(box ? { transform: [1, 0, 0, 1, -box.x * perCm, -box.y * perCm] } : {}),
      background: options.transparent ? 'rgba(0,0,0,0)' : 'rgb(255,255,255)',
      annotationMode: pdfjs.AnnotationMode.DISABLE,
      intent: options.background ? 'print' : 'display',
    }).promise;
    return canvas;
  }

  async links(page: number): Promise<PageLink[]> {
    const proxy = await this.doc.getPage(page + 1);
    const [left, bottom, right, top] = proxy.view as [number, number, number, number];
    const annotations = (await proxy.getAnnotations()) as { url?: string; rect: number[] }[];
    return annotations.flatMap(({ url, rect }) => {
      if (!url) return [];
      const [x1, y1, x2, y2] = rect as [number, number, number, number];
      return [
        {
          url,
          x: (Math.min(x1, x2) - left) / (right - left),
          y: (top - Math.max(y1, y2)) / (top - bottom),
          w: Math.abs(x2 - x1) / (right - left),
          h: Math.abs(y2 - y1) / (top - bottom),
        },
      ];
    });
  }

  destroy(): void {
    if (this.#gone) return;
    this.#gone = true;
    void this.doc.loadingTask.destroy();
  }
}

export async function openDeckPdf(pdfBase64: string): Promise<DeckPdf> {
  await ensureWorker();
  const doc = await pdfjs.getDocument({
    data: fromBase64(pdfBase64),
    wasmUrl: `${base()}wasm/`,
    useWorkerFetch: false,
    BinaryDataFactory: makeBinaryDataFactory(() => undefined, fetchBytes),
  }).promise;
  return new PdfjsDeck(doc);
}

export async function canvasBytes(
  canvas: HTMLCanvasElement,
  type = 'image/png',
): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new Error('The page could not be turned into a picture.');
  return new Uint8Array(await blob.arrayBuffer());
}
