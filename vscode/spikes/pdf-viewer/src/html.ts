import * as crypto from 'node:crypto';
import type * as vscode from 'vscode';

export function makeNonce(): string {
  return crypto.randomBytes(16).toString('base64');
}

/**
 * The Content Security Policy of the viewer.
 *
 * - `script-src 'nonce-...' 'wasm-unsafe-eval'`: only our bundle runs; pdf.js decodes JBIG2, JPEG 2000 and
 *   ICC profiles with WebAssembly. No `unsafe-eval`: pdf.js 6 does not compile functions at run time.
 * - `worker-src blob:`: the webview origin is not the resource origin, so the pdf.js worker is fetched as
 *   text and started from a blob URL.
 * - `connect-src ${cspSource} blob: data:`: the PDF, worker script, cmaps, fonts and wasm come from the
 *   extension's resource origin or the PDF's folder.
 * - `style-src ${cspSource} 'nonce-...'`: our stylesheet; pdf.js sets styles through the CSSOM, which
 *   this policy allows. There are no inline style attributes in the markup.
 */
export function csp(cspSource: string, nonce: string): string {
  return [
    "default-src 'none'",
    `img-src ${cspSource} data: blob:`,
    `style-src ${cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    'worker-src blob:',
    `connect-src ${cspSource} blob: data:`,
    `font-src ${cspSource} data: blob:`,
  ].join('; ');
}

const ICONS = {
  prev: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.1 10.4 8 5.5l4.9 4.9-.7.7L8 6.9l-4.2 4.2z"/></svg>',
  next: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.1 5.6 8 10.5l4.9-4.9.7.7L8 11.9 2.4 6.3z"/></svg>',
  minus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 7.5h12v1H2z"/></svg>',
  plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7.5 2h1v5.5H14v1H8.5V14h-1V8.5H2v-1h5.5z"/></svg>',
  target: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1v2.1A5 5 0 0 1 12.9 8H15v1h-2.1A5 5 0 0 1 9 12.9V15H8v-2.1A5 5 0 0 1 3.1 9H1V8h2.1A5 5 0 0 1 8 3.1V1zm0 3.1A3.9 3.9 0 1 0 8 12a3.9 3.9 0 0 0 0-7.9zM8 6.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z"/></svg>',
  follow: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h1v12H2zm3 1h9v1H5zm0 3h7v1H5zm0 3h9v1H5zm0 3h6v1H5z"/></svg>',
  build: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>',
};

export function viewerHtml(webview: vscode.Webview, extensionUri: vscode.Uri, nonce: string, title: string): string {
  const asset = (...p: string[]): string => {
    // vscode.Uri.joinPath is not imported here to keep this file free of runtime vscode imports.
    const base = webview.asWebviewUri(extensionUri).toString().replace(/\/$/, '');
    return [base, 'dist', 'webview', ...p].join('/');
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp(webview.cspSource, nonce)}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${asset('viewer.css')}">
</head>
<body>
<div id="toolbar" role="toolbar" aria-label="PDF viewer">
  <button id="prevPage" title="Previous page" aria-label="Previous page">${ICONS.prev}</button>
  <input id="pageInput" type="text" inputmode="numeric" value="1" aria-label="Page number">
  <span id="pageCount" aria-label="Page count">0</span>
  <button id="nextPage" title="Next page" aria-label="Next page">${ICONS.next}</button>
  <span class="sep"></span>
  <button id="zoomOut" title="Zoom out" aria-label="Zoom out">${ICONS.minus}</button>
  <select id="zoomSelect" aria-label="Zoom">
    <option value="width">Fit width</option>
    <option value="page">Fit page</option>
    <option value="25">25%</option><option value="50">50%</option><option value="75">75%</option>
    <option value="100">100%</option><option value="125">125%</option><option value="150">150%</option>
    <option value="200">200%</option><option value="300">300%</option><option value="400">400%</option>
  </select>
  <button id="zoomIn" title="Zoom in" aria-label="Zoom in">${ICONS.plus}</button>
  <span class="spacer"></span>
  <button id="syncBtn" title="Scroll to the cursor in the source (SyncTeX)" aria-label="Scroll to cursor">${ICONS.target}</button>
  <button id="followBtn" title="Follow the cursor" aria-label="Follow cursor" aria-pressed="false">${ICONS.follow}</button>
  <button id="compileBtn" title="Compile with latexmk" aria-label="Compile">${ICONS.build}</button>
</div>
<div id="viewer" tabindex="0" role="document" aria-label="PDF pages"><div id="pages"></div></div>
<div id="status" role="status"></div>
<div id="toast" role="status" aria-live="polite"></div>
<script type="module" nonce="${nonce}" src="${asset('viewer.js')}"></script>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
