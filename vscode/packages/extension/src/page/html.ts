/** What the pages of the visual editors have in common. No `vscode` import, so tests serve what the extension serves. */

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface EditorPageOptions {
  csp: string;
  /** Webview URI of the page's folder in `media/webview`, without a trailing slash. */
  assetBase: string;
  nonce: string;
  title: string;
  /** What the editor needs to open the same thing again after the window reloads. */
  state: object;
  /** The page takes typing in editable elements that keep an undo history of their own. */
  ownRichText?: boolean;
  language?: string;
  /** Webview URI of a folder with the pdf.js worker and decoders, when the page's own folder has none. */
  pdfBase?: string;
}

/**
 * Runs before the page's module. The page may only keep its own view state, so this wraps the editor API to
 * keep, next to it, what the panel shows, and follows the host when that changes. It also tells the host whether
 * something that takes typing has the focus (`textFocus`), for the keys that mean something else there.
 */
function stateScript(state: object, ownRichText: boolean): string {
  // `<` cannot end the script element from inside a string.
  const initial = JSON.stringify(state).replaceAll('<', '\\u003c');
  return `(() => {
  const api = acquireVsCodeApi();
  let shown = ${initial};
  let page = (api.getState() || {}).page;
  const save = () => api.setState({ ...shown, page });
  save();
  const typing = (field) => !!field && (field.isContentEditable || field.tagName === 'TEXTAREA' ||
    (field.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes(field.type)));
  // A webview cancels the browser's undo, and the editor's own keys are bound to nothing for this editor,
  // so undo and redo of typing in a field are done here.
  window.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && key !== 'y')) return;
    const field = event.composedPath()[0];
    if (!typing(field)${ownRichText ? ' || field.isContentEditable' : ''}) return;
    event.preventDefault();
    document.execCommand(key === 'y' || event.shiftKey ? 'redo' : 'undo');
  }, true);${
    ownRichText
      ? `
  let field = false;
  const tell = (now) => {
    if (now !== field) api.postMessage({ type: 'notify', name: 'textFocus', payload: { field: (field = now) } });
  };
  window.addEventListener('focusin', (event) => tell(typing(event.composedPath()[0])));
  window.addEventListener('focusout', (event) => tell(typing(event.relatedTarget)));`
      : ''
  }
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

/** The document of a page that is built as `editor.js` (an ES module) and `editor.css`. */
export function editorPageHtml(o: EditorPageOptions): string {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(o.language ?? 'en')}"${o.pdfBase ? ` data-pdf-base="${escapeHtml(o.pdfBase)}"` : ''}>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${o.csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(o.title)}</title>
<link rel="stylesheet" href="${o.assetBase}/editor.css" nonce="${o.nonce}">
</head>
<body>
<div id="root"></div>
<script nonce="${o.nonce}">${stateScript(o.state, o.ownRichText ?? false)}</script>
<script type="module" nonce="${o.nonce}" src="${o.assetBase}/editor.js"></script>
</body>
</html>`;
}
