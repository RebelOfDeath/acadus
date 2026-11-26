/** What the HTML page of a webview needs. */
export interface WebviewPage {
  /** The document title. */
  title: string;
  /** The webview's `cspSource`, for scripts, styles and fonts loaded from the extension. */
  cspSource: string;
  nonce: string;
  scriptUri: string;
  styleUri: string;
  /** Extra data for the page's script, as JSON in a data attribute of the root element. */
  data?: unknown;
}

/** A random value for the content security policy. */
export function createNonce(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet.charAt(b % alphabet.length)).join('');
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * The page of a webview. The content security policy allows the one script (by nonce), styles and fonts
 * from the extension's own folder, and nothing else: no inline scripts, no network.
 */
export function renderWebviewHtml(page: WebviewPage): string {
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${page.nonce}'`,
    `style-src ${page.cspSource} 'nonce-${page.nonce}'`,
    `font-src ${page.cspSource}`,
    `img-src ${page.cspSource} data:`,
  ].join('; ');
  const data =
    page.data === undefined ? '' : ` data-page="${escapeHtml(JSON.stringify(page.data))}"`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(page.title)}</title>
  <link rel="stylesheet" href="${escapeHtml(page.styleUri)}">
</head>
<body>
  <div id="root"${data}></div>
  <script nonce="${page.nonce}" src="${escapeHtml(page.scriptUri)}"></script>
</body>
</html>`;
}
