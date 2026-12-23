import type { EditHandle, SceneElement, SessionSnapshot } from '@acadus/tikz-engine';
import {
  type Bounds,
  type Point,
  contains,
  insidePolygon,
  intersects,
  segmentDistance,
  unionBounds,
} from './geometry';

/** One thing a person can select. Offsets are into the document without the context. */
export interface Item {
  id: string;
  from: number;
  to: number;
  kind: 'node' | 'path' | 'scope' | 'attached' | 'other';
  /** The scope that holds it. */
  parent?: string;
  name?: string;
  elements: SceneElement[];
  bounds: Bounds | null;
}

export interface Anchor {
  nodeName: string;
  nodeSourceId?: string;
  anchor: string;
  world: Point;
}

interface Statement {
  kind: string;
  id: string;
  span: { from: number; to: number };
  command?: string;
  body?: Statement[];
  items?: readonly {
    kind: string;
    id: string;
    span: { from: number; to: number };
    name?: string;
    textSpan?: { from: number; to: number };
    options?: {
      entries?: readonly { kind: string; key?: string; valueRaw?: string; raw: string }[];
    };
  }[];
}

const BASIC_ANCHORS = new Set([
  'center',
  'north',
  'south',
  'east',
  'west',
  'north east',
  'north west',
  'south east',
  'south west',
]);

/** What the canvas needs to know about one rendered picture. Built once per snapshot. */
export class SceneIndex {
  readonly items = new Map<string, Item>();
  readonly anchors: Anchor[];
  readonly handles = new Map<string, EditHandle[]>();
  readonly bounds: Bounds | null;
  readonly #nodes = new Map<string, NonNullable<Statement['items']>[number]>();
  readonly #flat = new WeakMap<SceneElement, Point[][]>();

  constructor(readonly snapshot: SessionSnapshot) {
    const offset = snapshot.contextLength;
    const statements = snapshot.parse.figure.body as unknown as Statement[];
    const names = new Map<string, string>();
    for (const target of snapshot.semantic.nodeAnchorTargets) {
      if (target.nodeSourceId) names.set(target.nodeSourceId, target.nodeName);
    }
    this.anchors = snapshot.semantic.nodeAnchorTargets.filter((t) => BASIC_ANCHORS.has(t.anchor));
    for (const handle of snapshot.semantic.editHandles) {
      const id = handle.sourceRef.sourceId;
      const list = this.handles.get(id);
      if (list) list.push(handle);
      else this.handles.set(id, [handle]);
    }

    const add = (
      id: string,
      from: number,
      to: number,
      kind: Item['kind'],
      parent: string | undefined,
    ): Item => {
      let item = this.items.get(id);
      if (!item) {
        item = { id, from: from - offset, to: to - offset, kind, elements: [], bounds: null };
        if (parent) item.parent = parent;
        const name = names.get(id);
        if (name) item.name = name;
        this.items.set(id, item);
      }
      return item;
    };

    const walk = (list: Statement[], parent: string | undefined): void => {
      for (const statement of list) {
        if (statement.span.from < offset) continue;
        if (statement.kind === 'Scope') {
          add(statement.id, statement.span.from, statement.span.to, 'scope', parent);
          walk(statement.body ?? [], statement.id);
          continue;
        }
        const kind =
          statement.kind === 'Path' ? (statement.command === 'node' ? 'node' : 'path') : 'other';
        add(statement.id, statement.span.from, statement.span.to, kind, parent);
        for (const part of statement.items ?? []) {
          if (part.kind !== 'Node') continue;
          if (kind === 'node' && !this.#nodes.has(statement.id))
            this.#nodes.set(statement.id, part);
          else this.#nodes.set(part.id, part);
        }
      }
    };
    walk(statements, undefined);

    for (const element of snapshot.semantic.scene.elements) {
      const { sourceId, sourceSpan } = element.sourceRef;
      if (sourceSpan.from < offset) continue;
      let item = this.items.get(sourceId);
      if (!item) {
        const host = element.pathAttachment?.hostPathSourceId;
        item = add(
          sourceId,
          sourceSpan.from,
          sourceSpan.to,
          host ? 'attached' : 'other',
          host ? this.items.get(host)?.parent : this.#scopeAt(sourceSpan.from - offset),
        );
      }
      item.elements.push(element);
    }

    for (const [id, bounds] of snapshot.bounds) {
      const item = this.items.get(id);
      if (item) item.bounds = bounds;
    }
    const scopes = [...this.items.values()].filter((item) => item.kind === 'scope').reverse();
    for (const scope of scopes) {
      const inner: Bounds[] = [];
      for (const item of this.items.values()) {
        if (item.parent === scope.id && item.bounds) inner.push(item.bounds);
      }
      scope.bounds = unionBounds(inner);
    }
    this.bounds = unionBounds(
      [...this.items.values()].flatMap((i) => (i.bounds ? [i.bounds] : [])),
    );
  }

  #scopeAt(from: number): string | undefined {
    let found: Item | undefined;
    for (const item of this.items.values()) {
      if (item.kind === 'scope' && item.from <= from && from < item.to) {
        if (!found || item.from >= found.from) found = item;
      }
    }
    return found?.id;
  }

  /** The scopes around an item, outermost first. */
  ancestors(id: string): string[] {
    const out: string[] = [];
    for (let at = this.items.get(id)?.parent; at; at = this.items.get(at)?.parent) out.unshift(at);
    return out;
  }

  /** What a click on `leaf` selects: the outermost group, or the next level inside the entered group. */
  target(leaf: string, entered: string | undefined): string {
    const chain = [...this.ancestors(leaf), leaf];
    const at = entered ? chain.indexOf(entered) : -1;
    return chain[at + 1] ?? leaf;
  }

  /** The ids themselves and everything written inside them: what moves with them. */
  withDescendants(ids: readonly string[]): Set<string> {
    const out = new Set(ids);
    for (const id of ids) {
      const outer = this.items.get(id);
      if (!outer) continue;
      for (const item of this.items.values()) {
        if (item.from >= outer.from && item.to <= outer.to) out.add(item.id);
      }
    }
    return out;
  }

  boundsOf(ids: Iterable<string>): Bounds | null {
    const list: Bounds[] = [];
    for (const id of ids) {
      const bounds = this.items.get(id)?.bounds;
      if (bounds) list.push(bounds);
    }
    return unionBounds(list);
  }

  /** Selectable ids at the level of `entered`, for select all. */
  topLevel(entered: string | undefined): string[] {
    return [...this.items.values()]
      .filter((item) => item.parent === entered && item.bounds && item.from >= 0)
      .map((item) => item.id);
  }

  /** The element drawn last within `tolerance` pt of the point. */
  hit(point: Point, tolerance: number, accept?: (item: Item) => boolean): string | undefined {
    const elements = this.snapshot.semantic.scene.elements;
    for (let i = elements.length - 1; i >= 0; i--) {
      const element = elements[i]!;
      const item = this.items.get(element.sourceRef.sourceId);
      if (!item || element.overlayCovered || (accept && !accept(item))) continue;
      if (this.#hits(element, item, point, tolerance)) return item.id;
    }
    return undefined;
  }

  #hits(element: SceneElement, item: Item, p: Point, tolerance: number): boolean {
    if (element.kind === 'Text') {
      const w = (element.nodeVisualWidth ?? element.textBlockWidth ?? 0) / 2 + tolerance / 2;
      const h = (element.nodeVisualHeight ?? element.textBlockHeight ?? 0) / 2 + tolerance / 2;
      return Math.abs(p.x - element.position.x) <= w && Math.abs(p.y - element.position.y) <= h;
    }
    const style = element.style as {
      fill?: string | null;
      stroke?: string | null;
      lineWidth?: number;
    };
    const filled =
      (typeof style.fill === 'string' && style.fill !== 'none') || item.kind === 'node';
    const stroked = typeof style.stroke === 'string' && style.stroke !== 'none';
    if (!filled && !stroked) return false;
    const reach = tolerance + (style.lineWidth ?? 0.4) / 2;
    for (const line of this.#outline(element)) {
      if (filled && line.length > 2 && insidePolygon(p, line)) return true;
      for (let i = 1; i < line.length; i++) {
        if (segmentDistance(p, line[i - 1]!, line[i]!) <= reach) return true;
      }
    }
    return false;
  }

  #outline(element: Exclude<SceneElement, { kind: 'Text' }>): Point[][] {
    let lines = this.#flat.get(element);
    if (lines) return lines;
    if (element.kind === 'Path') lines = flatten(element.commands);
    else {
      const rx = element.kind === 'Circle' ? element.radius : element.rx;
      const ry = element.kind === 'Circle' ? element.radius : element.ry;
      const turn = element.kind === 'Ellipse' ? ((element.rotation ?? 0) * Math.PI) / 180 : 0;
      const ring: Point[] = [];
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * 2 * Math.PI;
        const x = rx * Math.cos(a);
        const y = ry * Math.sin(a);
        ring.push({
          x: element.center.x + x * Math.cos(turn) - y * Math.sin(turn),
          y: element.center.y + x * Math.sin(turn) + y * Math.cos(turn),
        });
      }
      lines = [ring];
    }
    const t = (
      element as {
        transform?: { a: number; b: number; c: number; d: number; e: number; f: number };
      }
    ).transform;
    if (t) {
      lines = lines.map((line) =>
        line.map((q) => ({ x: t.a * q.x + t.c * q.y + t.e, y: t.b * q.x + t.d * q.y + t.f })),
      );
    }
    this.#flat.set(element, lines);
    return lines;
  }

  /**
   * What a marquee selects: everything it touches at the level of `entered`, except shapes that surround the whole
   * marquee (a backdrop).
   */
  within(area: Bounds, entered: string | undefined): string[] {
    const out = new Set<string>();
    for (const item of this.items.values()) {
      if (item.kind === 'scope' || !item.bounds || item.from < 0) continue;
      if (!intersects(area, item.bounds)) continue;
      if (contains(item.bounds, area) && !contains(area, item.bounds)) continue;
      out.add(this.target(item.id, entered));
    }
    return [...out];
  }

  isShape(id: string): boolean {
    const item = this.items.get(id);
    if (!item) return false;
    if (item.kind === 'node') return true;
    return item.elements.some(
      (e) =>
        e.kind === 'Circle' ||
        e.kind === 'Ellipse' ||
        (e.kind === 'Path' && e.shapeHint === 'rectangle'),
    );
  }

  /** The raw TeX of a node and where it is written. Undefined for things without one text. */
  nodeText(id: string): { text: string; bounds: Bounds | null } | undefined {
    const node = this.#nodes.get(id);
    const item = this.items.get(id);
    if (!node?.textSpan || !item) return undefined;
    return {
      text: this.snapshot.parse.source.slice(node.textSpan.from, node.textSpan.to),
      bounds: item.bounds,
    };
  }

  /** The angle written on a shape, read from its `rotate` or `rotate around` option. */
  rotation(id: string): number {
    const node = this.#nodes.get(id);
    const item = this.items.get(id);
    const source = item ? this.snapshot.source.slice(item.from, item.to) : '';
    const around = /rotate around\s*=\s*\{\s*(-?[\d.]+)\s*:/.exec(source);
    if (around) return Number(around[1]);
    const written = node?.options?.entries?.find((entry) => entry.key === 'rotate')?.valueRaw;
    if (written !== undefined) return Number(written) || 0;
    const plain = /[[,]\s*rotate\s*=\s*(-?[\d.]+)/.exec(source);
    return plain ? Number(plain[1]) : 0;
  }

  nodeNames(): Set<string> {
    return new Set(this.snapshot.semantic.nodeAnchorTargets.map((t) => t.nodeName));
  }
}

type Commands = Extract<SceneElement, { kind: 'Path' }>['commands'];

export function flatten(commands: Commands): Point[][] {
  const lines: Point[][] = [];
  let line: Point[] = [];
  let at: Point = { x: 0, y: 0 };
  for (const command of commands) {
    if (command.kind === 'M') {
      line = [command.to];
      lines.push(line);
      at = command.to;
    } else if (command.kind === 'Z') {
      if (line[0]) {
        line.push(line[0]);
        at = line[0];
      }
    } else if (command.kind === 'C') {
      for (let i = 1; i <= 20; i++) {
        const t = i / 20;
        const u = 1 - t;
        line.push({
          x:
            u * u * u * at.x +
            3 * u * u * t * command.c1.x +
            3 * u * t * t * command.c2.x +
            t * t * t * command.to.x,
          y:
            u * u * u * at.y +
            3 * u * u * t * command.c1.y +
            3 * u * t * t * command.c2.y +
            t * t * t * command.to.y,
        });
      }
      at = command.to;
    } else {
      if (command.kind === 'A') line.push(...arcPoints(at, command));
      line.push(command.to);
      at = command.to;
    }
  }
  return lines;
}

/** Points along an SVG-style elliptical arc (SVG 1.1 appendix F.6). */
function arcPoints(from: Point, arc: Extract<Commands[number], { kind: 'A' }>): Point[] {
  const phi = (arc.xAxisRotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from.x - arc.to.x) / 2;
  const dy = (from.y - arc.to.y) / 2;
  const x = cos * dx + sin * dy;
  const y = -sin * dx + cos * dy;
  let rx = Math.abs(arc.rx);
  let ry = Math.abs(arc.ry);
  if (!rx || !ry) return [];
  const grow = (x * x) / (rx * rx) + (y * y) / (ry * ry);
  if (grow > 1) {
    rx *= Math.sqrt(grow);
    ry *= Math.sqrt(grow);
  }
  const num = rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x;
  const den = rx * rx * y * y + ry * ry * x * x;
  const k = (arc.largeArc === arc.sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / (den || 1)));
  const cx = (k * rx * y) / ry;
  const cy = (-k * ry * x) / rx;
  const start = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let sweep = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start;
  if (arc.sweep && sweep < 0) sweep += 2 * Math.PI;
  if (!arc.sweep && sweep > 0) sweep -= 2 * Math.PI;
  const mx = cos * cx - sin * cy + (from.x + arc.to.x) / 2;
  const my = sin * cx + cos * cy + (from.y + arc.to.y) / 2;
  const out: Point[] = [];
  for (let i = 1; i < 24; i++) {
    const a = start + (sweep * i) / 24;
    out.push({
      x: mx + cos * rx * Math.cos(a) - sin * ry * Math.sin(a),
      y: my + sin * rx * Math.cos(a) + cos * ry * Math.sin(a),
    });
  }
  return out;
}
