import { describe, expect, it } from 'vitest';
import type { ReviewRequest, ReviewResult } from '@acadus/core';
import type { ReviewHostMessage } from '@acadus/webview-ui/src/review/protocol';
import { ReviewController } from '../../../src/review/ReviewController';
import { createNonce, renderWebviewHtml } from '../../../src/review/webviewHtml';

const request: ReviewRequest = {
  title: 'Acadus: Review Changes',
  summary: 'Two files changed on Overleaf.',
  files: [
    { path: 'main.tex', current: 'a\nb\nc\nd\ne\nf\n', incoming: 'A\nb\nc\nd\ne\nF\n' },
    { path: 'notes.txt', current: 'old\n', incoming: null },
  ],
};

function setup(options: { readOnly?: boolean } = {}) {
  const posted: ReviewHostMessage[] = [];
  const finished: (ReviewResult | undefined)[] = [];
  const layouts: string[] = [];
  const controller = new ReviewController(request, {
    readOnly: options.readOnly ?? false,
    layout: 'side-by-side',
    onLayout: (layout) => layouts.push(layout),
    post: (message) => posted.push(message),
    onFinish: (result) => finished.push(result),
  });
  return { controller, posted, finished, layouts };
}

describe('ReviewController', () => {
  it('answers ready with the files, the labels and the empty choices', () => {
    const { controller, posted } = setup();
    controller.handle({ type: 'ready' });
    const message = posted[0];
    expect(message?.type).toBe('init');
    if (message?.type !== 'init') return;
    expect(message.init).toMatchObject({
      title: 'Acadus: Review Changes',
      summary: 'Two files changed on Overleaf.',
      applyLabel: 'Apply Selected Changes',
      discardLabel: 'Discard',
      readOnly: false,
      layout: 'side-by-side',
      selectedFile: 0,
    });
    expect(message.init.files.map((f) => [f.prefix, f.path])).toEqual([
      ['[~]', 'main.tex'],
      ['[-]', 'notes.txt'],
    ]);
    expect(message.init.state).toEqual([
      { hunks: [false, false], whole: false },
      { hunks: [], whole: false },
    ]);
  });

  it('uses the labels of the request', () => {
    const posted: ReviewHostMessage[] = [];
    const controller = new ReviewController(
      { ...request, applyLabel: 'Migrate', discardLabel: 'Keep mine' },
      { readOnly: false, layout: 'inline', post: (m) => posted.push(m), onFinish: () => {} },
    );
    controller.handle({ type: 'ready' });
    expect(posted[0]).toMatchObject({
      init: { applyLabel: 'Migrate', discardLabel: 'Keep mine', layout: 'inline' },
    });
  });

  it('applies the state that comes with the apply message and finishes once', () => {
    const { controller, finished } = setup();
    controller.handle({
      type: 'apply',
      state: [
        { hunks: [false, true], whole: false },
        { hunks: [], whole: true },
      ],
    });
    controller.handle({ type: 'discard' });
    controller.handle({ type: 'apply', state: [] });
    expect(finished).toHaveLength(1);
    expect(finished[0]?.files.map((f) => f.content)).toEqual(['a\nb\nc\nd\ne\nF\n', null]);
    expect(controller.isFinished).toBe(true);
  });

  it('keeps the choices mirrored from state messages when apply comes from the title bar', () => {
    const { controller, finished } = setup();
    controller.handle({
      type: 'state',
      state: [
        { hunks: [true, true], whole: false },
        { hunks: [], whole: false },
      ],
    });
    controller.apply();
    expect(finished[0]?.files[0]?.content).toBe('A\nb\nc\nd\ne\nF\n');
    // Not accepting the deletion keeps the file.
    expect(finished[0]?.files[1]?.content).toBe('old\n');
  });

  it('resolves undefined on discard', () => {
    const { controller, finished } = setup();
    controller.handle({ type: 'discard' });
    expect(finished).toEqual([undefined]);
  });

  it('treats apply in a read-only review as a close', () => {
    const { controller, finished } = setup({ readOnly: true });
    controller.apply();
    expect(finished).toEqual([undefined]);
  });

  it('restores the selected file and the layout when the webview asks again', () => {
    const { controller, posted, layouts } = setup();
    controller.handle({ type: 'select', file: 1 });
    controller.handle({ type: 'select', file: 9 });
    controller.handle({ type: 'layout', layout: 'inline' });
    controller.handle({ type: 'layout', layout: 'sideways' as never });
    controller.handle({ type: 'ready' });
    expect(posted[0]).toMatchObject({ init: { selectedFile: 1, layout: 'inline' } });
    expect(layouts).toEqual(['inline']);
  });

  it('answers expand requests and ignores ones that do not fit', () => {
    const { controller, posted } = setup();
    controller.handle({ type: 'expandChange', file: 0, hunk: 1 });
    controller.handle({ type: 'expandChange', file: 0, hunk: 7 });
    controller.handle({ type: 'expand', file: 0, currentStart: 2, incomingStart: 2, count: 4 });
    controller.handle({ type: 'expand', file: 0, currentStart: 2, incomingStart: 2, count: 40 });
    controller.handle({ type: 'expandWhole', file: 1 });
    controller.handle({ type: 'expandWhole', file: 0 });
    expect(posted.map((m) => m.type)).toEqual(['expandedChange', 'expanded', 'expandedWhole']);
    expect(posted[1]).toMatchObject({ currentStart: 2, remaining: 0 });
  });

  it('forwards commands until the review is finished', () => {
    const { controller, posted } = setup();
    controller.command('nextHunk');
    controller.discard();
    controller.command('toggleLayout');
    expect(posted).toEqual([{ type: 'command', command: 'nextHunk' }]);
  });

  it('ignores messages after it finished', () => {
    const { controller, posted } = setup();
    controller.discard();
    controller.handle({ type: 'ready' });
    expect(posted).toEqual([]);
  });
});

describe('renderWebviewHtml', () => {
  const page = {
    title: 'Review <x>',
    cspSource: 'https://file+.vscode-resource.vscode-cdn.net',
    nonce: 'abc123',
    scriptUri: 'https://x/review.js',
    styleUri: 'https://x/review.css',
  };

  it('allows one script by nonce and nothing from the network', () => {
    const html = renderWebviewHtml(page);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'nonce-abc123'");
    expect(html).not.toContain('unsafe-inline');
    expect(html).not.toContain('unsafe-eval');
    expect(html).toContain('<script nonce="abc123" src="https://x/review.js">');
  });

  it('escapes the title and the page data', () => {
    const html = renderWebviewHtml({ ...page, data: { text: '"quoted" <b>' } });
    expect(html).toContain('<title>Review &lt;x&gt;</title>');
    const attribute = /data-page="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(attribute).not.toContain('<');
    expect(attribute).not.toContain('"');
    const decoded = attribute
      .replaceAll('&quot;', '"')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&');
    expect(JSON.parse(decoded)).toEqual({ text: '"quoted" <b>' });
  });

  it('creates different nonces of the expected shape', () => {
    const a = createNonce();
    const b = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(a).not.toBe(b);
  });
});
