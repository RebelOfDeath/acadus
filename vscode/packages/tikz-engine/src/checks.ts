// Faults of a paper figure that can be measured. Each rule prefers silence over a wrong alarm: a finding names
// what a reader would see, not every unusual construction.
import {
  type Box,
  type DescribedNode,
  type DescribedPath,
  type PictureDescription,
  PT_PER_CM,
} from './describe';

/** An operation of the edit tool that would remove a finding. */
export type FixOperation = Record<string, unknown> & { op: string };

export interface Finding {
  check:
    | 'overlap'
    | 'text-overflow'
    | 'line-through-node'
    | 'nearly-aligned'
    | 'uneven-gaps'
    | 'small-text'
    | 'too-wide'
    | 'greyscale'
    | 'thin-line'
    | 'tight-padding'
    | 'crowded'
    | 'small-arrowhead';
  severity: 'problem' | 'warning' | 'note';
  message: string;
  /** Node names, or element ids for unnamed ones. */
  elements: string[];
  /** How far off, in cm, or the text size in pt for `small-text`. */
  amount?: number;
  fix?: FixOperation;
}

export interface CheckOptions {
  /** Width of the column or text block the picture is printed in. Without it the width is not judged. */
  columnWidthPt?: number;
  /** Factor the picture is scaled by when printed (`\resizebox`, `\scalebox`). 1 when it is printed as is. */
  printScale?: number;
}

// Every threshold of the checks. The text sizes are those a survey of 213 diagrams in NeurIPS, ICML, ICLR, ICSE
// and FSE papers recommends: a warning below 7 pt of printed text, a problem below 6 pt.

const SMALL_FONT_PT = 7;
const MIN_FONT_PT = 6;
/** Nodes whose centres differ by less than this across a row or column were probably meant to line up. */
const NEARLY_PT = 0.15 * PT_PER_CM;
/** Positions this close are the same. */
const EXACT_PT = 0.3;
/** Less than this is not seen on paper; nodes aligned on their baselines differ by about as much. */
const VISIBLE_PT = 1.2;
/** Outlines that cross by less than this in either direction do not overlap. */
const MIN_OVERLAP_PT = 1;
/** The mean width of a letter in em, on the low side, and the excess over the text width that is reported. */
const LETTER_EM = 0.42;
const OVERFLOW_FACTOR = 1.15;
/** An arrow has to run further than this through a node, whose outline is first shrunk by `GRAZE_PT`. */
const MIN_THROUGH_PT = 2;
const GRAZE_PT = 1.5;
/** Gaps of a row that differ by more than this are uneven, unless one is `GROUP_RATIO` times another. */
const UNEVEN_PT = 0.1 * PT_PER_CM;
const GROUP_RATIO = 1.6;
/** Fills this close, whose lightness differs by less and whose hue differs by more, are one grey in print. */
const ADJACENT_PT = PT_PER_CM;
const MIN_LIGHTNESS_STEP = 4;
const MIN_HUE_STEP = 40;
// From the same survey, all as printed: connectors below 0.4 pt (TikZ's default, so only thinner settings or a
// scaled picture; its least certain measurement, hence a note), padding in a bordered box below 2 pt at the sides
// or 1.5 pt above and below (the narrowest tenth of published figures), bordered boxes less than 5 pt apart (the
// closest tenth) and arrowheads shorter than 3 pt (the shortest quarter).
const MIN_LINE_PT = 0.39;
const MIN_PADDING_X_PT = 1.95;
const MIN_PADDING_Y_PT = 1.45;
const MIN_GAP_PT = 4.9;
const MIN_HEAD_PT = 2.95;
/** Boxes closer than this touch on purpose, as cells of one bar do. */
const TOUCHING_PT = 0.6;
/** Lighter strokes than this are guides and decoration, where a fine line is a choice. */
const GUIDE_LIGHTNESS = 65;

const cm = (pt: number): number => Math.round((pt / PT_PER_CM) * 100) / 100;
const ref = (node: DescribedNode): string => node.name ?? node.elementId;
const shown = (node: DescribedNode): string =>
  node.name ?? (node.text ? `"${node.text.slice(0, 30)}"` : node.elementId);
const width = (box: Box): number => box.maxX - box.minX;
const height = (box: Box): number => box.maxY - box.minY;
const middleX = (box: Box): number => (box.minX + box.maxX) / 2;
const middleY = (box: Box): number => (box.minY + box.maxY) / 2;
const boxed = (node: DescribedNode): boolean => node.drawn || node.filled;

function contains(outer: Box, inner: Box, slack = 0.5): boolean {
  return (
    inner.minX >= outer.minX - slack &&
    inner.maxX <= outer.maxX + slack &&
    inner.minY >= outer.minY - slack &&
    inner.maxY <= outer.maxY + slack
  );
}

/** A badge or tab that sits on the border of a larger node. */
function onBorder(small: Box, large: Box): boolean {
  const x = middleX(small);
  const y = middleY(small);
  const nearX = Math.abs(x - large.minX) < 2 || Math.abs(x - large.maxX) < 2;
  const nearY = Math.abs(y - large.minY) < 2 || Math.abs(y - large.maxY) < 2;
  return nearX || nearY;
}

/** Copies of one shape shifted a little, which draw a stack of layers. */
function stacked(a: DescribedNode, b: DescribedNode): boolean {
  if (!boxed(a) || !boxed(b)) return false;
  if (Math.abs(width(a.box) - width(b.box)) > 1 || Math.abs(height(a.box) - height(b.box)) > 1) {
    return false;
  }
  const dx = Math.abs(middleX(a.box) - middleX(b.box));
  const dy = Math.abs(middleY(a.box) - middleY(b.box));
  return dx < 0.5 * width(a.box) && dy < 0.5 * height(a.box) && dx > EXACT_PT && dy > EXACT_PT;
}

function overlaps(picture: PictureDescription): Finding[] {
  const out: Finding[] = [];
  const nodes = picture.nodes.filter((n) => n.text !== '' || boxed(n));
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      const x = Math.min(a.ink.maxX, b.ink.maxX) - Math.max(a.ink.minX, b.ink.minX);
      const y = Math.min(a.ink.maxY, b.ink.maxY) - Math.max(a.ink.minY, b.ink.minY);
      if (x <= MIN_OVERLAP_PT || y <= MIN_OVERLAP_PT) continue;
      if (contains(a.ink, b.ink) || contains(b.ink, a.ink) || stacked(a, b)) continue;
      const areaA = width(a.ink) * height(a.ink);
      const areaB = width(b.ink) * height(b.ink);
      const [small, large] = areaA <= areaB ? [a, b] : [b, a];
      if (boxed(large) && Math.min(areaA, areaB) < 0.25 * Math.max(areaA, areaB)) {
        if (onBorder(small.ink, large.ink)) continue;
      }
      if (a.circle && b.circle) {
        const distance = Math.hypot(
          middleX(a.box) - middleX(b.box),
          middleY(a.box) - middleY(b.box),
        );
        if (distance >= (width(a.box) + width(b.box)) / 2 - 1) continue;
      }
      // Separate the second along the axis where less is needed.
      const horizontal = x <= y;
      const sign = horizontal
        ? Math.sign(middleX(b.box) - middleX(a.box)) || 1
        : Math.sign(middleY(b.box) - middleY(a.box)) || 1;
      const distance = Math.ceil((cm(horizontal ? x : y) + 0.2) * 20) / 20;
      const movable = !b.generated && !b.onPath;
      out.push({
        check: 'overlap',
        severity: 'problem',
        message: `${shown(a)} and ${shown(b)} overlap by ${cm(x)} cm horizontally and ${cm(y)} cm vertically.`,
        elements: [ref(a), ref(b)],
        amount: cm(Math.min(x, y)),
        ...(movable
          ? {
              fix: {
                op: 'move',
                element: ref(b),
                by: horizontal ? { x: sign * distance, y: 0 } : { x: 0, y: sign * distance },
              },
            }
          : {}),
      });
    }
  }
  return out;
}

/** A rough width of the longest word, on the low side, so that only clear cases are reported. */
function longestWordPt(text: string, fontSizePt: number): number {
  const plain = text
    .replace(/\$[^$]*\$/g, ' ')
    .replace(/\\\\|~/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}]/g, '');
  const longest = plain.split(/[\s-]+/).reduce((most, word) => Math.max(most, word.length), 0);
  return longest * LETTER_EM * fontSizePt;
}

/** The rectangles drawn as paths (`\draw ... rectangle`). */
function rectangles(picture: PictureDescription): { id: string; box: Box }[] {
  const out: { id: string; box: Box }[] = [];
  for (const path of picture.paths) {
    if (!path.closed || (!path.drawn && !path.fill)) continue;
    for (const line of path.lines) {
      if (line.length < 4 || line.length > 6) continue;
      const xs = [...new Set(line.map((p) => Math.round(p.x * 10)))];
      const ys = [...new Set(line.map((p) => Math.round(p.y * 10)))];
      if (xs.length !== 2 || ys.length !== 2) continue;
      out.push({
        id: path.elementId,
        box: {
          minX: Math.min(...xs) / 10,
          maxX: Math.max(...xs) / 10,
          minY: Math.min(...ys) / 10,
          maxY: Math.max(...ys) / 10,
        },
      });
    }
  }
  return out;
}

function textOverflow(picture: PictureDescription): Finding[] {
  const out: Finding[] = [];
  const rects = rectangles(picture);
  for (const node of picture.nodes) {
    if (node.fixedWidth && !node.image) {
      const word = longestWordPt(node.text, node.fontSizePt);
      if (word > node.textWidthPt * OVERFLOW_FACTOR) {
        out.push({
          check: 'text-overflow',
          severity: 'warning',
          message: `A word in ${shown(node)} is about ${cm(word)} cm long and its text width is ${cm(node.textWidthPt)} cm, so it may stick out of the node.`,
          elements: [ref(node)],
          amount: cm(word - node.textWidthPt),
          fix: {
            op: 'setStyle',
            element: ref(node),
            set: { 'text width': `${Math.ceil(cm(word * 1.2) * 10) / 10}cm` },
          },
        });
      }
    }
    if (boxed(node) || node.onPath || !node.text || node.image) continue;
    for (const rect of rects) {
      const x = middleX(node.ink);
      const y = middleY(node.ink);
      const within =
        x > rect.box.minX && x < rect.box.maxX && y > rect.box.minY && y < rect.box.maxY;
      if (!within || width(node.ink) <= width(rect.box) + 1) continue;
      if (height(rect.box) < height(node.ink) * 0.8) continue;
      out.push({
        check: 'text-overflow',
        severity: 'problem',
        message: `The text of ${shown(node)} is ${cm(width(node.ink))} cm wide and sits in a rectangle ${cm(width(rect.box))} cm wide.`,
        elements: [ref(node), rect.id],
        amount: cm(width(node.ink) - width(rect.box)),
      });
      break;
    }
  }
  return out;
}

/** Length of the part of the segment inside the box (Liang-Barsky). */
function inside(a: { x: number; y: number }, b: { x: number; y: number }, box: Box): number {
  let from = 0;
  let to = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [
    [-dx, a.x - box.minX],
    [dx, box.maxX - a.x],
    [-dy, a.y - box.minY],
    [dy, box.maxY - a.y],
  ] as const) {
    if (p === 0) {
      if (q < 0) return 0;
      continue;
    }
    const t = q / p;
    if (p < 0) from = Math.max(from, t);
    else to = Math.min(to, t);
  }
  return to > from ? (to - from) * Math.hypot(dx, dy) : 0;
}

function distanceToLine(x: number, y: number, path: DescribedPath): number {
  let best = Infinity;
  for (const line of path.lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!;
      const b = line[i]!;
      const length = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = length
        ? Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / length))
        : 0;
      best = Math.min(best, Math.hypot(x - a.x - t * (b.x - a.x), y - a.y - t * (b.y - a.y)));
    }
  }
  return best;
}

const statementOf = (id: string): string => id.split(':')[1] ?? id;

function linesThroughNodes(picture: PictureDescription): Finding[] {
  const out: Finding[] = [];
  for (const path of picture.paths) {
    if (!path.drawn || path.closed || path.approximate) continue;
    if (!path.arrow && path.from === undefined) continue;
    const ends = path.lines.flatMap((line) => [line[0]!, line[line.length - 1]!]);
    for (const node of picture.nodes) {
      if (!node.text && !boxed(node)) continue;
      const own = [path.from, path.to, ...path.via];
      if (node.name !== undefined && own.includes(node.name)) continue;
      if (node.onPath && statementOf(node.elementId) === statementOf(path.elementId)) continue;
      const grown = {
        minX: node.box.minX - 2,
        minY: node.box.minY - 2,
        maxX: node.box.maxX + 2,
        maxY: node.box.maxY + 2,
      };
      // An arrow that starts or ends at or inside a node belongs to it.
      if (
        ends.some(
          (p) => p.x >= grown.minX && p.x <= grown.maxX && p.y >= grown.minY && p.y <= grown.maxY,
        )
      ) {
        continue;
      }
      // A filled, borderless node centred on the line is a label written on it.
      if (node.filled && !node.drawn) {
        if (distanceToLine(middleX(node.box), middleY(node.box), path) < 1.5) continue;
      }
      const shrunk = {
        minX: node.ink.minX + GRAZE_PT,
        minY: node.ink.minY + GRAZE_PT,
        maxX: node.ink.maxX - GRAZE_PT,
        maxY: node.ink.maxY - GRAZE_PT,
      };
      let length = 0;
      for (const line of path.lines) {
        for (let i = 1; i < line.length; i++) length += inside(line[i - 1]!, line[i]!, shrunk);
      }
      if (length <= MIN_THROUGH_PT) continue;
      const what = path.arrow ? 'arrow' : 'line';
      const between =
        path.from !== undefined && path.to !== undefined
          ? ` from ${path.from} to ${path.to}`
          : ` (${path.elementId})`;
      out.push({
        check: 'line-through-node',
        severity: 'problem',
        message: `The ${what}${between} passes through ${shown(node)}. Route it around with |- or -|, a bend or a coordinate, or move the node.`,
        elements: [path.elementId, ref(node)],
        amount: cm(length),
      });
    }
  }
  return out;
}

function boundsOf(points: readonly { x: number; y: number }[]): Box {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

const placed = (picture: PictureDescription): DescribedNode[] =>
  picture.nodes.filter((n) => boxed(n) && !n.generated && !n.onPath);

function nearlyAligned(picture: PictureDescription): Finding[] {
  const out: Finding[] = [];
  const nodes = placed(picture);
  for (const axis of ['x', 'y'] as const) {
    const center = axis === 'x' ? middleX : middleY;
    const low = (b: Box): number => (axis === 'x' ? b.minX : b.minY);
    const high = (b: Box): number => (axis === 'x' ? b.maxX : b.maxY);
    const reported = new Set<DescribedNode>();
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]!;
        const b = nodes[j]!;
        if (reported.has(a) || reported.has(b)) continue;
        const d = Math.abs(center(a.box) - center(b.box));
        if (d <= VISIBLE_PT || d >= NEARLY_PT) continue;
        // Aligned on an edge on purpose.
        if (
          Math.abs(low(a.box) - low(b.box)) <= EXACT_PT ||
          Math.abs(high(a.box) - high(b.box)) <= EXACT_PT
        ) {
          continue;
        }
        if (contains(a.box, b.box) || contains(b.box, a.box) || stacked(a, b)) continue;
        reported.add(b);
        out.push({
          check: 'nearly-aligned',
          severity: 'warning',
          message: `${shown(a)} and ${shown(b)} are ${cm(d)} cm off being in one ${axis === 'x' ? 'column' : 'row'}.`,
          elements: [ref(a), ref(b)],
          amount: cm(d),
          fix: {
            op: 'align',
            elements: [ref(a), ref(b)],
            how: axis === 'x' ? 'center' : 'middle',
          },
        });
      }
    }
  }
  return out;
}

function unevenGaps(picture: PictureDescription): Finding[] {
  const out: Finding[] = [];
  const nodes = placed(picture);
  const frames = [
    ...picture.nodes.filter(boxed).map((n) => n.box),
    ...picture.paths.filter((p) => p.closed).map((p) => boundsOf(p.lines.flat())),
  ];
  for (const axis of ['x', 'y'] as const) {
    const across = axis === 'x' ? middleY : middleX;
    const along = axis === 'x' ? middleX : middleY;
    const low = (b: Box): number => (axis === 'x' ? b.minX : b.minY);
    const high = (b: Box): number => (axis === 'x' ? b.maxX : b.maxY);
    const used = new Set<DescribedNode>();
    for (const first of nodes) {
      if (used.has(first)) continue;
      const line = nodes
        .filter((n) => Math.abs(across(n.box) - across(first.box)) <= EXACT_PT)
        .sort((a, b) => along(a.box) - along(b.box));
      for (const n of line) used.add(n);
      if (line.length < 3) continue;
      // A frame around part of the row sets it off from the rest on purpose.
      const grouped = frames.some((frame) => {
        const held = line.filter((n) => n.box !== frame && contains(frame, n.box)).length;
        return held > 0 && held < line.length;
      });
      if (grouped) continue;
      const gaps = line.slice(1).map((n, i) => low(n.box) - high(line[i]!.box));
      const steps = line.slice(1).map((n, i) => along(n.box) - along(line[i]!.box));
      const min = Math.min(...gaps);
      const max = Math.max(...gaps);
      // Equal distances between centres are a grid on purpose; a much larger gap separates groups.
      if (min <= 0 || max - min <= UNEVEN_PT || max >= GROUP_RATIO * min) continue;
      if (Math.max(...steps) - Math.min(...steps) <= 1) continue;
      out.push({
        check: 'uneven-gaps',
        severity: 'warning',
        message: `The gaps in the ${axis === 'x' ? 'row' : 'column'} ${line.map(shown).join(', ')} range from ${cm(min)} to ${cm(max)} cm.`,
        elements: line.map(ref),
        amount: cm(max - min),
        fix: {
          op: 'distribute',
          elements: line.map(ref),
          axis: axis === 'x' ? 'horizontal' : 'vertical',
        },
      });
    }
  }
  return out;
}

function smallText(picture: PictureDescription, scale: number): Finding[] {
  const bySize = new Map<number, DescribedNode[]>();
  for (const node of picture.nodes) {
    if (!node.text || node.image) continue;
    const size = Math.round(node.fontSizePt * scale * 10) / 10;
    if (size >= SMALL_FONT_PT) continue;
    bySize.set(size, [...(bySize.get(size) ?? []), node]);
  }
  return [...bySize].map(([size, nodes]) => ({
    check: 'small-text' as const,
    severity: size < MIN_FONT_PT ? ('problem' as const) : ('warning' as const),
    message: `${nodes.map(shown).join(', ')} print${nodes.length === 1 ? 's' : ''} at ${size} pt, below ${size < MIN_FONT_PT ? MIN_FONT_PT : SMALL_FONT_PT} pt${scale === 1 ? '' : ` after the picture is scaled by ${Math.round(scale * 100) / 100}`}.`,
    elements: nodes.map(ref),
    amount: size,
    ...(scale === 1 && nodes.length === 1 && !nodes[0]!.generated && !nodes[0]!.onPath
      ? { fix: { op: 'setStyle', element: ref(nodes[0]!), set: { font: '\\footnotesize' } } }
      : {}),
  }));
}

const tenth = (pt: number): number => Math.round(pt * 10) / 10;

function thinLines(picture: PictureDescription, scale: number): Finding[] {
  const thin = picture.elements.filter((element) => {
    const { draw, lineWidthPt } = element.style;
    // Fine borders and the dividers of grids are a style; a connector that fades loses the meaning.
    const connector = element.kind === 'arrow' || element.from !== undefined;
    if (!connector || !draw || lineWidthPt === undefined) return false;
    const color = rgb(draw);
    if (color && lightness(color) > GUIDE_LIGHTNESS) return false;
    return lineWidthPt * scale < MIN_LINE_PT;
  });
  if (thin.length === 0) return [];
  const least = Math.min(...thin.map((e) => e.style.lineWidthPt! * scale));
  const names = thin.map((e) => e.name ?? e.id);
  return [
    {
      check: 'thin-line',
      severity: 'note',
      message: `${names.join(', ')} ${thin.length === 1 ? 'has a line' : 'have lines'} thinner than 0.4 pt in print, down to ${Math.round(least * 100) / 100} pt, which may fade.`,
      elements: names,
      amount: Math.round(least * 100) / 100,
    },
  ];
}

function tightPadding(picture: PictureDescription, scale: number): Finding[] {
  const out: Finding[] = [];
  for (const node of picture.nodes) {
    // Without a border, as with a highlighted line of code, the text has no edge to run into.
    if (!node.drawn || !node.text || node.image || node.circle || node.onPath) continue;
    if (node.generated || node.textWidthPt <= 0 || node.textHeightPt <= 0) continue;
    const x = ((width(node.box) - node.textWidthPt) / 2) * scale;
    const y = ((height(node.box) - node.textHeightPt) / 2) * scale;
    // A negative value means the box does not hold its text, which is for another check or a rotation.
    const sides = x >= 0 && x < MIN_PADDING_X_PT;
    const ends = y >= 0 && y < MIN_PADDING_Y_PT;
    if (!sides && !ends) continue;
    const least = tenth(sides ? x : y);
    out.push({
      check: 'tight-padding',
      severity: 'warning',
      message: `The text of ${shown(node)} is ${least} pt from the ${sides ? 'sides' : 'top and bottom'} of its box.`,
      elements: [ref(node)],
      amount: least,
      fix: { op: 'setStyle', element: ref(node), set: { 'inner sep': '3pt' } },
    });
  }
  return out;
}

function crowded(picture: PictureDescription, scale: number): Finding[] {
  const boxes = placed(picture).filter((n) => n.drawn && n.text !== '');
  // Equal boxes set close are one list or one bar, on purpose.
  const equal = (a: DescribedNode, b: DescribedNode): boolean =>
    a.fill === b.fill &&
    Math.abs(width(a.box) - width(b.box)) <= 1 &&
    Math.abs(height(a.box) - height(b.box)) <= 1;
  const out: Finding[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const x = Math.max(a.box.minX - b.box.maxX, b.box.minX - a.box.maxX);
      const y = Math.max(a.box.minY - b.box.maxY, b.box.minY - a.box.maxY);
      // Neighbours face each other: they are apart along one axis and share a stretch of the other.
      const gap = x > 0 && y < 0 ? x : y > 0 && x < 0 ? y : 0;
      if (gap <= TOUCHING_PT || gap * scale >= MIN_GAP_PT || equal(a, b)) continue;
      out.push({
        check: 'crowded',
        severity: 'warning',
        message: `${shown(a)} and ${shown(b)} are only ${tenth(gap * scale)} pt apart.`,
        elements: [ref(a), ref(b)],
        amount: tenth(gap * scale),
      });
    }
  }
  return out;
}

function smallArrowheads(picture: PictureDescription, scale: number): Finding[] {
  const small = picture.paths.filter(
    (p) => p.headPt !== undefined && p.headPt * scale < MIN_HEAD_PT,
  );
  if (small.length === 0) return [];
  const least = tenth(Math.min(...small.map((p) => p.headPt! * scale)));
  return [
    {
      check: 'small-arrowhead',
      severity: 'warning',
      message: `${small.length === 1 ? 'An arrowhead prints' : `${small.length} arrows have heads that print`} ${least} pt long, which is hard to see. Use 4 pt, for example >={Latex[length=4pt]}.`,
      elements: [...new Set(small.map((p) => p.elementId))],
      amount: least,
    },
  ];
}

function tooWide(picture: PictureDescription, options: CheckOptions): Finding[] {
  const column = options.columnWidthPt;
  const printed = picture.widthPt * (options.printScale ?? 1);
  if (column === undefined || printed <= column + 1) return [];
  return [
    {
      check: 'too-wide',
      severity: 'problem',
      message: `The picture is ${cm(printed)} cm wide and the column is ${cm(column)} cm. Shorten the gaps or the labels, or stack the parts.`,
      elements: [],
      amount: cm(printed - column),
    },
  ];
}

function rgb(color: string): [number, number, number] | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return undefined;
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/** CIE lightness, 0 to 100: what is left of a colour in a greyscale print. */
function lightness([r, g, b]: [number, number, number]): number {
  const linear = (v: number): number =>
    v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  const y = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y;
}

function greyscale(picture: PictureDescription): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  const nodes = picture.nodes.filter((n) => n.fill !== null);
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      const first = rgb(a.fill!);
      const second = rgb(b.fill!);
      if (!first || !second) continue;
      const key = [a.fill, b.fill].sort().join();
      if (seen.has(key)) continue;
      const gapX = Math.max(a.box.minX - b.box.maxX, b.box.minX - a.box.maxX, 0);
      const gapY = Math.max(a.box.minY - b.box.maxY, b.box.minY - a.box.maxY, 0);
      if (Math.hypot(gapX, gapY) > ADJACENT_PT) continue;
      const hue = Math.hypot(
        first[0] - first[1] - (second[0] - second[1]),
        first[1] - first[2] - (second[1] - second[2]),
      );
      const difference = Math.abs(lightness(first) - lightness(second));
      if (hue < MIN_HUE_STEP || difference >= MIN_LIGHTNESS_STEP) continue;
      seen.add(key);
      out.push({
        check: 'greyscale',
        severity: 'note',
        message: `The fills of ${shown(a)} (${a.fill}) and ${shown(b)} (${b.fill}) look the same in greyscale. Make one darker if the colour carries meaning.`,
        elements: [ref(a), ref(b)],
      });
    }
  }
  return out;
}

export function checkPicture(picture: PictureDescription, options: CheckOptions = {}): Finding[] {
  return [
    ...tooWide(picture, options),
    ...overlaps(picture),
    ...textOverflow(picture),
    ...linesThroughNodes(picture),
    ...smallText(picture, options.printScale ?? 1),
    ...tightPadding(picture, options.printScale ?? 1),
    ...crowded(picture, options.printScale ?? 1),
    ...smallArrowheads(picture, options.printScale ?? 1),
    ...thinLines(picture, options.printScale ?? 1),
    ...nearlyAligned(picture),
    ...unevenGaps(picture),
    ...greyscale(picture),
  ];
}
