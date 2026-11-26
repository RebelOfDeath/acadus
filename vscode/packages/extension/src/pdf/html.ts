import { randomBytes } from 'node:crypto';

export function makeNonce(): string {
  return randomBytes(16).toString('base64');
}

/**
 * The Content Security Policy of the viewer.
 *
 * - `script-src 'nonce-...' 'wasm-unsafe-eval'`: only our bundle runs; pdf.js decodes JBIG2, JPEG 2000 and
 *   ICC profiles with WebAssembly. No `unsafe-eval`: pdf.js 6 does not compile functions at run time.
 * - `worker-src blob:`: the webview origin is not the resource origin, so the pdf.js worker is fetched as
 *   text and started from a blob URL.
 * - `connect-src ${cspSource} blob: data:`: the PDF, the worker script and the wasm files come from the
 *   extension's resource origin or the PDF's folder.
 * - `style-src ${cspSource} 'nonce-...'`: our stylesheet and the codicon stylesheet (which the UI kit's icon
 *   element loads into each shadow root with the same nonce). pdf.js and the components set styles through
 *   the CSSOM, which this policy allows. There are no inline style attributes in the markup.
 * - `font-src ${cspSource}`: the codicon font.
 */
export function csp(cspSource: string, nonce: string): string {
  return [
    "default-src 'none'",
    `img-src ${cspSource} data: blob:`,
    `style-src ${cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    'worker-src blob:',
    `connect-src ${cspSource} blob: data:`,
    `font-src ${cspSource}`,
  ].join('; ');
}

export interface ViewerHtmlOptions {
  /** `webview.cspSource`. */
  cspSource: string;
  /** Webview URI of `media/webview/pdf`, without a trailing slash. */
  assetBase: string;
  nonce: string;
  title: string;
  /** `vscode.env.language`, for the `lang` attribute. */
  language?: string;
}

export function viewerHtml(o: ViewerHtmlOptions): string {
  const asset = (name: string): string => `${o.assetBase}/${name}`;
  return `<!DOCTYPE html>
<html lang="${escapeHtml(o.language ?? 'en')}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp(o.cspSource, o.nonce)}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(o.title)}</title>
<link rel="stylesheet" id="vscode-codicon-stylesheet" href="${asset('codicons/codicon.css')}" nonce="${o.nonce}">
<link rel="stylesheet" href="${asset('viewer.css')}" nonce="${o.nonce}">
</head>
<body>
<div id="chrome"></div>
<div id="main">
  <div id="viewer" tabindex="0" role="document" aria-label="PDF pages"><div id="pages"></div></div>
  <div id="overlay"></div>
</div>
<script type="module" nonce="${o.nonce}" src="${asset('viewer.js')}"></script>
</body>
</html>`;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
