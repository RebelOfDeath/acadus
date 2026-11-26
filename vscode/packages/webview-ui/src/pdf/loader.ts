import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';

let workerReady: Promise<void> | undefined;

/**
 * Start the pdf.js worker. The webview origin differs from the resource origin, so `new Worker(url)` would
 * be a cross-origin construction: the script is fetched and run from a blob URL (the CSP allows `worker-src blob:`).
 */
export function ensureWorker(resourceBase: string): Promise<void> {
  workerReady ??= (async () => {
    const src = await (await fetch(`${resourceBase}pdf.worker.js`)).text();
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(url, { type: 'module', name: 'pdfjs' });
  })();
  return workerReady;
}

export interface FetchedDocument {
  doc: PDFDocumentProxy;
  fetchDone: number;
  docReady: number;
  first: { wPt: number; hPt: number };
}

/** The bytes of a file through the webview resource URL. */
export async function fetchBytes(url: string): Promise<Uint8Array> {
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return new Uint8Array(await resp.arrayBuffer());
}

/**
 * Open a PDF from its bytes. No `cMapUrl` and no `standardFontDataUrl`: LaTeX output embeds its fonts, and
 * the data is not bundled (decision L18). The wasm decoders (JBIG2, JPEG 2000, ICC) are fetched from
 * `wasm/` next to the viewer, by the main thread because the worker's fetches to resource URLs bypass the
 * webview's service worker (a wasm request took 30 s in the spike).
 */
export async function openPdf(
  data: Uint8Array,
  resourceBase: string,
): Promise<{ doc: PDFDocumentProxy; first: { wPt: number; hPt: number } }> {
  const task = pdfjs.getDocument({ data, wasmUrl: `${resourceBase}wasm/`, useWorkerFetch: false });
  const doc = await task.promise;
  const page = await doc.getPage(1);
  const vp = page.getViewport({ scale: 1 });
  return { doc, first: { wPt: vp.width, hPt: vp.height } };
}
