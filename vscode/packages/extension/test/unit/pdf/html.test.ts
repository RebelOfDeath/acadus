import { describe, expect, it } from 'vitest';
import { csp, escapeHtml, makeNonce, viewerHtml } from '../../../src/pdf/html';

describe('content security policy', () => {
  const policy = csp('vscode-webview://x', 'NONCE');
  const directives: Record<string, string[]> = {};
  for (const d of policy.split('; ')) {
    const [name, ...values] = d.split(' ');
    directives[name ?? ''] = values;
  }

  it('starts from default-src none', () => {
    expect(directives['default-src']).toEqual(["'none'"]);
  });

  it('allows scripts only by nonce, plus wasm, and never eval or inline', () => {
    expect(directives['script-src']).toEqual(["'nonce-NONCE'", "'wasm-unsafe-eval'"]);
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain("'unsafe-eval'");
  });

  it('allows the worker from a blob only and styles by nonce or the resource origin', () => {
    expect(directives['worker-src']).toEqual(['blob:']);
    expect(directives['style-src']).toEqual(['vscode-webview://x', "'nonce-NONCE'"]);
    expect(directives['font-src']).toEqual(['vscode-webview://x']);
  });

  it('allows no network origin', () => {
    expect(policy).not.toMatch(/https?:/);
    expect(policy).not.toContain('*');
  });
});

describe('viewer html', () => {
  const html = viewerHtml({
    cspSource: 'S',
    assetBase: 'vscode-webview://r/media/webview/pdf',
    nonce: 'N',
    title: '<b>"x"</b>.pdf',
    language: 'de',
  });

  it('puts the nonce on every script and on the stylesheets', () => {
    expect(html).toContain(
      '<script type="module" nonce="N" src="vscode-webview://r/media/webview/pdf/viewer.js">',
    );
    expect(html).toContain(
      'id="vscode-codicon-stylesheet" href="vscode-webview://r/media/webview/pdf/codicons/codicon.css" nonce="N"',
    );
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it('has no inline style attribute and no inline script', () => {
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/<script(?![^>]*src=)/);
  });

  it('escapes the title and sets the language', () => {
    expect(html).toContain('<title>&#60;b&#62;&#34;x&#34;&#60;/b&#62;.pdf</title>');
    expect(html).toContain('<html lang="de">');
    expect(escapeHtml("a&b'c")).toBe('a&#38;b&#39;c');
  });

  it('has the landmarks the viewer needs', () => {
    for (const id of ['chrome', 'viewer', 'pages', 'overlay']) expect(html).toContain(`id="${id}"`);
    expect(html).toContain('aria-label="PDF pages"');
  });

  it('makes a fresh nonce each time', () => {
    expect(makeNonce()).not.toBe(makeNonce());
    expect(makeNonce()).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});
