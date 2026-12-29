/**
 * The page of the diagram editor. This module has no `vscode` import, so the browser test serves exactly what
 * the extension serves.
 */
import { editorPageHtml } from '../page/html';

/**
 * The Content Security Policy of the page.
 *
 * - `script-src 'nonce-...'`: our two scripts. Chromium gives the nonce of a module to what it imports, so the
 *   engine and its chunks load from the resource folder without listing the origin. `'wasm-unsafe-eval'` is for
 *   the text shaper of the engine (HarfBuzz). No `unsafe-eval` and no `unsafe-inline`.
 * - `connect-src`: the engine reads its own files; `data:` and `blob:` for images.
 * - `img-src data: blob:`: images of the picture and the compiled preview, shown through `<img>` or `<image>`.
 */
export function tikzCsp(cspSource: string, nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    `style-src ${cspSource} 'nonce-${nonce}'`,
    `img-src ${cspSource} data: blob:`,
    `font-src ${cspSource} data:`,
    `connect-src ${cspSource} data: blob:`,
  ].join('; ');
}

/** What the editor needs to open the same picture again after the window reloads. */
export interface PanelState {
  uri: string;
  figureIndex: number;
}

export interface TikzHtmlOptions {
  cspSource: string;
  /** Webview URI of `media/webview/tikz`, without a trailing slash. */
  assetBase: string;
  nonce: string;
  title: string;
  state: PanelState;
  language?: string;
}

export function tikzHtml({ cspSource, ...page }: TikzHtmlOptions): string {
  return editorPageHtml({ ...page, csp: tikzCsp(cspSource, page.nonce) });
}
