import { vi, type Mock } from 'vitest';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfjsApi, ViewerEvents } from '../../src/pdf/PdfViewer';

export class FakeCancelled extends Error {}

export interface FakePageSpec {
  w: number;
  h: number;
  text?: string[];
}

export interface FakeDoc extends PDFDocumentProxy {
  destroyed: boolean;
  rendered: number[];
}

/** A stand-in for pdf.js: documents of pages with sizes and text items, renders that finish at once. */
export function fakeDoc(
  specs: FakePageSpec[],
  opts: { failRender?: (n: number) => Error | undefined } = {},
): FakeDoc {
  const rendered: number[] = [];
  const doc = {
    numPages: specs.length,
    destroyed: false,
    rendered,
    loadingTask: {
      destroy: vi.fn(() => {
        doc.destroyed = true;
        return Promise.resolve();
      }),
    },
    getPage: (n: number) => {
      const spec = specs[n - 1] as FakePageSpec;
      return Promise.resolve({
        getViewport: ({ scale }: { scale: number }) => ({
          width: spec.w * scale,
          height: spec.h * scale,
        }),
        render: () => {
          const failure = opts.failRender?.(n);
          if (failure) return { promise: Promise.reject(failure), cancel: vi.fn() };
          rendered.push(n);
          return { promise: Promise.resolve(), cancel: vi.fn() };
        },
        streamTextContent: () => ({}),
        getTextContent: () =>
          Promise.resolve({
            items: (spec.text ?? []).map((str, i) => ({
              str,
              transform: [1, 0, 0, 1, 10 * i, spec.h - 50 - 20 * i],
            })),
          }),
        cleanup: vi.fn(),
      });
    },
  };
  return doc as unknown as FakeDoc;
}

export const fakePdfjs: PdfjsApi = {
  RenderingCancelledException: FakeCancelled,
  TextLayer: class {
    textDivs: HTMLElement[] = [];
    textContentItemsStr: string[] = [];
    constructor(private readonly o: { container: HTMLElement }) {}
    render(): Promise<void> {
      // One div per text item of the page, like pdf.js.
      const page = this.o.container.parentElement;
      void page;
      for (let i = 0; i < textItemCount; i++) {
        const d = document.createElement('span');
        this.o.container.appendChild(d);
        this.textDivs.push(d);
      }
      return Promise.resolve();
    }
  },
};

/** How many text divs the fake text layer makes: tests set it to the number of items per page. */
export let textItemCount = 0;
export function setTextItemCount(n: number): void {
  textItemCount = n;
}

export interface Harness {
  viewer: HTMLElement;
  pages: HTMLElement;
  events: { [K in keyof ViewerEvents]: Mock<ViewerEvents[K]> };
}

export function makeDom(width = 800, height = 600): Harness {
  document.body.innerHTML = '<div id="viewer"><div id="pages"></div></div>';
  const viewer = document.getElementById('viewer') as HTMLElement;
  const pages = document.getElementById('pages') as HTMLElement;
  Object.defineProperty(viewer, 'clientWidth', { configurable: true, get: () => width });
  Object.defineProperty(viewer, 'clientHeight', { configurable: true, get: () => height });
  let top = 0;
  let left = 0;
  Object.defineProperty(viewer, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (v: number) => void (top = Math.max(0, v)),
  });
  Object.defineProperty(viewer, 'scrollLeft', {
    configurable: true,
    get: () => left,
    set: (v: number) => void (left = Math.max(0, v)),
  });
  const events = {
    ui: vi.fn<ViewerEvents['ui']>(),
    persist: vi.fn<ViewerEvents['persist']>(),
    firstPaint: vi.fn<ViewerEvents['firstPaint']>(),
    reloaded: vi.fn<ViewerEvents['reloaded']>(),
    needsData: vi.fn<ViewerEvents['needsData']>(),
    error: vi.fn<ViewerEvents['error']>(),
    log: vi.fn<ViewerEvents['log']>(),
  };
  return { viewer, pages, events };
}

export const settle = async (ms = 40): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, ms / 4));
};
