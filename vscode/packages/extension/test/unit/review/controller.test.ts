import { describe, expect, it } from 'vitest';
import type { ReviewRequest, ReviewResult } from '@acadus/core';
import { ReviewController } from '../../../src/review/ReviewController';
import { fakeWebview, quietEnvironment } from '../fakeWebview';

const request: ReviewRequest = {
  title: 'Acadus: Review Changes',
  summary: 'Two files changed on Overleaf.',
  files: [
    { path: 'main.tex', current: 'a\nb\nc\nd\ne\nf\n', incoming: 'A\nb\nc\nd\ne\nF\n' },
    { path: 'notes.txt', current: 'old\n', incoming: null },
  ],
};

function setup(
  options: { readOnly?: boolean; request?: ReviewRequest; layout?: 'inline' | 'side-by-side' } = {},
) {
  const page = fakeWebview();
  const finished: (ReviewResult | undefined)[] = [];
  const layouts: string[] = [];
  const controller = new ReviewController(
    page.webview,
    quietEnvironment,
    options.request ?? request,
    {
      readOnly: options.readOnly ?? false,
      layout: options.layout ?? 'side-by-side',
      onLayout: (layout) => layouts.push(layout),
      onFinish: (result) => finished.push(result),
    },
  ).start();
  return { controller, page, finished, layouts };
}

interface InitData {
  files: { prefix: string; path: string }[];
  state: unknown;
  [key: string]: unknown;
}

const init = (page: ReturnType<typeof fakeWebview>): InitData | undefined =>
  (page.events('init').at(-1) as { payload?: InitData } | undefined)?.payload;

describe('ReviewController', () => {
  it('answers ready with the files, the labels and the empty choices', async () => {
    const { page } = setup();
    page.notify('ready');
    await page.flush();
    const data = init(page);
    expect(data).toMatchObject({
      title: 'Acadus: Review Changes',
      summary: 'Two files changed on Overleaf.',
      applyLabel: 'Apply Selected Changes',
      discardLabel: 'Discard',
      readOnly: false,
      layout: 'side-by-side',
      selectedFile: 0,
    });
    expect(data?.files.map((f) => [f.prefix, f.path])).toEqual([
      ['[~]', 'main.tex'],
      ['[-]', 'notes.txt'],
    ]);
    expect(data?.state).toEqual([
      { hunks: [false, false], whole: false },
      { hunks: [], whole: false },
    ]);
  });

  it('uses the labels of the request', async () => {
    const { page } = setup({
      request: { ...request, applyLabel: 'Migrate', discardLabel: 'Keep mine' },
      layout: 'inline',
    });
    page.notify('ready');
    await page.flush();
    expect(init(page)).toMatchObject({
      applyLabel: 'Migrate',
      discardLabel: 'Keep mine',
      layout: 'inline',
    });
  });

  it('applies the state that comes with the apply message and finishes once', () => {
    const { page, finished, controller } = setup();
    page.notify('apply', {
      state: [
        { hunks: [false, true], whole: false },
        { hunks: [], whole: true },
      ],
    });
    page.notify('discard');
    page.notify('apply', { state: [] });
    expect(finished).toHaveLength(1);
    expect(finished[0]?.files.map((f) => f.content)).toEqual(['a\nb\nc\nd\ne\nF\n', null]);
    expect(controller.isFinished).toBe(true);
  });

  it('keeps the choices mirrored from state messages when apply comes from the title bar', () => {
    const { page, finished, controller } = setup();
    page.notify('state', {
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
    const { page, finished } = setup();
    page.notify('discard');
    expect(finished).toEqual([undefined]);
  });

  it('treats apply in a read-only review as a close', () => {
    const { controller, finished } = setup({ readOnly: true });
    controller.apply();
    expect(finished).toEqual([undefined]);
  });

  it('restores the selected file and the layout when the page asks again', async () => {
    const { page, layouts } = setup();
    page.notify('select', { file: 1 });
    page.notify('select', { file: 9 });
    page.notify('layout', { layout: 'inline' });
    page.notify('layout', { layout: 'sideways' });
    page.notify('ready');
    await page.flush();
    expect(init(page)).toMatchObject({ selectedFile: 1, layout: 'inline' });
    expect(layouts).toEqual(['inline']);
  });

  it('answers expand requests and refuses ranges that do not fit with an empty answer', async () => {
    const { page } = setup();
    const change = await page.request('expandChange', { file: 0, hunk: 1 });
    expect(change).toMatchObject({
      ok: true,
      result: { current: [{ t: 'f' }], incoming: [{ t: 'F' }] },
    });
    expect((await page.request('expandChange', { file: 0, hunk: 7 }))['result']).toBeUndefined();
    expect(
      await page.request('expand', { file: 0, currentStart: 2, incomingStart: 2, count: 4 }),
    ).toMatchObject({
      ok: true,
      result: { remaining: 0 },
    });
    expect(
      (await page.request('expand', { file: 0, currentStart: 2, incomingStart: 2, count: 40 }))[
        'result'
      ],
    ).toBeUndefined();
    expect(await page.request('expandWhole', { file: 1 })).toMatchObject({
      ok: true,
      result: { more: 0 },
    });
    expect((await page.request('expandWhole', { file: 0 }))['result']).toBeUndefined();
  });

  it('pushes commands from the title bar to the page until the review is finished', async () => {
    const { page, controller } = setup();
    controller.command('nextHunk');
    controller.discard();
    controller.command('toggleLayout');
    await page.flush();
    expect(page.events('command').map((e) => e['payload'])).toEqual([{ command: 'nextHunk' }]);
  });

  it('ignores a state message after it finished', () => {
    const { page, controller, finished } = setup();
    controller.discard();
    page.notify('state', {
      state: [
        { hunks: [true, true], whole: false },
        { hunks: [], whole: true },
      ],
    });
    controller.apply();
    expect(finished).toEqual([undefined]);
  });
});
