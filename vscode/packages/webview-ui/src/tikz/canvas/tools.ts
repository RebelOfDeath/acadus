/** What the drawing tools and the connect tool write. */
import type { EditAction, ElementTemplate, WorldPoint } from '@acadus/tikz-engine';
import { insertBlock } from '../blocks';
import type { Point } from '../model/geometry';
import type { Segment } from '../model/freehand';
import type { SceneIndex } from '../model/scene';
import { addNodeName, freeName } from '../model/source';
import type { Store } from '../store';

/** One end of an arrow: a place, and the node it is attached to. */
export interface End {
  at: Point;
  /** The node's item id, when the end is attached. */
  node?: string;
  anchor?: string;
}

export const dropBlock = (store: Store, id: string, at: WorldPoint) => insertBlock(store, id, at);

export function wp(store: Store, p: Point): WorldPoint {
  return store.engine.worldPoint(store.engine.pt(p.x), store.engine.pt(p.y));
}

export function addShape(
  store: Store,
  kind: 'rectangle' | 'ellipse' | 'text',
  center: Point,
  size?: { width: number; height: number },
): Promise<boolean> {
  const label = kind === 'text' ? 'Add text' : `Add ${kind}`;
  return store.transaction(label, () => {
    const taken = store.index?.nodeNames() ?? new Set<string>();
    const template: ElementTemplate =
      kind === 'text'
        ? { kind: 'node', name: freeName(taken, 'text'), text: 'Text' }
        : {
            kind: 'node',
            name: freeName(taken, kind === 'rectangle' ? 'box' : 'ellipse'),
            text: '',
            shape: kind,
            ...(size ? { minimumWidthPt: size.width, minimumHeightPt: size.height } : {}),
          };
    return store.apply({ kind: 'addElement', template, at: wp(store, center) });
  });
}

export function addArrow(store: Store, from: End, to: End, arrow: boolean): Promise<boolean> {
  return store.transaction(arrow ? 'Add arrow' : 'Add line', async (map) => {
    const index = store.index!;
    let source = index.snapshot.source;
    const taken = index.nodeNames();
    const ends = [from, to].map((end) => ({ ...end, node: end.node ? map(end.node) : undefined }));
    // Nodes without a name get one, last in the document first so that offsets stay right.
    const names = new Map<string, string>();
    for (const end of ends) {
      const item = end.node ? index.items.get(end.node) : undefined;
      if (!item) continue;
      if (item.name) names.set(item.id, item.name);
      else if (!names.has(item.id)) {
        const name = freeName(taken, 'node');
        taken.add(name);
        names.set(item.id, name);
      }
    }
    const unnamed = [...names.keys()]
      .map((id) => index.items.get(id)!)
      .filter((item) => !item.name)
      .sort((a, b) => b.from - a.from);
    for (const item of unnamed) {
      const next = addNodeName(source, item.from, names.get(item.id)!);
      if (next === undefined)
        return { ok: false, reason: 'Give the node a name to attach arrows to it.' };
      source = next;
    }
    const reference = (end: (typeof ends)[number]) => {
      const name = end.node ? names.get(end.node) : undefined;
      return name ? { nodeName: name, anchor: end.anchor ?? 'center' } : undefined;
    };
    const fromAnchor = reference(ends[0]!);
    const toAnchor = reference(ends[1]!);
    const action: EditAction = {
      kind: 'addElement',
      at: wp(store, from.at),
      template: {
        kind: 'line',
        hasArrow: arrow,
        to: wp(store, to.at),
        ...(fromAnchor ? { fromAnchor } : {}),
        ...(toAnchor ? { toAnchor } : {}),
      },
    };
    return source === index.snapshot.source
      ? store.apply(action)
      : store.applyTo(source, () => action);
  });
}

export function addPath(
  store: Store,
  start: Point,
  segments: readonly Segment[],
  closed: boolean,
  label = 'Draw path',
) {
  return store.transaction(label, () =>
    store.apply({
      kind: 'addPath',
      start: wp(store, start),
      closed,
      segments: segments.map((segment) =>
        segment.control1 && segment.control2
          ? {
              kind: 'bezier' as const,
              to: wp(store, segment.to),
              control1: wp(store, segment.control1),
              control2: wp(store, segment.control2),
            }
          : { kind: 'line' as const, to: wp(store, segment.to) },
      ),
    }),
  );
}

export interface AnchorPoint {
  node: string;
  anchor: string;
  at: Point;
}

/** The places of a node that an arrow can attach to: from the engine for a named node, else from its bounds. */
export function anchorsOf(index: SceneIndex, id: string): AnchorPoint[] {
  const item = index.items.get(id);
  if (!item || item.kind !== 'node') return [];
  const named = item.name ? index.anchors.filter((a) => a.nodeName === item.name) : [];
  if (named.length > 0) return named.map((a) => ({ node: id, anchor: a.anchor, at: a.world }));
  const b = item.bounds;
  if (!b) return [];
  const x = (b.minX + b.maxX) / 2;
  const y = (b.minY + b.maxY) / 2;
  return [
    { node: id, anchor: 'center', at: { x, y } },
    { node: id, anchor: 'north', at: { x, y: b.maxY } },
    { node: id, anchor: 'south', at: { x, y: b.minY } },
    { node: id, anchor: 'east', at: { x: b.maxX, y } },
    { node: id, anchor: 'west', at: { x: b.minX, y } },
  ];
}
