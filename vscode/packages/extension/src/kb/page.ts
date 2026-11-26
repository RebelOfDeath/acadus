import type { PageOptions } from '../views/html';

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttribute(text: string): string {
  return escapeText(text).replace(/"/g, '&quot;');
}

/** An origin the content security policy may name: `http(s)://host[:port]` and nothing else. */
export function isFrameOrigin(origin: string): boolean {
  return /^https?:\/\/[A-Za-z0-9.[\]:-]+$/.test(origin);
}

/**
 * The page of the knowledge base tab. It is the page of every Acadus webview, with one addition to the policy:
 * `frame-src` names the origin of the proxy, so the web UI of acadus-kb can load in the frame and no other address
 * can. While the tab is still starting there is no origin and the page may frame nothing.
 */
export function kbTabHtml(options: PageOptions & { frameOrigin: string | undefined }): string {
  const { cspSource, nonce, scriptUri, styleUri, title, frameOrigin } = options;
  if (frameOrigin !== undefined && !isFrameOrigin(frameOrigin)) {
    throw new Error(`Not an origin for the knowledge base frame: ${frameOrigin}`);
  }
  const policy = [
    "default-src 'none'",
    `style-src ${cspSource}`,
    `script-src 'nonce-${nonce}'`,
    `font-src ${cspSource}`,
    `img-src ${cspSource} data:`,
    `frame-src ${frameOrigin ?? "'none'"}`,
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
