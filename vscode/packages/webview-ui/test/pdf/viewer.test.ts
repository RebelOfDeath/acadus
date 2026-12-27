import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CSS_UNITS, PAD, GAP } from '../../src/pdf/model/layout';
import { PdfViewer } from '../../src/pdf/PdfViewer';
import {
  FakeCancelled,
  fakeDoc,
  fakePdfjs,
  makeDom,
  setTextItemCount,
  settle,
  type Harness,
} from './fakePdfjs';

const MB = 1024 * 1024;
const LETTER = { w: 612, h: 792 };
const pagesOf = (n: number, spec = LETTER) => Array.from({ length: n }, () => ({ ...spec }));

let h: Harness;
let viewer: PdfViewer | undefined;

function make(
  opts: { cacheBytes?: number; textLayer?: boolean } = {},
  size: [number, number] = [800, 600],
): PdfViewer {
  h = makeDom(size[0], size[1]);
  viewer = new PdfViewer(h.viewer, h.pages, fakePdfjs, h.events, {
    cacheBytes: 96 * MB,
    textLayer: false,
    ...opts,
  });
  return viewer;
}

beforeEach(() => {
  setTextItemCount(0);
});
afterEach(() => {
  viewer?.dispose();
  viewer = undefined;
});

const pageTop = (n: number, scale: number): number =>
  PAD + (n - 1) * (LETTER.h * scale * CSS_UNITS + GAP);

describe('lazy virtualised rendering', () => {
  it('creates one placeholder per page but renders only a window around the viewport', async () => {
    const v = make();
    const doc = fakeDoc(pagesOf(300));
    v.setDocument(doc, { wPt: 612, hPt: 792 }, false, 1, { zoom: 1, page: 1, fraction: 0 });
    await settle();
    expect(h.pages.children).toHaveLength(300);
    expect(v.canvasCount).toBeGreaterThan(0);
    expect(v.canvasCount).toBeLessThanOrEqual(5);
    expect(Math.max(...doc.rendered)).toBeLessThanOrEqual(5);
  });

  it('renders around the new position after a long scroll and does not keep growing', async () => {
    const v = make({ cacheBytes: 8 * MB });
    const doc = fakeDoc(pagesOf(300));
    v.setDocument(doc, { wPt: 612, hPt: 792 }, false, 1, { zoom: 1, page: 1, fraction: 0 });
    await settle();
    for (const page of [40, 120, 250]) {
      h.viewer.scrollTop = pageTop(page, 1);
      h.viewer.dispatchEvent(new Event('scroll'));
      await settle();
    }
    expect(doc.rendered).toContain(250);
    expect(v.canvasCount).toBeLessThanOrEqual(6);
    expect(h.pages.querySelectorAll('canvas').length).toBe(v.canvasCount);
  });

  it('keeps the canvas bytes within the budget by releasing the farthest pages outside the window', async () => {
    const budget = 6 * MB;
    const v = make({ cacheBytes: budget });
    const doc = fakeDoc(pagesOf(60));
    v.setDocument(doc, { wPt: 612, hPt: 792 }, false, 1, { zoom: 1, page: 1, fraction: 0 });
    await settle();
    // Scroll through the document a page at a time, as a reader would.
    for (let p = 1; p <= 60; p += 2) {
      h.viewer.scrollTop = pageTop(p, 1);
      h.viewer.dispatchEvent(new Event('scroll'));
      await settle(20);
    }
    const onePage =
      Math.floor(612 * CSS_UNITS) *
      Math.floor(792 * CSS_UNITS) *
      4 *
      (window.devicePixelRatio || 1) ** 2;
    // The render window holds a few pages that may not be released, so the bound is the budget plus that window.
    expect(v.cacheBytesInUse).toBeLessThanOrEqual(budget + 5 * onePage);
    expect(v.canvasCount).toBeLessThan(15);
  });

  it('lays out pages of different sizes once their size is known', async () => {
    const v = make();
    const specs = [
      { w: 612, h: 792 },
      { w: 300, h: 400 },
      { w: 612, h: 792 },
    ];
    v.setDocument(fakeDoc(specs), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 1,
      fraction: 0,
    });
    await settle(120);
    const second = h.pages.children[1] as HTMLElement;
    expect(parseFloat(second.style.height)).toBeCloseTo(400 * CSS_UNITS, 3);
  });

  it('reports the first paint once', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(5)), { wPt: 612, hPt: 792 }, false, 7, undefined);
    await settle();
    expect(h.events.firstPaint).toHaveBeenCalledTimes(1);
    expect(h.events.firstPaint).toHaveBeenCalledWith({ reload: false, version: 7 });
  });
});

describe('zoom and navigation', () => {
  it('fits the width by default', async () => {
    const v = make({}, [816, 600]);
    v.setDocument(fakeDoc(pagesOf(3)), { wPt: 612, hPt: 792 }, false, 1, undefined);
    await settle();
    expect(v.zoom).toBe('width');
    expect(v.currentScale).toBeCloseTo((816 - 2 * PAD) / (612 * CSS_UNITS), 6);
  });

  it('keeps the centre of the view when zooming', async () => {
    const v = make({}, [800, 600]);
    v.setDocument(fakeDoc(pagesOf(30)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 10,
      fraction: 0.3,
    });
    await settle();
    const before = v.currentPage();
    v.setZoom(2);
    await settle();
    expect(v.currentScale).toBe(2);
    expect(v.currentPage()).toBe(before);
    v.zoomStep(-1);
    expect(v.currentScale).toBeCloseTo(1.9, 6);
  });

  it('steps by 10 percent from 100 percent to 150 percent in five clicks and stops at 25 and 400', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(3)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 1,
      fraction: 0,
    });
    for (let i = 0; i < 5; i++) v.zoomStep(1);
    expect(Math.round(v.currentScale * 100)).toBe(150);
    for (let i = 0; i < 60; i++) v.zoomStep(-1);
    expect(v.currentScale).toBe(0.25);
    for (let i = 0; i < 60; i++) v.zoomStep(1);
    expect(v.currentScale).toBe(4);
  });

  it('goes to a page and clamps out-of-range page numbers', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(20)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 1,
      fraction: 0,
    });
    v.scrollToPage(8);
    expect(v.currentPage()).toBe(8);
    v.scrollToPage(999);
    expect(v.currentPage()).toBe(20);
    v.scrollToPage(-4);
    expect(v.currentPage()).toBe(1);
  });

  it('reports page and zoom to the toolbar', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(20)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 1,
      fraction: 0,
    });
    v.scrollToPage(5);
    h.viewer.dispatchEvent(new Event('scroll'));
    await settle();
    const last = h.events.ui.mock.calls.at(-1)?.[0] as { page: number; pages: number };
    expect(last).toMatchObject({ page: 5, pages: 20 });
  });
});

describe('state restore (getState and setState)', () => {
  it('restores page, fraction and zoom on a first load', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(30)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1.5,
      page: 12,
      fraction: 0.4,
    });
    await settle();
    const s = v.getViewState('/p/main.pdf');
    expect(s).toMatchObject({ zoom: 1.5, page: 12, pdf: '/p/main.pdf' });
    expect(s.fraction).toBeCloseTo(0.4, 2);
  });

  it('keeps a fit mode as a mode, not as the scale it produced', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(30)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 'page',
      page: 3,
      fraction: 0,
    });
    expect(v.getViewState().zoom).toBe('page');
  });

  it('clamps a restored page into a document that got shorter', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(5)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 99,
      fraction: 0.9,
    });
    expect(v.getViewState().page).toBeLessThanOrEqual(5);
  });

  it('saves the position 120 ms after the last scroll, not on every scroll event', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(30)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 1,
      fraction: 0,
    });
    await settle();
    h.events.persist.mockClear();
    for (let i = 1; i <= 10; i++) {
      h.viewer.scrollTop = i * 100;
      h.viewer.dispatchEvent(new Event('scroll'));
    }
    expect(h.events.persist).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 200));
    expect(h.events.persist).toHaveBeenCalledTimes(1);
  });

  it('opens at the top when there is nothing to restore', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(30)), { wPt: 612, hPt: 792 }, false, 1, undefined);
    expect(v.scrollTop).toBe(0);
    expect(v.getViewState().page).toBe(1);
  });
});

describe('reload without flicker', () => {
  it('keeps scroll position and zoom, and leaves the old pixels until the page is repainted', async () => {
    const v = make();
    const first = fakeDoc(pagesOf(40));
    v.setDocument(first, { wPt: 612, hPt: 792 }, false, 1, { zoom: 1.25, page: 20, fraction: 0.5 });
    await settle();
    const topBefore = v.scrollTop;
    const canvasesBefore = v.canvasCount;
    expect(canvasesBefore).toBeGreaterThan(0);
    const second = fakeDoc(pagesOf(40));
    v.setDocument(second, { wPt: 612, hPt: 792 }, true, 2);
    // Straight after the swap the visible pages still show the old canvases.
    expect(v.canvasCount).toBeGreaterThan(0);
    expect(v.scrollTop).toBeCloseTo(topBefore, 3);
    expect(v.currentScale).toBe(1.25);
    expect(first.destroyed).toBe(true);
    await settle(100);
    expect(second.rendered.length).toBeGreaterThan(0);
    expect(v.currentScale).toBe(1.25);
    expect(v.scrollTop).toBeCloseTo(topBefore, 3);
    expect(h.events.reloaded).toHaveBeenCalledTimes(1);
    const report = h.events.reloaded.mock.calls[0]?.[0] as {
      blankFrames: number;
      zoomBefore: number;
      zoomAfter: number;
    };
    expect(report.blankFrames).toBe(0);
    expect(report.zoomAfter).toBe(report.zoomBefore);
  });

  it('survives a reload to a document with fewer pages, keeping the nearest position', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(40)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 35,
      fraction: 0,
    });
    await settle();
    v.setDocument(fakeDoc(pagesOf(10)), { wPt: 612, hPt: 792 }, true, 2);
    await settle();
    expect(h.pages.children).toHaveLength(10);
    expect(v.currentPage()).toBeLessThanOrEqual(10);
  });

  it('survives a reload to a document with more pages', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(5)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 3,
      fraction: 0,
    });
    await settle();
    v.setDocument(fakeDoc(pagesOf(25)), { wPt: 612, hPt: 792 }, true, 2);
    await settle();
    expect(h.pages.children).toHaveLength(25);
    expect(v.currentPage()).toBe(3);
  });

  it('drops canvases of the old document that are off screen', async () => {
    const v = make({ cacheBytes: 200 * MB });
    v.setDocument(fakeDoc(pagesOf(30)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 1,
      fraction: 0,
    });
    await settle();
    h.viewer.scrollTop = pageTop(25, 1);
    h.viewer.dispatchEvent(new Event('scroll'));
    await settle();
    v.setDocument(fakeDoc(pagesOf(30)), { wPt: 612, hPt: 792 }, true, 2);
    const near = [...h.pages.children]
      .map((c, i) => ({ i, has: c.querySelector('canvas') !== null }))
      .filter((x) => x.has);
    expect(near.every((x) => x.i >= 20)).toBe(true);
  });
});

describe('render failures', () => {
  it('reports a document that needs character maps or standard fonts once', async () => {
    const v = make();
    const err = new Error(
      'The CMap "baseUrl" parameter must be specified, ensure that the "cMapUrl" and "cMapPacked" API parameters are provided.',
    );
    v.setDocument(
      fakeDoc(pagesOf(5), { failRender: () => err }),
      { wPt: 612, hPt: 792 },
      false,
      1,
      undefined,
    );
    await settle();
    expect(h.events.needsData).toHaveBeenCalledTimes(1);
    expect(h.events.error).not.toHaveBeenCalled();
  });

  it('reports any other render error as an error and keeps going', async () => {
    const v = make();
    const doc = fakeDoc(pagesOf(5), {
      failRender: (n) => (n === 1 ? new Error('boom') : undefined),
    });
    v.setDocument(doc, { wPt: 612, hPt: 792 }, false, 1, undefined);
    await settle();
    expect(h.events.error).toHaveBeenCalledWith('render page 1: boom');
    expect(doc.rendered.length).toBeGreaterThan(0);
  });

  it('treats a cancelled render as nothing', async () => {
    const v = make();
    v.setDocument(
      fakeDoc(pagesOf(3), { failRender: () => new FakeCancelled('cancelled') }),
      { wPt: 612, hPt: 792 },
      false,
      1,
      undefined,
    );
    await settle();
    expect(h.events.error).not.toHaveBeenCalled();
    expect(v.canvasCount).toBe(0);
  });
});

describe('forward SyncTeX display', () => {
  it('scrolls so the line is a third from the top and draws a band that is removed again', async () => {
    const v = make({}, [800, 600]);
    v.setDocument(fakeDoc(pagesOf(5)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 1,
      fraction: 0,
    });
    await settle();
    v.forward(2, 100, 400, 10, 50, true);
    const placeTop = pageTop(2, 1);
    const yCss = (400 / 792) * 792 * CSS_UNITS;
    expect(v.scrollTop).toBeCloseTo(placeTop + yCss - 200, 3);
    const band = h.pages.children[1]?.querySelector('.sync-hl') as HTMLElement | null;
    expect(band).not.toBeNull();
    expect(parseFloat(band?.style.width ?? '0')).toBeCloseTo(50 * CSS_UNITS, 3);
    v.forward(2, 100, 500, 10, undefined, true);
    expect(h.pages.children[1]?.querySelectorAll('.sync-hl')).toHaveLength(1);
  });

  it('marks each line of a wrapped source line with the box of that line, also on the next page', async () => {
    const v = make({}, [800, 600]);
    v.setDocument(fakeDoc(pagesOf(3)), { wPt: 612, hPt: 792 }, false, 1, {
      zoom: 1,
      page: 1,
      fraction: 0,
    });
    await settle();
    v.forward(1, 148, 700, 9, 229, true, [
      { page: 1, x: 72, y: 702, w: 229, h: 9 },
      { page: 1, x: 72, y: 714, w: 229, h: 9 },
      { page: 2, x: 72, y: 80, w: 229, h: 9 },
      { page: 9, x: 72, y: 80, w: 229, h: 9 },
    ]);
    const bands = (n: number): HTMLElement[] => [
      ...(h.pages.children[n - 1]?.querySelectorAll<HTMLElement>('.sync-hl') ?? []),
    ];
    expect(bands(1)).toHaveLength(2);
    expect(bands(2)).toHaveLength(1);
    for (const band of [...bands(1), ...bands(2)]) {
      expect(parseFloat(band.style.left)).toBeCloseTo(72 * CSS_UNITS, 3);
      expect(parseFloat(band.style.width)).toBeCloseTo(229 * CSS_UNITS, 3);
    }
    v.forward(1, 148, 700, 9, 229, true, [{ page: 1, x: 72, y: 702, w: 229, h: 9 }]);
    expect(h.pages.querySelectorAll('.sync-hl')).toHaveLength(1);
  });

  it('draws no band when asked not to, and ignores a page that does not exist', async () => {
    const v = make();
    v.setDocument(fakeDoc(pagesOf(3)), { wPt: 612, hPt: 792 }, false, 1, undefined);
    await settle();
    v.forward(1, 10, 100, 10, undefined, false);
    expect(h.pages.querySelector('.sync-hl')).toBeNull();
    const top = v.scrollTop;
    v.forward(9, 10, 100, 10, undefined, true);
    expect(v.scrollTop).toBe(top);
  });
});

describe('inverse sync targets', () => {
  it('finds the page and its size under an event target', async () => {
    const v = make();
    v.setDocument(
      fakeDoc([
        { w: 612, h: 792 },
        { w: 300, h: 400 },
      ]),
      { wPt: 612, hPt: 792 },
      false,
      1,
      undefined,
    );
    await settle(120);
    const el = h.pages.children[1] as HTMLElement;
    const inner = document.createElement('span');
    el.appendChild(inner);
    expect(v.pageAt(inner)).toMatchObject({ n: 2, wPt: 300, hPt: 400 });
    expect(v.pageAt(document.body)).toBeUndefined();
    expect(v.pageAt(null)).toBeUndefined();
  });
});

describe('find in the PDF', () => {
  it('counts matches page by page, selects the first and wraps around', async () => {
    const v = make({ textLayer: true });
    setTextItemCount(2);
    const specs = [
      { ...LETTER, text: ['Mean accuracy is', 'high'] },
      { ...LETTER, text: ['nothing', 'here'] },
      { ...LETTER, text: ['accuracy', 'accuracy again'] },
    ];
    v.setDocument(fakeDoc(specs), { wPt: 612, hPt: 792 }, false, 1, undefined);
    await settle();
    v.find('accuracy', false);
    await settle(80);
    const last = h.events.ui.mock.calls.at(-1)?.[0] as {
      find: { count: number; current: number | undefined; searching: boolean };
    };
    expect(last.find).toMatchObject({ count: 3, current: 0, searching: false });
    v.findNext(1);
    v.findNext(1);
    v.findNext(1);
    const wrapped = h.events.ui.mock.calls.at(-1)?.[0] as { find: { current: number } };
    expect(wrapped.find.current).toBe(0);
    v.findNext(-1);
    expect((h.events.ui.mock.calls.at(-1)?.[0] as { find: { current: number } }).find.current).toBe(
      2,
    );
  });

  it('marks the text items of matches on rendered pages, and the current one', async () => {
    const v = make({ textLayer: true });
    setTextItemCount(2);
    v.setDocument(
      fakeDoc([{ ...LETTER, text: ['alpha', 'beta alpha'] }]),
      { wPt: 612, hPt: 792 },
      false,
      1,
      undefined,
    );
    await settle();
    v.find('alpha', false);
    await settle(80);
    const spans = [...h.pages.querySelectorAll('.textLayer span')];
    expect(spans.filter((s) => s.classList.contains('find-hit'))).toHaveLength(2);
    expect(spans.filter((s) => s.classList.contains('find-current'))).toHaveLength(1);
    v.clearFind();
    expect(h.pages.querySelectorAll('.find-hit')).toHaveLength(0);
  });

  it('answers no results for a query that is not there, and for a blank query', async () => {
    const v = make({ textLayer: true });
    setTextItemCount(1);
    v.setDocument(
      fakeDoc([{ ...LETTER, text: ['alpha'] }]),
      { wPt: 612, hPt: 792 },
      false,
      1,
      undefined,
    );
    await settle();
    v.find('zzz', false);
    await settle(60);
    expect((h.events.ui.mock.calls.at(-1)?.[0] as { find: { count: number } }).find.count).toBe(0);
    v.find('   ', false);
    await settle(20);
    const f = (
      h.events.ui.mock.calls.at(-1)?.[0] as { find: { count: number; searching: boolean } }
    ).find;
    expect(f).toMatchObject({ count: 0, searching: false });
  });

  it('starts over when the query changes while a search runs', async () => {
    const v = make({ textLayer: true });
    setTextItemCount(1);
    const specs = Array.from({ length: 40 }, () => ({ ...LETTER, text: ['alpha beta'] }));
    v.setDocument(fakeDoc(specs), { wPt: 612, hPt: 792 }, false, 1, undefined);
    await settle();
    v.find('alpha', false);
    v.find('beta', false);
    await settle(200);
    const f = (h.events.ui.mock.calls.at(-1)?.[0] as { find: { count: number; query: string } })
      .find;
    expect(f).toMatchObject({ query: 'beta', count: 40 });
  });
});

describe('dispose', () => {
  it('destroys the document and removes its listeners', async () => {
    const v = make();
    const doc = fakeDoc(pagesOf(5));
    v.setDocument(doc, { wPt: 612, hPt: 792 }, false, 1, undefined);
    await settle();
    v.dispose();
    expect(doc.destroyed).toBe(true);
    h.events.persist.mockClear();
    h.viewer.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 200));
    expect(h.events.persist).not.toHaveBeenCalled();
    viewer = undefined;
  });
});
