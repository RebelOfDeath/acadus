// What a rendered picture consists of, in the terms a person or an agent uses: nodes, arrows, labels, images and
// loops, with their measured boxes. Lengths are TeX pt as printed by the picture, y pointing up.
import type { SceneElement } from '@tikz-editor/core/semantic/types';
import type { SessionSnapshot, TextRange } from './session';

export const PT_PER_CM = 28.4527559055;

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type ElementKind =
  'node' | 'label' | 'image' | 'arrow' | 'line' | 'shape' | 'loop' | 'other';

export interface ElementStyle {
  draw?: string;
  fill?: string;
  textColor?: string;
  lineWidthPt?: number;
  dashed?: boolean;
  /** Effective size, after any `scale` of the node. */
  fontSizePt?: number;
  rounded?: boolean;
  circle?: boolean;
  arrow?: 'start' | 'end' | 'both';
}

export interface DescribedElement {
  /** The source id of the engine. Positional: valid for this snapshot only. */
  id: string;
  kind: ElementKind;
  name?: string;
  text?: string;
  box: Box;
  style: ElementStyle;
  /** Names of the nodes a path starts and ends at, and of those it goes through. */
  from?: string;
  to?: string;
  via?: string[];
  /** Line in the document, from 1. */
  line: number;
  /** The id of the `scope` that holds the statement. */
  group?: string;
  /** Names of the nodes a `\foreach` made. */
  members?: string[];
  /** The statement, as offsets into the document. */
  range: TextRange;
}

/** One node as drawn. A loop or a path with several nodes has several. */
export interface DescribedNode {
  elementId: string;
  name?: string;
  text: string;
  box: Box;
  /** Where ink is: the box of a drawn or filled node, else the text. */
  ink: Box;
  drawn: boolean;
  filled: boolean;
  fill: string | null;
  circle: boolean;
  image: boolean;
  /** Set for `text width` nodes, whose box does not grow with a long word. */
  fixedWidth: boolean;
  textWidthPt: number;
  textHeightPt: number;
  fontSizePt: number;
  /** A label placed on a path, such as `node[above]{$z$}`. */
  onPath: boolean;
  /** Made by a `\foreach` or inside a matrix or tree: its place follows a rule. */
  generated: boolean;
}

export interface DescribedPath {
  elementId: string;
  /** Flattened, one list per subpath. */
  lines: { x: number; y: number }[][];
  arrow: boolean;
  /** Length of the smallest filled or open arrowhead with a size of its own (`Latex`, `Stealth`, `Triangle`). */
  headPt?: number;
  closed: boolean;
  drawn: boolean;
  fill: string | null;
  from?: string;
  to?: string;
  via: string[];
  /** The engine reported an error inside this statement, so what it drew may be wrong. */
  approximate: boolean;
}

export interface PictureDescription {
  elements: DescribedElement[];
  nodes: DescribedNode[];
  paths: DescribedPath[];
  bounds: Box;
  widthPt: number;
  heightPt: number;
}

const EMPTY_BOX: Box = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

export function unionBox(a: Box | undefined, b: Box): Box {
  if (!a) return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

const boxAround = (x: number, y: number, width: number, height: number): Box => ({
  minX: x - width / 2,
  minY: y - height / 2,
  maxX: x + width / 2,
  maxY: y + height / 2,
});

interface StatementInfo {
  from: number;
  to: number;
  group?: string;
}

/** Spans of every statement and path item by id, with the scope around each. */
function statementIndex(snapshot: SessionSnapshot): Map<string, StatementInfo> {
  const out = new Map<string, StatementInfo>();
  const visit = (node: unknown, group: string | undefined): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, group);
      return;
    }
    const record = node as {
      kind?: string;
      id?: string;
      span?: { from: number; to: number };
      body?: unknown;
      items?: unknown;
    };
    if (record.id && record.span && !out.has(record.id)) {
      out.set(record.id, {
        from: record.span.from,
        to: record.span.to,
        ...(group === undefined ? {} : { group }),
      });
    }
    const inner = record.kind === 'Scope' && record.id ? record.id : group;
    visit(record.body, inner);
    visit(record.items, group);
  };
  visit(snapshot.parse.figure.body, undefined);
  return out;
}

interface Point {
  x: number;
  y: number;
}

function flatten(element: SceneElement): Point[][] {
  if (element.kind !== 'Path') return [];
  const lines: Point[][] = [];
  let line: Point[] = [];
  let start: Point | undefined;
  let at: Point = { x: 0, y: 0 };
  for (const command of element.commands) {
    if (command.kind === 'M') {
      if (line.length > 1) lines.push(line);
      line = [command.to];
      start = command.to;
      at = command.to;
    } else if (command.kind === 'L' || command.kind === 'A') {
      line.push(command.to);
      at = command.to;
    } else if (command.kind === 'C') {
      for (let step = 1; step <= 16; step++) {
        const t = step / 16;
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
    } else if (start) {
      line.push(start);
      at = start;
    }
  }
  if (line.length > 1) lines.push(line);
  return lines;
}

/** Node names a path statement refers to, in the order it visits them. */
function references(source: string, names: ReadonlySet<string>): string[] {
  const out: string[] = [];
  // `node (x)` and `coordinate (x)` define a name, they do not refer to one.
  const code = source
    .replace(/(^|[^\\])%.*$/gm, '$1')
    .replace(/\b(node|coordinate)(\s*\[[^\]]*\])?\s*\([^()]*\)/g, '$1');
  for (const match of code.matchAll(
    /\(\s*([^()$,]+?)\s*\)|\bof\s*=?\s*([^,\]()]+?)\s*(?=[,\]])/g,
  )) {
    const raw = (match[1] ?? match[2] ?? '').trim();
    const name = names.has(raw) ? raw : raw.replace(/\.[^.]*$/, '').trim();
    if (names.has(name)) out.push(name);
    else {
      for (const part of raw.split(/\s*(?:\|-|-\|)\s*/)) {
        const piece = part.replace(/\.[^.]*$/, '').trim();
        if (names.has(piece)) out.push(piece);
      }
    }
  }
  return out;
}

const PLAIN_WHITE = new Set(['#ffffff', 'white']);
const visibleFill = (fill: string | null | undefined): string | null =>
  fill && fill !== 'none' && !PLAIN_WHITE.has(fill.toLowerCase()) ? fill : null;

const HEADS: ReadonlySet<string> = new Set(['latex', 'stealth', 'triangle', 'kite']);

const IMAGE = /\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/;

/**
 * Whether a `\foreach`, a pic or a macro made the element, so that its place follows a rule. A macro inside a
 * statement, such as `\acadusvalue` in the text of a node, does not count: that statement can be edited itself.
 */
function madeByRule(element: SceneElement, source: string): boolean {
  const { origin } = element;
  if (!origin) return false;
  if (origin.foreachStack.length > 0 || (origin.picStack?.length ?? 0) > 0) return true;
  const { from, to } = element.sourceRef.sourceSpan;
  const command = /^\\[A-Za-z@]+/.exec(source.slice(from, to))?.[0];
  return !!origin.macroStack?.some((frame) => frame.macroName === command);
}

export function describePicture(snapshot: SessionSnapshot): PictureDescription {
  const statements = statementIndex(snapshot);
  const offset = snapshot.contextLength;
  const full = snapshot.parse.source;
  const scene = snapshot.semantic.scene.elements;

  const anchors = snapshot.semantic.nodeAnchorTargets.filter((a) => a.anchor === 'center');
  const nodeNames = new Set(snapshot.semantic.nodeAnchorTargets.map((a) => a.nodeName));

  const nodes: DescribedNode[] = [];
  const shapes = new Map<string, SceneElement>();
  const textKeys = new Set<string>();
  const suffix = (element: SceneElement): string => element.id.slice(element.id.indexOf(':') + 1);
  for (const element of scene) {
    if (element.kind === 'Text') textKeys.add(suffix(element));
  }
  for (const element of scene) {
    if (element.kind !== 'Text' && textKeys.has(suffix(element))) {
      shapes.set(suffix(element), element);
    }
  }

  for (const element of scene) {
    if (element.kind !== 'Text') continue;
    const elementId = element.sourceRef.sourceId;
    const shape = shapes.get(suffix(element));
    const t = element.transform;
    const scale = t ? Math.sqrt(Math.abs(t.a * t.d - t.b * t.c)) : 1;
    const angle = t ? Math.atan2(t.b, t.a) : 0;
    const rawWidth = (element.nodeVisualWidth ?? element.textBlockWidth ?? 0) * scale;
    const rawHeight = (element.nodeVisualHeight ?? element.textBlockHeight ?? 0) * scale;
    const cos = Math.abs(Math.cos(angle));
    const sin = Math.abs(Math.sin(angle));
    const center = element.nodeVisualCenter ?? element.position;
    const box = boxAround(
      center.x,
      center.y,
      rawWidth * cos + rawHeight * sin,
      rawWidth * sin + rawHeight * cos,
    );
    const textWidth = (element.textBlockWidth ?? 0) * scale;
    const textHeight = (element.textBlockHeight ?? 0) * scale;
    const textBox = boxAround(
      element.position.x,
      element.position.y,
      textWidth * cos + textHeight * sin,
      textWidth * sin + textHeight * cos,
    );
    const drawn = !!shape && !!shape.style.stroke && shape.style.stroke !== 'none';
    const fill = visibleFill(shape?.style.fill);
    const filled = !!shape && !!shape.style.fill && shape.style.fill !== 'none';
    const sameStatement = anchors.filter((a) => a.nodeSourceId === elementId);
    // A `\foreach` names its nodes under the statement inside the loop, so those are found by their place.
    const generated = madeByRule(element, full);
    const named = (generated ? anchors : sameStatement).find(
      (a) => Math.hypot(a.world.x - center.x, a.world.y - center.y) < 0.5,
    );
    const itemId = element.id.match(/(node:\d+:\d+)$/)?.[1];
    const name =
      named?.nodeName ??
      (sameStatement.length === 1 && !generated ? sameStatement[0]?.nodeName : undefined);
    nodes.push({
      elementId,
      ...(name === undefined ? {} : { name }),
      text: element.text,
      box,
      ink: drawn || filled ? box : textBox,
      drawn,
      filled,
      fill,
      circle: shape?.kind === 'Circle' || shape?.kind === 'Ellipse',
      image: IMAGE.test(element.text),
      fixedWidth: element.textHasFixedWidth === true,
      textWidthPt: textWidth,
      textHeightPt: textHeight,
      fontSizePt: element.style.fontSize * scale,
      onPath: !!element.pathAttachment || (!!itemId && elementId === itemId),
      generated: generated || !!element.matrixCell || !!element.treeChild,
    });
  }

  const errors = [...snapshot.parse.diagnostics, ...snapshot.semantic.diagnostics].filter(
    (d) => d.severity === 'error' || d.severity === 'warning',
  );
  // A name the engine could not place puts whatever leans on it somewhere else, here or further down.
  const unplaced = errors.some((d) =>
    String(d.code ?? d.message).includes('unknown-named-coordinate'),
  );

  const paths: DescribedPath[] = [];
  const nodeShapeIds = new Set([...shapes.values()].map((s) => s.id));
  for (const element of scene) {
    if (element.kind !== 'Path' || nodeShapeIds.has(element.id) || element.adornment) continue;
    const elementId = element.sourceRef.sourceId;
    const info = statements.get(elementId);
    const refs = info ? references(full.slice(info.from, info.to), nodeNames) : [];
    const tipped = (marker: typeof element.style.markerStart): boolean =>
      !!marker && marker.tips.length > 0;
    // Computer Modern's `->`, bars and hooks are excluded: their `length` is not what a reader sees.
    const heads = [element.style.markerStart, element.style.markerEnd]
      .flatMap((marker) => marker?.tips ?? [])
      .filter((tip) => HEADS.has(tip.kind))
      .map((tip) => tip.length);
    paths.push({
      elementId,
      ...(heads.length > 0 ? { headPt: Math.min(...heads) } : {}),
      lines: flatten(element),
      arrow: tipped(element.style.markerStart) || tipped(element.style.markerEnd),
      closed: element.commands.some((c) => c.kind === 'Z'),
      drawn: !!element.style.stroke && element.style.stroke !== 'none',
      fill: visibleFill(element.style.fill),
      ...(refs.length > 1 ? { from: refs[0]!, to: refs[refs.length - 1]! } : {}),
      via: refs.slice(1, -1),
      approximate:
        unplaced ||
        (!!info && errors.some((d) => d.span.from >= info.from && d.span.from < info.to)),
    });
  }

  const bySource = new Map<string, SceneElement[]>();
  for (const element of scene) {
    if (element.adornment) continue;
    const list = bySource.get(element.sourceRef.sourceId);
    if (list) list.push(element);
    else bySource.set(element.sourceRef.sourceId, [element]);
  }

  const lineStarts: number[] = [0];
  for (let i = offset; i < full.length; i++) {
    if (full.charCodeAt(i) === 10) lineStarts.push(i + 1 - offset);
  }
  const lineAt = (position: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle]! <= position) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };

  const elements: DescribedElement[] = [];
  for (const [id, list] of bySource) {
    const info = statements.get(id);
    const spanFrom = info?.from ?? Math.min(...list.map((e) => e.sourceRef.sourceSpan.from));
    const spanTo = info?.to ?? Math.max(...list.map((e) => e.sourceRef.sourceSpan.to));
    // Elements of the context (styles and pictures of the preamble) are not part of this document.
    if (spanFrom < offset) continue;
    const own = nodes.filter((n) => n.elementId === id);
    const drawnPaths = paths.filter((p) => p.elementId === id);
    let box: Box | undefined;
    for (const node of own) box = unionBox(box, node.box);
    const engineBox = snapshot.bounds.get(id);
    if (engineBox && (own.length === 0 || drawnPaths.length > 0)) box = unionBox(box, engineBox);
    const loop =
      id.startsWith('foreach:') ||
      own.some((n) => n.generated) ||
      list.some((e) => madeByRule(e, full));
    const first = own[0];
    const path = drawnPaths[0];
    const main = list.find((e) => e.kind !== 'Text') ?? list[0]!;
    let kind: ElementKind = 'other';
    if (loop) kind = 'loop';
    else if (drawnPaths.length > 0) {
      if (drawnPaths.some((p) => p.arrow)) kind = 'arrow';
      else if (path!.closed) kind = 'shape';
      else kind = 'line';
    } else if (first) {
      if (first.image) kind = 'image';
      else kind = first.onPath ? 'label' : 'node';
    } else if (main.kind === 'Circle' || main.kind === 'Ellipse') kind = 'shape';

    const s = main.style;
    const textElement = list.find((e) => e.kind === 'Text');
    const style: ElementStyle = {};
    const nodeKind = kind === 'node' || kind === 'label' || kind === 'image';
    if (!nodeKind || first?.drawn) {
      if (s.stroke && s.stroke !== 'none') style.draw = s.stroke;
    }
    if (s.fill && s.fill !== 'none' && (!nodeKind || first?.filled)) style.fill = s.fill;
    if (style.draw) {
      style.lineWidthPt = s.lineWidth;
      if (s.dashArray && s.dashArray.length > 0) style.dashed = true;
    }
    if (s.roundedCorners) style.rounded = true;
    if (first && textElement) {
      style.fontSizePt = first.fontSizePt;
      const color = textElement.style.textColor;
      if (color && color !== 'black' && color !== '#000000') style.textColor = color;
      if (first.circle) style.circle = true;
    }
    if (path?.arrow && main.kind === 'Path') {
      const start = !!s.markerStart?.tips.length;
      const end = !!s.markerEnd?.tips.length;
      if (start || end) style.arrow = start && end ? 'both' : start ? 'start' : 'end';
    }
    const image = first?.image ? first.text.match(IMAGE)?.[1] : undefined;
    const names = own.flatMap((n) => (n.name === undefined ? [] : [n.name]));
    // As written: a value of the paper shows as `\acadusvalue{...}`, so setting the text can keep it.
    const written = textElement?.origin?.macroStack && textElement.textSourceSpan;
    const text =
      kind === 'image'
        ? image
        : kind === 'loop'
          ? undefined
          : written
            ? full.slice(written.from, written.to)
            : own.map((n) => n.text).find(Boolean);
    elements.push({
      id,
      kind,
      ...(kind !== 'loop' && names.length > 0 && drawnPaths.length === 0
        ? { name: names[0]! }
        : {}),
      ...(text ? { text } : {}),
      box: box ?? EMPTY_BOX,
      style,
      ...(path?.from === undefined ? {} : { from: path.from }),
      ...(path?.to === undefined ? {} : { to: path.to }),
      ...(path && path.via.length > 0 ? { via: path.via } : {}),
      line: lineAt(spanFrom - offset),
      ...(info?.group === undefined ? {} : { group: info.group }),
      ...(kind === 'loop' && names.length > 0 ? { members: names } : {}),
      range: { from: spanFrom - offset, to: spanTo - offset },
    });
  }
  elements.sort((a, b) => a.range.from - b.range.from);

  const bounds = snapshot.semantic.scene.bounds ?? EMPTY_BOX;
  return {
    elements,
    nodes,
    paths,
    bounds,
    widthPt: bounds.maxX - bounds.minX,
    heightPt: bounds.maxY - bounds.minY,
  };
}
