/** What the HTML of a webview page needs. Pure, so a test can check the page without the editor. */
export interface PageOptions {
  /** `webview.cspSource`. */
  cspSource: string;
  /** A fresh random value for each page. */
  nonce: string;
  /** `webview.asWebviewUri(...)` of the page's script and stylesheet. */
  scriptUri: string;
  styleUri: string;
  title: string;
}

/**
 * The page of a webview view. The policy allows nothing except the page's own script (by nonce), its
 * stylesheet and fonts, and images from the extension or inline data; there is no network access and no
 * inline script.
 */
export function pageHtml(options: PageOptions): string {
  const { cspSource, nonce, scriptUri, styleUri, title } = options;
  const policy = [
    "default-src 'none'",
    `style-src ${cspSource}`,
    `script-src 'nonce-${nonce}'`,
    `font-src ${cspSource}`,
    `img-src ${cspSource} data:`,
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${escapeAttribute(styleUri)}">
<title>${escapeText(title)}</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${escapeAttribute(scriptUri)}"></script>
</body>
</html>`;
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttribute(text: string): string {
  return escapeText(text).replace(/"/g, '&quot;');
}

/** A random value for a script nonce: 128 bits in base 64 without padding. */
export function makeNonce(random: (bytes: number) => Uint8Array): string {
  return Buffer.from(random(16)).toString('base64url');
}
