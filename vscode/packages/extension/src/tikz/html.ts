/**
 * The page of the diagram editor. This module has no `vscode` import, so the browser test serves exactly what
 * the extension serves.
 */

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

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Runs before the page's module. The page may only keep its own view state, so this wraps the editor API to
 * keep, next to it, which file and picture the panel shows, and follows the host when that changes.
 */
function stateScript(state: PanelState): string {
  // `<` cannot end the script element from inside a string.
  const initial = JSON.stringify(state).replaceAll('<', '\\u003c');
  return `(() => {
  const api = acquireVsCodeApi();
  let shown = ${initial};
  let page = (api.getState() || {}).page;
  const save = () => api.setState({ ...shown, page });
  save();
  // A webview cancels the browser's undo, and the editor's own keys are bound to nothing for this editor,
  // so undo and redo of typing in a field are done here.
  window.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && key !== 'y')) return;
    const field = event.composedPath()[0];
    if (!field || !(field.isContentEditable || field.tagName === 'TEXTAREA' || (field.tagName === 'INPUT' &&
      !['checkbox', 'radio', 'button', 'range'].includes(field.type)))) return;
    event.preventDefault();
    document.execCommand(key === 'y' || event.shiftKey ? 'redo' : 'undo');
  }, true);
  window.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'acadus-panel-state') { shown = event.data.state; save(); }
  });
  window.acquireVsCodeApi = () => ({
    postMessage: (message) => api.postMessage(message),
    getState: () => page,
    setState: (value) => { page = value; save(); },
  });
})();`;
}

export function tikzHtml(o: TikzHtmlOptions): string {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(o.language ?? 'en')}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${tikzCsp(o.cspSource, o.nonce)}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(o.title)}</title>
<link rel="stylesheet" href="${o.assetBase}/editor.css" nonce="${o.nonce}">
</head>
<body>
<div id="root"></div>
<script nonce="${o.nonce}">${stateScript(o.state)}</script>
<script type="module" nonce="${o.nonce}" src="${o.assetBase}/editor.js"></script>
</body>
</html>`;
}
