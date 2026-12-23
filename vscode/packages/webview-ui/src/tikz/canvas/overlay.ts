import { type Bounds, type Camera, type Point, toScreen } from '../model/geometry';

/** What the canvas draws over the picture, in screen coordinates. */
export interface Overlay {
  camera: Camera;
  /** Bounds of each selected element, in world coordinates. */
  selected: Bounds[];
  group?: Bounds | undefined;
  hover?: Bounds | undefined;
  handles: Handle[];
  /** Lines from a curve's end to its control point. */
  stems: [Point, Point][];
  anchors: { at: Point; active: boolean }[];
  guides: { from: Point; to: Point }[];
  marquee?: Bounds | undefined;
  draft?: Draft | undefined;
  paper?: { left: number; right: number; label: string } | undefined;
  /** A short measure next to the pointer. */
  tag?: { at: Point; text: string } | undefined;
}

export type HandleShape = 'box' | 'point' | 'control' | 'rotate';
export interface Handle {
  shape: HandleShape;
  at: Point;
  active?: boolean;
  cursor?: string;
}

export type Draft =
  | { kind: 'rect' | 'ellipse'; area: Bounds }
  | { kind: 'line'; from: Point; to: Point; arrow: boolean }
  | { kind: 'polyline'; points: Point[] }
  | {
      kind: 'path';
      segments: { to: Point; control1?: Point; control2?: Point }[];
      start: Point;
      nodes: Point[];
    };

const n = (value: number) => Math.round(value * 10) / 10;
const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function overlayMarkup(o: Overlay, width: number, height: number): string {
  const s = (p: Point) => toScreen(o.camera, p);
  const xy = (p: Point) => {
    const q = s(p);
    return `${n(q.x)} ${n(q.y)}`;
  };
  const rect = (b: Bounds, cls: string, grow = 0) => {
    const a = s({ x: b.minX, y: b.maxY });
    const c = s({ x: b.maxX, y: b.minY });
    return `<rect class="${cls}" x="${n(a.x - grow)}" y="${n(a.y - grow)}" width="${n(c.x - a.x + 2 * grow)}" height="${n(c.y - a.y + 2 * grow)}"/>`;
  };
  const line = (a: Point, b: Point, cls: string) => {
    const p = s(a);
    const q = s(b);
    return `<line class="${cls}" x1="${n(p.x)}" y1="${n(p.y)}" x2="${n(q.x)}" y2="${n(q.y)}"/>`;
  };
  let out = '';
  if (o.paper) {
    for (const x of [o.paper.left, o.paper.right]) {
      const sx = n(x * o.camera.scale + o.camera.tx);
      out += `<line class="tz-paper" x1="${sx}" y1="0" x2="${sx}" y2="${height}"/>`;
    }
    out += `<text class="tz-paper-label" x="${n(o.paper.left * o.camera.scale + o.camera.tx + 6)}" y="14">${escape(o.paper.label)}</text>`;
  }
  if (o.hover) out += rect(o.hover, 'tz-hover', 2);
  for (const b of o.selected) out += rect(b, 'tz-selected', 1);
  if (o.group) out += rect(o.group, 'tz-group', 4);
  for (const g of o.guides) out += line(g.from, g.to, 'tz-guide');
  for (const [a, b] of o.stems) out += line(a, b, 'tz-stem');
  const d = o.draft;
  if (d?.kind === 'rect') out += rect(d.area, 'tz-draft');
  if (d?.kind === 'ellipse') {
    const a = s({ x: d.area.minX, y: d.area.maxY });
    const c = s({ x: d.area.maxX, y: d.area.minY });
    out += `<ellipse class="tz-draft" cx="${n((a.x + c.x) / 2)}" cy="${n((a.y + c.y) / 2)}" rx="${n((c.x - a.x) / 2)}" ry="${n((c.y - a.y) / 2)}"/>`;
  }
  if (d?.kind === 'line') {
    out += line(d.from, d.to, 'tz-draft');
    if (d.arrow) {
      const p = s(d.from);
      const q = s(d.to);
      const a = Math.atan2(q.y - p.y, q.x - p.x);
      const wing = (turn: number) =>
        `${n(q.x - 9 * Math.cos(a + turn))} ${n(q.y - 9 * Math.sin(a + turn))}`;
      out += `<path class="tz-draft" d="M ${wing(0.45)} L ${n(q.x)} ${n(q.y)} L ${wing(-0.45)}"/>`;
    }
  }
  if (d?.kind === 'polyline' && d.points.length > 1) {
    out += `<path class="tz-draft" d="M ${d.points.map(xy).join(' L ')}"/>`;
  }
  if (d?.kind === 'path') {
    let path = `M ${xy(d.start)}`;
    for (const seg of d.segments) {
      path +=
        seg.control1 && seg.control2
          ? ` C ${xy(seg.control1)}, ${xy(seg.control2)}, ${xy(seg.to)}`
          : ` L ${xy(seg.to)}`;
    }
    out += `<path class="tz-draft" d="${path}"/>`;
    for (const p of d.nodes) {
      const q = s(p);
      out += `<circle class="tz-handle" cx="${n(q.x)}" cy="${n(q.y)}" r="3.5"/>`;
    }
  }
  for (const a of o.anchors) {
    const q = s(a.at);
    out += `<circle class="tz-anchor${a.active ? ' tz-anchor--active' : ''}" cx="${n(q.x)}" cy="${n(q.y)}" r="${a.active ? 5 : 3}"/>`;
  }
  for (const h of o.handles) {
    const q = s(h.at);
    const active = h.active ? ' tz-handle--active' : '';
    if (h.shape === 'box')
      out += `<rect class="tz-handle${active}" x="${n(q.x - 4)}" y="${n(q.y - 4)}" width="8" height="8"/>`;
    else
      out += `<circle class="tz-handle${h.shape === 'control' ? ' tz-handle--control' : ''}${active}" cx="${n(q.x)}" cy="${n(q.y)}" r="${h.shape === 'control' ? 3.5 : 4.5}"/>`;
  }
  if (o.marquee) out += rect(o.marquee, 'tz-marquee');
  if (o.tag) {
    const q = s(o.tag.at);
    const w = o.tag.text.length * 6.4 + 12;
    const x = Math.min(q.x + 14, width - w - 4);
    const y = Math.min(q.y + 20, height - 24);
    out += `<g class="tz-tag"><rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="20" rx="3"/><text x="${n(x + 6)}" y="${n(y + 14)}">${escape(o.tag.text)}</text></g>`;
  }
  return out;
}
