import { describe, expect, it } from 'vitest';
import { clickToPdfPoint, forwardTarget, isSyncModifier } from '../../src/pdf/model/syncMath';

describe('inverse sync coordinates', () => {
  it('maps a click to PDF points from the page top left', () => {
    const rect = { left: 100, top: 50, width: 816, height: 1056 };
    expect(clickToPdfPoint(100, 50, rect, 612, 792)).toEqual({ x: 0, y: 0 });
    const p = clickToPdfPoint(100 + 408, 50 + 528, rect, 612, 792);
    expect(p?.x).toBeCloseTo(306, 6);
    expect(p?.y).toBeCloseTo(396, 6);
  });

  it('uses the rendered size, so any zoom maps to the same points', () => {
    const small = clickToPdfPoint(60, 40, { left: 0, top: 0, width: 204, height: 264 }, 612, 792);
    const large = clickToPdfPoint(
      240,
      160,
      { left: 0, top: 0, width: 816, height: 1056 },
      612,
      792,
    );
    expect(small?.x).toBeCloseTo(large?.x ?? 0, 6);
    expect(small?.y).toBeCloseTo(large?.y ?? 0, 6);
  });

  it('gives nothing for a page with no size', () => {
    expect(
      clickToPdfPoint(1, 1, { left: 0, top: 0, width: 0, height: 0 }, 612, 792),
    ).toBeUndefined();
  });

  it('treats Cmd as the sync modifier on macOS and Ctrl elsewhere', () => {
    expect(isSyncModifier({ metaKey: true, ctrlKey: false }, true)).toBe(true);
    expect(isSyncModifier({ metaKey: false, ctrlKey: true }, true)).toBe(false);
    expect(isSyncModifier({ metaKey: false, ctrlKey: true }, false)).toBe(true);
    expect(isSyncModifier({ metaKey: true, ctrlKey: false }, false)).toBe(false);
    expect(isSyncModifier({ metaKey: false, ctrlKey: false }, true)).toBe(false);
    expect(isSyncModifier({ metaKey: true, ctrlKey: false, shiftKey: true }, true)).toBe(false);
  });
});

describe('forward sync target', () => {
  const page = { top: 1000, height: 1056, hPt: 792 };
  const vp = { width: 800, height: 600, scrollLeft: 0 };

  it('puts the line a third down from the top of the pane', () => {
    const t = forwardTarget({ x: 100, y: 396, h: 10 }, page, 96 / 72, vp);
    expect(t.scrollTop).toBeCloseTo(1000 + 528 - 200, 6);
  });

  it('never scrolls above the top', () => {
    const t = forwardTarget(
      { x: 100, y: 5, h: 10 },
      { top: 8, height: 1056, hPt: 792 },
      96 / 72,
      vp,
    );
    expect(t.scrollTop).toBe(0);
  });

  it('draws the band over [y - H, y] and keeps it inside the page', () => {
    const scale = 96 / 72;
    const t = forwardTarget({ x: 72, y: 400, h: 12 }, page, scale, vp);
    expect(t.band.height).toBeCloseTo(12 * scale + 2, 6);
    expect(t.band.top).toBeCloseTo((400 / 792) * 1056 - 12 * scale - 1, 6);
    const bottom = forwardTarget({ x: 72, y: 792, h: 12 }, page, scale, vp);
    expect(bottom.band.top + bottom.band.height).toBeLessThanOrEqual(page.height);
  });

  it('uses a minimum band height of 8 px', () => {
    expect(forwardTarget({ x: 0, y: 100, h: 1 }, page, 1, vp).band.height).toBe(8);
  });

  it('limits the band to the box width when SyncTeX gives one', () => {
    const t = forwardTarget({ x: 100, y: 100, h: 10, w: 50 }, page, 2, vp);
    expect(t.band.left).toBe(200);
    expect(t.band.width).toBe(100);
    expect(forwardTarget({ x: 100, y: 100, h: 10 }, page, 2, vp).band.width).toBeUndefined();
  });

  it('scrolls sideways only when the target is outside the visible columns', () => {
    expect(forwardTarget({ x: 100, y: 100, h: 10 }, page, 1, vp).scrollLeft).toBeUndefined();
    expect(forwardTarget({ x: 1500, y: 100, h: 10 }, page, 1, vp).scrollLeft).toBe(1100);
  });
});
