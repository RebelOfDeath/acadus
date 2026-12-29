/** The page of the slide editor. No `vscode` import, so the browser test serves exactly what the extension serves. */
import { editorPageHtml } from '../page/html';

/**
 * The Content Security Policy of the page.
 *
 * - `script-src 'nonce-...'`: our two scripts. `'wasm-unsafe-eval'` is for the image decoders of pdf.js. No
 *   `unsafe-eval` and no `unsafe-inline`.
 * - `worker-src blob:`: the page has another origin than its files, so the pdf.js worker is read as text and started
 *   from a blob.
 * - `connect-src`: the worker, the decoders and the fonts are files of the extension; `data:` and `blob:` for images.
 */
export function slidesCsp(cspSource: string, nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    `style-src ${cspSource} 'nonce-${nonce}'`,
    `img-src ${cspSource} data: blob:`,
    `font-src ${cspSource} data:`,
    'worker-src blob:',
    `connect-src ${cspSource} data: blob:`,
  ].join('; ');
}

/** What the editor needs to open the same slide again after the window reloads. */
export interface SlidesPanelState {
  uri: string;
  slide: number;
}

export interface SlidesHtmlOptions {
  cspSource: string;
  /** Webview URI of `media/webview/slides`, without a trailing slash. */
  assetBase: string;
  nonce: string;
  title: string;
  state: SlidesPanelState;
  language?: string;
  /** Webview URI of `media/webview/pdf`, whose pdf.js worker and decoders the package ships once for both pages. */
  pdfBase: string;
}

export function slidesHtml({ cspSource, ...page }: SlidesHtmlOptions): string {
  return editorPageHtml({ ...page, ownRichText: true, csp: slidesCsp(cspSource, page.nonce) });
}
