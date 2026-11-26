import { describe, expect, it } from 'vitest';
import { chooseRestore, fitToDocument, parseViewState } from '../../src/pdf/model/viewState';

describe('view state restore', () => {
  it('reads a saved state', () => {
    expect(parseViewState({ zoom: 1.5, page: 7, fraction: 0.25, pdf: '/p/main.pdf' })).toEqual({
      zoom: 1.5,
      page: 7,
      fraction: 0.25,
      pdf: '/p/main.pdf',
    });
    expect(parseViewState({ zoom: 'page', page: 2, fraction: 0 })).toEqual({
      zoom: 'page',
      page: 2,
      fraction: 0,
    });
  });

  it('rejects things that are not a state', () => {
    for (const v of [undefined, null, 5, 'x', [], {}, { foo: 1 }])
      expect(parseViewState(v)).toBeUndefined();
  });

  it('repairs out-of-range values from a stale or hand-edited state', () => {
    expect(parseViewState({ zoom: 99, page: -3, fraction: 7 })).toEqual({
      zoom: 4,
      page: 1,
      fraction: 1,
    });
    expect(parseViewState({ zoom: 'huge', page: 4.9, fraction: Number.NaN })).toEqual({
      zoom: 'width',
      page: 4,
      fraction: 0,
    });
    expect(parseViewState({ zoom: -1, page: 3 })).toEqual({ zoom: 'width', page: 3, fraction: 0 });
  });

  it('clamps the page into a document that got shorter', () => {
    expect(fitToDocument({ zoom: 1, page: 50, fraction: 0.5 }, 12).page).toBe(12);
    expect(fitToDocument({ zoom: 1, page: 1, fraction: 0 }, 0).page).toBe(1);
  });

  it('prefers the webview state for the same PDF, then the host state', () => {
    const own = { zoom: 2, page: 9, fraction: 0.1, pdf: '/p/a.pdf' };
    const host = { zoom: 'width' as const, page: 3, fraction: 0 };
    expect(chooseRestore(own, host, '/p/a.pdf')).toMatchObject({ page: 9, zoom: 2 });
    expect(chooseRestore(own, host, '/p/other.pdf')).toMatchObject({ page: 3 });
    expect(chooseRestore(undefined, host, '/p/a.pdf')).toMatchObject({ page: 3 });
    expect(chooseRestore(undefined, undefined, '/p/a.pdf')).toBeUndefined();
    expect(chooseRestore({ garbage: true }, undefined, '/p/a.pdf')).toBeUndefined();
  });

  it('accepts a state saved without a path', () => {
    expect(chooseRestore({ zoom: 1, page: 4, fraction: 0 }, undefined, '/p/a.pdf')).toMatchObject({
      page: 4,
    });
  });
});
