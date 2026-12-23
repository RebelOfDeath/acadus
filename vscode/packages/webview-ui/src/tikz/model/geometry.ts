/** Plain geometry. World points are pt with y up, screen points are CSS px with y down. */
export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const PT_PER_CM = 28.4527559055;
/** CSS px per pt at 100 percent: 96 px and 72.27 pt per inch. */
export const PX_PER_PT = 96 / 72.27;

export interface Camera {
  /** CSS px per pt. */
  scale: number;
  tx: number;
  ty: number;
}

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 40;

export const toScreen = (camera: Camera, p: Point): Point => ({
  x: p.x * camera.scale + camera.tx,
  y: -p.y * camera.scale + camera.ty,
});

export const toWorld = (camera: Camera, p: Point): Point => ({
  x: (p.x - camera.tx) / camera.scale,
  y: -(p.y - camera.ty) / camera.scale,
});

export function zoomAt(camera: Camera, screen: Point, factor: number): Camera {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, camera.scale * factor));
  const ratio = scale / camera.scale;
  return {
    scale,
    tx: screen.x - (screen.x - camera.tx) * ratio,
    ty: screen.y - (screen.y - camera.ty) * ratio,
  };
}

export function fitCamera(
  bounds: Bounds | null,
  width: number,
  height: number,
  padding = 56,
  maxScale = PX_PER_PT * 3,
): Camera {
  if (!bounds) return { scale: PX_PER_PT, tx: width / 2, ty: height / 2 };
  const w = Math.max(bounds.maxX - bounds.minX, 1);
  const h = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = Math.max(
    MIN_SCALE,
    Math.min(maxScale, (width - 2 * padding) / w, (height - 2 * padding) / h),
  );
  return {
    scale,
    tx: width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
    ty: height / 2 + ((bounds.minY + bounds.maxY) / 2) * scale,
  };
}

export function unionBounds(list: Iterable<Bounds>): Bounds | null {
  let out: Bounds | null = null;
  for (const b of list) {
    out = out
      ? {
          minX: Math.min(out.minX, b.minX),
          minY: Math.min(out.minY, b.minY),
          maxX: Math.max(out.maxX, b.maxX),
          maxY: Math.max(out.maxY, b.maxY),
        }
      : { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
  }
  return out;
}

export const boundsFromCorners = (a: Point, b: Point): Bounds => ({
  minX: Math.min(a.x, b.x),
  minY: Math.min(a.y, b.y),
  maxX: Math.max(a.x, b.x),
  maxY: Math.max(a.y, b.y),
});

export const shiftBounds = (b: Bounds, d: Point): Bounds => ({
  minX: b.minX + d.x,
  minY: b.minY + d.y,
  maxX: b.maxX + d.x,
  maxY: b.maxY + d.y,
});

export const intersects = (a: Bounds, b: Bounds): boolean =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

export const contains = (outer: Bounds, inner: Bounds): boolean =>
  outer.minX <= inner.minX &&
  outer.minY <= inner.minY &&
  outer.maxX >= inner.maxX &&
  outer.maxY >= inner.maxY;

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

export function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export function insidePolygon(p: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}

/** The grid step in pt for a zoom, the same steps the engine snaps to. */
export function gridStepPt(scale: number, targetPixels = 22): number {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
  const min = targetPixels / Math.max(scale, 1e-6);
  return (steps.find((cm) => cm * PT_PER_CM >= min) ?? 50) * PT_PER_CM;
}

/** Constrains a point to multiples of 45 degrees around an anchor. */
export function constrainAngle(anchor: Point, p: Point, stepDeg = 45): Point {
  const length = distance(anchor, p);
  const step = (stepDeg * Math.PI) / 180;
  const angle = Math.round(Math.atan2(p.y - anchor.y, p.x - anchor.x) / step) * step;
  return { x: anchor.x + length * Math.cos(angle), y: anchor.y + length * Math.sin(angle) };
}
