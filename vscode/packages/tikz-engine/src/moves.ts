// Whether an edit that moves something did what was asked. The engine writes coordinates from its own model of
// TikZ, which is off for some constructs; the new source is therefore rendered and compared with the old picture
// before anything is written.
import { planAlignDeltas, planDistributeDeltas } from '@tikz-editor/core/edit/arrange';
import type { EditAction } from '@tikz-editor/core/edit/actions';
import type { SessionSnapshot, TextRange } from './session';

type SceneElement = SessionSnapshot['semantic']['scene']['elements'][number];

interface Point {
  x: number;
  y: number;
}

interface Statement {
  id: string;
  span: TextRange;
  body?: Statement[];
  items?: { id: string }[];
}

/** How far off a point may land besides the rounding of the written number. */
export const SLACK_PT = 0.3;
/** How far an element nobody asked to move may differ, which covers only floating point. */
const STILL_PT = 0.05;

/** What an action asks for, in terms of the picture it is computed on. */
export type Expectation =
  | { kind: 'shift'; deltas: Map<string, Point> }
  | { kind: 'handle'; sourceId: string; ordinal: number; to: Point }
  | { kind: 'resize'; sourceId: string; role: string; to: Point }
  /** A node on a path asked to move: it has to land there, although it can only slide. */
  | { kind: 'label'; sourceId: string; delta: Point }
  /** A node dragged along its path: only the rest of the picture is checked. */
  | { kind: 'free'; sourceId: string };

export interface Miss {
  /** `off` can be tried again with `residuals`; the others cannot. */
  kind: 'off' | 'slide' | 'part' | 'unrelated' | 'text' | 'shape';
  residuals: Map<string, Point>;
  range?: TextRange;
}

export const REASONS: Record<Miss['kind'], string> = {
  slide: 'This label sits on a path and only slides along it.',
  off: 'The editor cannot put this exactly where you asked, so nothing was changed. Change it in the source.',
  part: 'Only part of this would move, so nothing was changed. Change it in the source.',
  unrelated: 'This would also change other parts of the picture, so nothing was changed.',
  text: 'This would change source outside what you moved, so nothing was changed.',
  shape: 'This would change what the picture draws, so nothing was changed.',
};

export function expectationOf(
  snapshot: SessionSnapshot,
  action: EditAction,
): Expectation | undefined {
  switch (action.kind) {
    case 'moveElement':
    case 'moveElements': {
      const ids = action.kind === 'moveElement' ? [action.elementId] : action.elementIds;
      return { kind: 'shift', deltas: new Map(ids.map((id) => [id, action.delta])) };
    }
    case 'alignElements':
    case 'distributeElements': {
      const ids = [...new Set(action.elementIds)];
      const plan =
        action.kind === 'alignElements'
          ? planAlignDeltas(snapshot.bounds, ids, action.mode)
          : planDistributeDeltas(snapshot.bounds, ids, action.axis);
      return plan.kind === 'success' ? { kind: 'shift', deltas: plan.deltas } : undefined;
    }
    case 'moveHandle': {
      const handle = snapshot.semantic.editHandles.find((h) => h.id === action.handleId);
      if (!handle) return undefined;
      const sourceId = handle.sourceRef.sourceId;
      const ordinal = snapshot.semantic.editHandles
        .filter((h) => h.sourceRef.sourceId === sourceId)
        .indexOf(handle);
      return { kind: 'handle', sourceId, ordinal, to: action.newWorld };
    }
    case 'resizeElement':
      return { kind: 'resize', sourceId: action.elementId, role: action.role, to: action.newWorld };
    case 'movePathAttachedNode':
      return { kind: 'free', sourceId: action.nodeId };
    default:
      return undefined;
  }
}

/**
 * The new source of a move with a position that a second one overrides taken out, which the engine writes when it
 * moves the root of a tree.
 */
export function withoutDoubledPosition(before: string, after: string): string {
  const doubled = /\bat\s*\((?:[^()]|\([^()]*\))*\)\s*(?=at\s*\()/g;
  return doubled.test(before) ? after : after.replace(doubled, '');
}

/** What is wrong with `after` as the result of `wanted` on `before`, or nothing. */
export function judge(
  before: SessionSnapshot,
  after: SessionSnapshot,
  wanted: Expectation,
  tolerancePt: number,
): Miss | undefined {
  const statements = statementsOf(before);
  const elements = before.semantic.scene.elements;
  const targets = new Map<string, Statement>();
  const ids = wanted.kind === 'shift' ? [...wanted.deltas.keys()] : [wanted.sourceId];
  for (const id of ids) {
    const found = statementFor(statements, elements, id);
    if (found) targets.set(id, found);
  }
  const miss = (kind: Miss['kind'], residuals = new Map<string, Point>()): Miss => {
    const span = targets.values().next().value?.span;
    const offset = before.contextLength;
    return {
      kind,
      residuals,
      ...(span ? { range: { from: span.from - offset, to: span.to - offset } } : {}),
    };
  };

  const old = before.parse.source;
  if (!onlyChanged(old, after.parse.source, [...targets.values()])) return miss('text');

  // Ids are positions and can change, as when `at` is written before a matrix, so elements are paired in the
  // order they are drawn.
  const drawn = after.semantic.scene.elements;
  if (drawn.length !== elements.length || elements.some((e, i) => e.kind !== drawn[i]?.kind))
    return miss('shape');
  const grouped = bySource(elements);

  const oneElement = wanted.kind === 'label' || wanted.kind === 'free';
  const node = oneElement
    ? elements.find((e) => e.sourceRef.sourceId === wanted.sourceId)?.sourceRef.sourceSpan
    : undefined;
  const targetOf = (element: SceneElement): string | undefined => {
    if (oneElement) {
      // Its `label` and `pin` options are elements of their own, written inside the node.
      const { sourceId, sourceSpan } = element.sourceRef;
      const own = sourceId === wanted.sourceId || (!!node && within(sourceSpan, node));
      return own ? wanted.sourceId : undefined;
    }
    for (const [id, statement] of targets) {
      const { sourceId, sourceSpan } = element.sourceRef;
      if (sourceId === id || within(sourceSpan, statement.span)) return id;
    }
    return undefined;
  };
  const textOf = (source: string, span: TextRange): string => source.slice(span.from, span.to);
  const dependents = dependentsOf(before, statements, [...targets.values()]);
  const residuals = new Map<string, Point>();
  let off = false;

  for (const [, { list, next }] of pairs(grouped, elements, drawn)) {
    const target = targetOf(list[0] as SceneElement);
    const statement = innermost(statements, (list[0] as SceneElement).sourceRef.sourceSpan);
    if (target === undefined) {
      // What no statement draws, such as a background rectangle, follows the bounding box.
      if (!statement || dependents.has(statement)) continue;
      if (list.some((element, i) => !samePoints(element, next[i] as SceneElement, ZERO, STILL_PT)))
        return miss('unrelated');
      continue;
    }
    if (wanted.kind === 'label') {
      if (!list.every((e, i) => samePoints(e, next[i] as SceneElement, wanted.delta, tolerancePt)))
        return miss('slide');
      continue;
    }
    if (wanted.kind !== 'shift') continue;
    const delta = wanted.deltas.get(target) as Point;
    // An arrow between nodes that are moved has nothing of its own to write: it follows them.
    const unwritten =
      statement &&
      dependents.has(statement) &&
      !LITERAL.test(textOf(old, statement.span)) &&
      after.parse.source.includes(textOf(old, statement.span));
    for (const [i, element] of list.entries()) {
      const other = next[i] as SceneElement;
      if (unwritten || samePoints(element, other, delta, tolerancePt)) continue;
      const shift = commonShift(element, other, tolerancePt);
      if (!shift) return miss('part');
      const residual = { x: delta.x - shift.x, y: delta.y - shift.y };
      const known = residuals.get(target);
      if (known && !near(known, residual, tolerancePt * 2)) return miss('part');
      residuals.set(target, residual);
      off = true;
    }
  }
  if (off) return miss('off', residuals);
  if (wanted.kind === 'handle') {
    const handle = after.semantic.editHandles.filter(
      (h) => h.sourceRef.sourceId === wanted.sourceId,
    )[wanted.ordinal];
    if (!handle) return miss('shape');
    if (!near(handle.world, wanted.to, tolerancePt)) {
      const residual = { x: wanted.to.x - handle.world.x, y: wanted.to.y - handle.world.y };
      return miss('off', new Map([[wanted.sourceId, residual]]));
    }
  }
  if (wanted.kind === 'resize' && !resized(before, after, wanted, tolerancePt * 2))
    return miss('off');
  return undefined;
}

/** Each group of elements with the elements drawn in their places afterwards. */
function pairs(
  grouped: ReadonlyMap<string, readonly SceneElement[]>,
  before: readonly SceneElement[],
  after: readonly SceneElement[],
): [string, { list: readonly SceneElement[]; next: SceneElement[] }][] {
  const place = new Map(before.map((element, i) => [element, i]));
  return [...grouped].map(([id, list]) => [
    id,
    { list, next: list.map((element) => after[place.get(element) as number] as SceneElement) },
  ]);
}

const ZERO: Point = { x: 0, y: 0 };
/** A coordinate written in numbers or macros, which a move of the statement has to change. */
export const LITERAL = /\(\s*(?:[-+]\s*)?(?:\.?\d|\\)[^()]*[,:]/;

const near = (a: Point, b: Point, tolerance: number): boolean =>
  Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance;

const within = (inner: TextRange, outer: TextRange): boolean =>
  inner.from >= outer.from && inner.to <= outer.to;

/**
 * Whether the dragged side or corner of a resized element ended where it was let go. A node is never smaller than
 * its text, so a side that stops on the way there is right too.
 */
function resized(
  before: SessionSnapshot,
  after: SessionSnapshot,
  wanted: { sourceId: string; role: string; to: Point },
  tolerance: number,
): boolean {
  const a = before.bounds.get(wanted.sourceId);
  const b = after.bounds.get(wanted.sourceId);
  if (!a || !b) return false;
  const has = (side: string): boolean => wanted.role.includes(side);
  const sides: [boolean, number, number, number][] = [
    [has('left'), a.minX, b.minX, wanted.to.x],
    [has('right'), a.maxX, b.maxX, wanted.to.x],
    [has('top'), a.maxY, b.maxY, wanted.to.y],
    [has('bottom'), a.minY, b.minY, wanted.to.y],
  ];
  const dragged = sides.filter(([is]) => is);
  const landed = ([, , is, asked]: (typeof sides)[number]): boolean =>
    Math.abs(is - asked) <= tolerance;
  // Text, images and circles keep their shape, so one direction of a corner decides the other.
  const shape = (box: { minX: number; maxX: number; minY: number; maxY: number }): number =>
    (box.maxX - box.minX) / (box.maxY - box.minY);
  if (Math.abs(shape(a) / shape(b) - 1) < 0.01 && dragged.some(landed)) return true;
  return dragged.every((side) => {
    const [, was, is, asked] = side;
    return (
      landed(side) ||
      (is >= Math.min(was, asked) - tolerance && is <= Math.max(was, asked) + tolerance)
    );
  });
}

/** Whether every text of `before` outside the given statements is in `after`, in order. */
function onlyChanged(before: string, after: string, statements: readonly Statement[]): boolean {
  const spans = statements.map((s) => s.span).sort((a, b) => a.from - b.from);
  let at = 0;
  let found = 0;
  let first = true;
  for (const span of spans) {
    if (span.from < at) {
      at = Math.max(at, span.to);
      continue;
    }
    const kept = before.slice(at, span.from);
    const where = first ? (after.startsWith(kept) ? 0 : -1) : after.indexOf(kept, found);
    if (where < 0) return false;
    found = where + kept.length;
    at = span.to;
    first = false;
  }
  const rest = before.slice(at);
  return after.length - rest.length >= found && after.endsWith(rest);
}

function statementsOf(snapshot: SessionSnapshot): Statement[] {
  const all: Statement[] = [];
  const add = (list: readonly Statement[]): void => {
    for (const statement of list) {
      all.push(statement);
      add(statement.body ?? []);
    }
  };
  add(snapshot.parse.figure.body);
  return all;
}

/** The smallest statement that holds the span. */
function innermost(statements: readonly Statement[], span: TextRange): Statement | undefined {
  let best: Statement | undefined;
  for (const statement of statements) {
    if (!within(span, statement.span)) continue;
    if (!best || statement.span.to - statement.span.from <= best.span.to - best.span.from)
      best = statement;
  }
  return best;
}

function statementFor(
  statements: readonly Statement[],
  elements: readonly SceneElement[],
  id: string,
): Statement | undefined {
  const direct = statements.find((s) => s.id === id || s.items?.some((item) => item.id === id));
  if (direct) return direct;
  const element = elements.find((e) => e.sourceRef.sourceId === id);
  return element && innermost(statements, element.sourceRef.sourceSpan);
}

/**
 * The statements whose place follows from the moved ones: they name what those define, or stand on a chain or on
 * the bounding box.
 */
function dependentsOf(
  snapshot: SessionSnapshot,
  statements: readonly Statement[],
  moved: readonly Statement[],
): Set<Statement> {
  const source = snapshot.parse.source;
  const text = (s: Statement): string => source.slice(s.span.from, s.span.to);
  const names = new Map<Statement, Set<string>>();
  const define = (statement: Statement | undefined, name: string): void => {
    if (!statement) return;
    let own = names.get(statement);
    if (!own) names.set(statement, (own = new Set()));
    own.add(name);
  };
  for (const target of snapshot.semantic.nodeAnchorTargets) {
    const id = target.nodeSourceId;
    if (id === undefined) continue;
    define(statementFor(statements, snapshot.semantic.scene.elements, id), target.nodeName);
  }
  for (const statement of statements) {
    if (statement.body) continue;
    const written = text(statement);
    for (const match of written.matchAll(
      /(?:\bnode\b|\bcoordinate\b|\\node|\\coordinate|\\matrix)\s*(?:\[[^\]]*\]\s*)*\(([^)$]+)\)|\bname(?:\s+path)?\s*=\s*([^,\]\s][^,\]]*)/g,
    ))
      define(statement, (match[1] ?? match[2] ?? '').trim());
  }

  const found = new Set<Statement>();
  const known = new Set<string>();
  const queue = [...moved.flatMap((s) => statements.filter((t) => within(t.span, s.span)))];
  const chain = /\bon chain\b|\\chain\b|\bjoin\b/;
  const chained = queue.some((s) => chain.test(text(s)));
  for (const statement of statements) {
    if (statement.body) continue;
    const written = text(statement);
    if (
      /current (bounding box|page|path bounding box)/.test(written) ||
      (chained && chain.test(written))
    )
      found.add(statement);
  }
  queue.push(...found);
  for (let statement = queue.pop(); statement; statement = queue.pop()) {
    for (const name of names.get(statement) ?? []) {
      if (known.has(name)) continue;
      known.add(name);
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // `(a)`, `(a.north)`, `(a |- b)`, `(m-1-2)`, `right=of a`, `fit=(a)`, `of=a and b`.
      const uses = new RegExp(
        `\\(\\s*(?:[\\w ]+cs:\\s*(?:name\\s*=\\s*)?)?${escaped}\\s*(?=[.)\\-:]|\\s*[|-])|[|-]\\s*${escaped}\\s*[.)]|\\bof[\\s=]+${escaped}(?![\\w])|\\bof\\s*=[^,\\]]*\\band\\s+${escaped}(?![\\w])`,
      );
      for (const other of statements) {
        // A statement that names what it defines itself does not follow from that.
        if (other === statement || other.body || found.has(other) || !uses.test(text(other)))
          continue;
        found.add(other);
        queue.push(other);
      }
    }
  }
  return found;
}

function bySource(elements: readonly SceneElement[]): Map<string, SceneElement[]> {
  const grouped = new Map<string, SceneElement[]>();
  for (const element of elements) {
    const list = grouped.get(element.sourceRef.sourceId);
    if (list) list.push(element);
    else grouped.set(element.sourceRef.sourceId, [element]);
  }
  return grouped;
}

function pointsOf(element: SceneElement): Point[] {
  switch (element.kind) {
    case 'Path':
      return element.commands.flatMap((c) =>
        c.kind === 'Z' ? [] : c.kind === 'C' ? [c.c1, c.c2, c.to] : [c.to],
      );
    case 'Text':
      return [element.position];
    default:
      return [element.center];
  }
}

function samePoints(a: SceneElement, b: SceneElement, delta: Point, tolerance: number): boolean {
  const from = pointsOf(a);
  const to = pointsOf(b);
  return (
    from.length === to.length &&
    from.every((p, i) => near({ x: p.x + delta.x, y: p.y + delta.y }, to[i] as Point, tolerance))
  );
}

/** The one shift that turns `a` into `b`, if there is one. */
function commonShift(a: SceneElement, b: SceneElement, tolerance: number): Point | undefined {
  const first = pointsOf(a)[0];
  const image = pointsOf(b)[0];
  if (!first || !image) return undefined;
  const shift = { x: image.x - first.x, y: image.y - first.y };
  return samePoints(a, b, shift, tolerance) ? shift : undefined;
}
