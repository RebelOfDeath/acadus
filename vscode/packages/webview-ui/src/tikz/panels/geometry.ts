import type { EditAction, SessionSnapshot } from '@acadus/tikz-engine';
import type { EngineModule } from '../engine';

export const PT_PER_CM = 72.27 / 2.54;

export interface Frame {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundsOf(snapshot: SessionSnapshot, ids: Iterable<string>): Frame | undefined {
  let out: Frame | undefined;
  for (const id of ids) {
    const box = snapshot.bounds.get(id);
    if (!box) continue;
    out = out
      ? {
          minX: Math.min(out.minX, box.minX),
          minY: Math.min(out.minY, box.minY),
          maxX: Math.max(out.maxX, box.maxX),
          maxY: Math.max(out.maxY, box.maxY),
        }
      : { minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY };
  }
  return out;
}

/** Moves the selection so that its center lands on the given value of one axis, in cm. */
export function moveAction(
  engine: EngineModule,
  snapshot: SessionSnapshot,
  selection: readonly string[],
  axis: 'x' | 'y',
  centerCm: number,
): EditAction | undefined {
  const frame = boundsOf(snapshot, selection);
  if (!frame) return undefined;
  const center = axis === 'x' ? (frame.minX + frame.maxX) / 2 : (frame.minY + frame.maxY) / 2;
  const by = centerCm * PT_PER_CM - center;
  const delta = engine.worldPoint(
    engine.pt(axis === 'x' ? by : 0),
    engine.pt(axis === 'y' ? by : 0),
  );
  return selection.length === 1
    ? { kind: 'moveElement', elementId: selection[0]!, delta }
    : { kind: 'moveElements', elementIds: [...selection], delta };
}

/**
 * Gives one element a width or height in cm. A node gets a minimum size, which its text can still exceed; other
 * shapes are resized from their right or bottom edge.
 */
export function resizeAction(
  engine: EngineModule,
  snapshot: SessionSnapshot,
  id: string,
  dimension: 'width' | 'height',
  cm: number,
  node: { writeTargetId: string } | undefined,
): EditAction | undefined {
  const frame = boundsOf(snapshot, [id]);
  if (!frame || !(cm > 0)) return undefined;
  if (node) {
    return {
      kind: 'setProperty',
      elementId: node.writeTargetId,
      level: 'command',
      key: `minimum ${dimension}`,
      value: `${Number(cm.toFixed(2))}cm`,
    };
  }
  const size = cm * PT_PER_CM;
  const midX = (frame.minX + frame.maxX) / 2;
  const midY = (frame.minY + frame.maxY) / 2;
  return {
    kind: 'resizeElement',
    elementId: id,
    role: dimension === 'width' ? 'right' : 'bottom',
    newWorld: engine.worldPoint(
      engine.pt(dimension === 'width' ? frame.minX + size : midX),
      engine.pt(dimension === 'width' ? midY : frame.maxY - size),
    ),
  };
}
