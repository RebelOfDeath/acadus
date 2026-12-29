// Turns the SVG shapes of an icon into plain TikZ paths. The `svg.path` library of PGF misreads some of the paths icon
// sets use (arcs, a move after `z`), so every segment is written as a TikZ line or curve instead.

/** An icon as Iconify delivers it: the inside of an `<svg>` and its view box. */
export interface IconShape {
  body: string;
  width: number;
  height: number;
  left?: number;
  top?: number;
}

export interface IconTikzOptions {
  /** Size of the longer side in cm. */
  size?: number;
  /** The color of an icon that has none of its own, as TikZ writes it. */
  color?: string;
  /** Center of the icon in cm. */
  at?: { x: number; y: number };
  /** Names an invisible node with the size of the icon, so that arrows can attach to it. */
  name?: string;
  /** The picture sets its own x or y unit, so the lengths say cm. */
  ownUnits?: boolean;
  /** Written as a comment, for the source and the license. */
  comment?: string;
}

/** The icon uses something that has no counterpart in plain TikZ paths, such as a gradient. */
export class UnsupportedIcon extends Error {}

const fail = (what: string): never => {
  throw new UnsupportedIcon(`This icon uses ${what}, which cannot be drawn as TikZ paths.`);
};

type Matrix = readonly [number, number, number, number, number, number];
type Segment = { kind: 'M' | 'L'; p: number[] } | { kind: 'C'; p: number[] } | { kind: 'Z' };
type Attributes = Readonly<Record<string, string>>;

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const PT_PER_CM = 28.4527559055;
const MAX_BODY = 200_000;
/** Longer drawings are detailed artwork, which would bury the source of the paper. */
const MAX_TIKZ = 30_000;
const LINE = 110;

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const ARGUMENTS: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

function commands(d: string): { command: string; values: number[] }[] {
  const out: { command: string; values: number[] }[] = [];
  let at = 0;
  while (at < d.length) {
    const c = d[at]!;
    if (/[\s,]/.test(c)) at++;
    else if (/[a-z]/i.test(c)) {
      if (ARGUMENTS[c.toUpperCase()] === undefined) fail('a path command that is not known');
      out.push({ command: c, values: [] });
      at++;
    } else {
      const last = out.at(-1) ?? fail('a path without a start');
      // The two flags of an arc are single digits and may be written without a space after them.
      const flag = last.command.toUpperCase() === 'A' && [3, 4].includes(last.values.length % 7);
      if (flag && (c === '0' || c === '1')) {
        last.values.push(Number(c));
        at++;
        continue;
      }
      NUMBER.lastIndex = at;
      const match = NUMBER.exec(d) ?? fail('a path that cannot be read');
      last.values.push(Number(match[0]));
      at = NUMBER.lastIndex;
    }
  }
  return out;
}

/** An elliptical arc as cubic curves, after the implementation notes of the SVG specification. */
function arc(x1: number, y1: number, values: readonly number[]): number[][] {
  let [rx, ry] = [Math.abs(values[0]!), Math.abs(values[1]!)];
  const [, , degrees, large, sweep, x2, y2] = values as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (x1 === x2 && y1 === y2) return [];
  if (rx === 0 || ry === 0) return [[x1, y1, x2, y2, x2, y2]];
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  const [dx, dy] = [(x1 - x2) / 2, (y1 - y2) / 2];
  const [a, b] = [cos * dx + sin * dy, -sin * dx + cos * dy];
  const grow = (a / rx) ** 2 + (b / ry) ** 2;
  if (grow > 1) {
    rx *= Math.sqrt(grow);
    ry *= Math.sqrt(grow);
  }
  const below = (rx * b) ** 2 + (ry * a) ** 2;
  const k = Math.sqrt(Math.max(0, (rx * ry) ** 2 - below) / below) * (large === sweep ? -1 : 1);
  const [cx, cy] = [(k * rx * b) / ry, (-k * ry * a) / rx];
  const [mx, my] = [cos * cx - sin * cy + (x1 + x2) / 2, sin * cx + cos * cy + (y1 + y2) / 2];
  const start = Math.atan2((b - cy) / ry, (a - cx) / rx);
  let turn = Math.atan2((-b - cy) / ry, (-a - cx) / rx) - start;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  const parts = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9));
  const step = turn / parts;
  const reach = (4 / 3) * Math.tan(step / 4);
  const point = (u: number, v: number): [number, number] => [
    cos * rx * u - sin * ry * v + mx,
    sin * rx * u + cos * ry * v + my,
  ];
  return Array.from({ length: parts }, (_, i) => {
    const u = start + i * step;
    const v = u + step;
    const end = i === parts - 1 ? [x2, y2] : point(Math.cos(v), Math.sin(v));
    return [
      ...point(Math.cos(u) - reach * Math.sin(u), Math.sin(u) + reach * Math.cos(u)),
      ...point(Math.cos(v) + reach * Math.sin(v), Math.sin(v) - reach * Math.cos(v)),
      ...end,
    ];
  });
}

/** The path as absolute moves, lines and cubic curves. */
function segments(d: string): Segment[] {
  const out: Segment[] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  let cubic: number[] | undefined;
  let quadratic: number[] | undefined;
  let closed = false;
  for (const { command, values } of commands(d)) {
    const kind = command.toUpperCase();
    const relative = kind !== command;
    const size = ARGUMENTS[kind]!;
    if (kind === 'Z') {
      out.push({ kind: 'Z' });
      [x, y] = [startX, startY];
      cubic = quadratic = undefined;
      closed = true;
      continue;
    }
    if (values.length === 0 || values.length % size !== 0) fail('a path that cannot be read');
    for (let from = 0; from < values.length; from += size) {
      const v = values.slice(from, from + size);
      if (relative) {
        if (kind === 'H') v[0]! += x;
        else if (kind === 'V') v[0]! += y;
        else if (kind === 'A') {
          v[5]! += x;
          v[6]! += y;
        } else for (let i = 0; i < size; i++) v[i]! += i % 2 === 0 ? x : y;
      }
      if (kind === 'M' && from === 0) {
        [x, y] = [v[0]!, v[1]!];
        [startX, startY] = [x, y];
        out.push({ kind: 'M', p: [x, y] });
        cubic = quadratic = undefined;
        closed = false;
        continue;
      }
      if (closed) out.push({ kind: 'M', p: [x, y] });
      closed = false;
      let nextCubic: number[] | undefined;
      let nextQuadratic: number[] | undefined;
      const [endX, endY] =
        kind === 'H' ? [v[0]!, y] : kind === 'V' ? [x, v[0]!] : [v.at(-2)!, v.at(-1)!];
      if (kind === 'C' || kind === 'S') {
        const first =
          kind === 'C' ? v.slice(0, 2) : cubic ? [2 * x - cubic[0]!, 2 * y - cubic[1]!] : [x, y];
        nextCubic = v.slice(-4, -2);
        out.push({ kind: 'C', p: [...first, ...nextCubic, endX, endY] });
      } else if (kind === 'Q' || kind === 'T') {
        const q =
          kind === 'Q'
            ? v.slice(0, 2)
            : quadratic
              ? [2 * x - quadratic[0]!, 2 * y - quadratic[1]!]
              : [x, y];
        const toward = (from: number, control: number) => from + (2 / 3) * (control - from);
        out.push({
          kind: 'C',
          p: [
            toward(x, q[0]!),
            toward(y, q[1]!),
            toward(endX, q[0]!),
            toward(endY, q[1]!),
            endX,
            endY,
          ],
        });
        nextQuadratic = q;
      } else if (kind === 'A') {
        for (const p of arc(x, y, v)) out.push({ kind: 'C', p });
      } else out.push({ kind: 'L', p: [endX, endY] });
      [x, y] = [endX, endY];
      cubic = nextCubic;
      quadratic = nextQuadratic;
    }
  }
  return out;
}

const numeric = (a: Attributes, key: string, fallback = 0): number => {
  const value = a[key];
  if (value === undefined) return fallback;
  const n = /^\s*[+-]?[\d.]+(e[+-]?\d+)?(px)?\s*$/i.test(value) ? parseFloat(value) : NaN;
  return Number.isFinite(n) ? n : fail(`the size "${value.slice(0, 20)}"`);
};

function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
}

/** The outline of an SVG element as path data, or undefined when it draws nothing. */
function outline(tag: string, a: Attributes): string | undefined {
  switch (tag) {
    case 'path':
      return a.d;
    case 'circle':
      return ellipse(numeric(a, 'cx'), numeric(a, 'cy'), numeric(a, 'r'), numeric(a, 'r'));
    case 'ellipse':
      return ellipse(numeric(a, 'cx'), numeric(a, 'cy'), numeric(a, 'rx'), numeric(a, 'ry'));
    case 'line':
      return `M${numeric(a, 'x1')} ${numeric(a, 'y1')}L${numeric(a, 'x2')} ${numeric(a, 'y2')}`;
    case 'polyline':
    case 'polygon':
      return a.points?.trim() ? `M${a.points}${tag === 'polygon' ? 'Z' : ''}` : undefined;
    case 'rect': {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((k) => numeric(a, k)) as [
        number,
        number,
        number,
        number,
      ];
      const rx = Math.min(numeric(a, 'rx', numeric(a, 'ry')), w / 2);
      const ry = Math.min(numeric(a, 'ry', numeric(a, 'rx')), h / 2);
      if (w === 0 || h === 0) return undefined;
      if (rx === 0 || ry === 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      const corner = (toX: number, toY: number) => `A${rx} ${ry} 0 0 1 ${toX} ${toY}`;
      return `M${x + rx} ${y}H${x + w - rx}${corner(x + w, y + ry)}V${y + h - ry}${corner(x + w - rx, y + h)}H${x + rx}${corner(x, y + h - ry)}V${y + ry}${corner(x + rx, y)}Z`;
    }
    default:
      return fail(`<${tag}>`);
  }
}

function transformOf(text: string | undefined): Matrix {
  let matrix = IDENTITY;
  if (!text) return matrix;
  for (const [, name, list] of text.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = list!
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (v.some((n) => !Number.isFinite(n))) fail('a transformation that cannot be read');
    let next: Matrix;
    if (name === 'translate') next = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    else if (name === 'scale') next = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
    else if (name === 'matrix' && v.length === 6) next = v as unknown as Matrix;
    else if (name === 'rotate') {
      const angle = ((v[0] ?? 0) * Math.PI) / 180;
      const [c, s, x, y] = [Math.cos(angle), Math.sin(angle), v[1] ?? 0, v[2] ?? 0];
      next = [c, s, -s, c, x - c * x + s * y, y - s * x - c * y];
    } else return fail(`the transformation ${name}`);
    matrix = multiply(matrix, next);
  }
  return matrix;
}

const NAMED: Readonly<Record<string, string>> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  gray: '#808080',
  grey: '#808080',
  yellow: '#ffff00',
  orange: '#ffa500',
};

/** A paint as TikZ writes it; undefined for the color of the icon, null for none. */
function paint(value: string): string | undefined | null {
  const text = value.trim().toLowerCase();
  if (text === 'none' || text === 'transparent') return null;
  if (text === 'currentcolor') return undefined;
  const hex = NAMED[text] ?? text;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(hex);
  const full = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(hex);
  const parts = short ? short.slice(1).map((c) => c + c) : full?.slice(1);
  if (!parts) return fail(text.startsWith('url') ? 'a gradient or pattern' : `the color ${text}`);
  const [r, g, b] = parts.map((c) => parseInt(c, 16));
  if (r === 0 && g === 0 && b === 0) return 'black';
  if (r === 255 && g === 255 && b === 255) return 'white';
  return `{rgb,255:red,${r};green,${g};blue,${b}}`;
}

/** Attributes a shape inherits, or that change nothing in a drawing. Any other one refuses the icon. */
const INHERITED = new Set([
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'fill-rule',
  'fill-opacity',
  'stroke-opacity',
]);
const OWN = new Set(
  'd cx cy r rx ry x y x1 y1 x2 y2 width height points transform opacity'.split(' '),
);
const IGNORED = new Set(['id', 'class', 'clip-rule', 'pathlength', 'color', 'overflow']);

const TAG = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;

interface Drawn {
  options: string[];
  path: Segment[];
  matrix: Matrix;
}

function shapes(body: string): Drawn[] {
  if (body.length > MAX_BODY) fail('too many shapes');
  const out: Drawn[] = [];
  const stack: { tag: string; style: Attributes; matrix: Matrix; opacity: number }[] = [
    { tag: '', style: {}, matrix: IDENTITY, opacity: 1 },
  ];
  let at = 0;
  while (at < body.length) {
    if (/\s/.test(body[at]!)) {
      at++;
      continue;
    }
    TAG.lastIndex = at;
    const match = TAG.exec(body) ?? fail('SVG that cannot be read');
    at = TAG.lastIndex;
    const [, closing, name, list, empty] = match as unknown as [
      string,
      string,
      string,
      string,
      string,
    ];
    const tag = name.toLowerCase();
    if (closing) {
      if (stack.length < 2 || stack.pop()!.tag !== tag) fail('SVG that cannot be read');
      continue;
    }
    const parent = stack.at(-1)!;
    const own: Record<string, string> = {};
    const style: Record<string, string> = { ...parent.style };
    for (const [, key, double, single] of list.matchAll(
      /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
    )) {
      const attribute = key!.toLowerCase();
      const value = double ?? single ?? '';
      if (INHERITED.has(attribute)) style[attribute] = value;
      else if (OWN.has(attribute)) own[attribute] = value;
      else if (!IGNORED.has(attribute)) fail(`the attribute ${attribute}`);
    }
    const matrix = multiply(parent.matrix, transformOf(own.transform));
    const opacity = parent.opacity * numeric(own, 'opacity', 1);
    if (tag === 'g') {
      if (!empty) stack.push({ tag, style, matrix, opacity });
      continue;
    }
    const d = outline(tag, own);
    if (!empty) stack.push({ tag, style, matrix, opacity });
    if (!d) continue;
    const fill = paint(style.fill ?? 'currentColor');
    const width = numeric(style, 'stroke-width', 1);
    const stroke = width > 0 ? paint(style.stroke ?? 'none') : null;
    if (fill === null && stroke === null) continue;
    const options: string[] = [];
    if (fill !== null) options.push(fill === undefined ? 'fill' : `fill=${fill}`);
    if (fill !== null && style['fill-rule'] === 'evenodd') options.push('even odd rule');
    if (stroke !== null) {
      options.push(stroke === undefined ? 'draw' : `draw=${stroke}`);
      const [a, b, c, e] = matrix;
      options.push(`width:${width * Math.sqrt(Math.abs(a * e - b * c))}`);
      const cap = style['stroke-linecap'];
      const join = style['stroke-linejoin'];
      if (cap === 'round') options.push('line cap=round');
      else if (cap === 'square') options.push('line cap=rect');
      if (join === 'round' || join === 'bevel') options.push(`line join=${join}`);
      const dash = style['stroke-dasharray'];
      if (dash !== undefined && dash !== 'none' && dash !== '0') fail('a dashed line');
    }
    const fillOpacity = opacity * numeric(style, 'fill-opacity', 1);
    const strokeOpacity = opacity * numeric(style, 'stroke-opacity', 1);
    if (fill !== null && fillOpacity < 1) options.push(`fill opacity=${round(fillOpacity, 2)}`);
    if (stroke !== null && strokeOpacity < 1)
      options.push(`draw opacity=${round(strokeOpacity, 2)}`);
    out.push({ options, path: segments(d), matrix });
  }
  if (stack.length !== 1) fail('SVG that cannot be read');
  return out;
}

function round(value: number, digits: number): string {
  const text = value.toFixed(digits).replace(/\.?0+$/, '');
  return text === '-0' ? '0' : text;
}

/** Breaks a long path before `--` and `..`, so that lines stay readable and inside TeX's line buffer. */
function wrap(line: string): string {
  let out = '';
  let length = 0;
  for (const part of line.split(/ (?=-- |\.\. controls )/)) {
    if (length > 0 && length + part.length > LINE) {
      out += `\n    ${part}`;
      length = part.length + 4;
    } else {
      out += length > 0 ? ` ${part}` : part;
      length += part.length + 1;
    }
  }
  return out;
}

/** Whether the icon brings colors of its own, which `color` does not change. */
export function hasOwnColors(icon: IconShape): boolean {
  return shapes(icon.body).some((s) => s.options.some((o) => /^(fill|draw)=/.test(o)));
}

/**
 * The icon as one `scope` of TikZ paths, centered at `at`. Throws {@link UnsupportedIcon} when it cannot be drawn
 * that way. The result holds numbers, known keywords and what the caller passed, never text of the SVG.
 */
export function iconToTikz(icon: IconShape, options: IconTikzOptions = {}): string {
  const { width, height, left = 0, top = 0 } = icon;
  if (!(width > 0) || !(height > 0)) fail('a size that cannot be read');
  const scale = (options.size ?? 1) / Math.max(width, height);
  const at = options.at ?? { x: 0, y: 0 };
  const drawn = shapes(icon.body);
  if (!drawn.some((s) => s.path.length > 0)) fail('no shapes');
  const lines = drawn.map(({ options: list, path, matrix }) => {
    const point = (x: number, y: number): string => {
      const px = matrix[0] * x + matrix[2] * y + matrix[4];
      const py = matrix[1] * x + matrix[3] * y + matrix[5];
      return `(${round((px - left - width / 2) * scale, 3)},${round((top + height / 2 - py) * scale, 3)})`;
    };
    const text = path
      .map((segment) => {
        if (segment.kind === 'Z') return '-- cycle';
        const p = segment.p;
        if (segment.kind === 'M') return point(p[0]!, p[1]!);
        if (segment.kind === 'L') return `-- ${point(p[0]!, p[1]!)}`;
        return `.. controls ${point(p[0]!, p[1]!)} and ${point(p[2]!, p[3]!)} .. ${point(p[4]!, p[5]!)}`;
      })
      .join(' ');
    const written = list.map((o) =>
      o.startsWith('width:')
        ? `line width=${round(Number(o.slice(6)) * scale * PT_PER_CM, 2)}pt`
        : o,
    );
    return wrap(`  \\path[${written.join(', ')}] ${text};`);
  });
  if (lines.reduce((sum, line) => sum + line.length, 0) > MAX_TIKZ) fail('too many points');
  const unit = options.ownUnits ? 'cm' : '';
  const list = [
    `shift={(${round(at.x, 3)}${unit},${round(at.y, 3)}${unit})}`,
    `color=${options.color ?? 'black'}`,
    ...(options.ownUnits ? ['x=1cm', 'y=1cm'] : []),
  ];
  const node =
    options.name === undefined
      ? []
      : [
          `  \\node[rectangle, draw=none, fill=none, inner sep=0pt, minimum width=${round(width * scale, 3)}cm, minimum height=${round(height * scale, 3)}cm] (${options.name}) at (0,0) {};`,
        ];
  return [
    `\\begin{scope}[${list.join(', ')}]${options.comment ? ` % ${options.comment.replace(/[\r\n]+/g, ' ')}` : ''}`,
    ...node,
    ...lines,
    '\\end{scope}',
  ].join('\n');
}

/** A picture of the icon for an `<img>`, built from the shapes that were understood and nothing else. */
export function iconPreview(icon: IconShape, color = '#444444'): string {
  shapes(icon.body);
  const { width, height, left = 0, top = 0 } = icon;
  const body = icon.body.replace(/currentColor/gi, color);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" fill="${color}">${body}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** An icon as a `tikzpicture` of its own, for a place that takes a picture. As wide and tall as the icon's own frame. */
export function iconPicture(
  icon: IconShape,
  options: Pick<IconTikzOptions, 'size' | 'color' | 'comment'> = {},
): string {
  const scope = iconToTikz(icon, { ...options, name: 'icon' }).replace(/^/gm, '  ');
  return `\\begin{tikzpicture}\n${scope}\n\\end{tikzpicture}`;
}

/** The icon and the color of a picture that {@link iconPicture} wrote. Undefined for any other picture. */
export function pictureIcon(source: string): { icon: string; color: string } | undefined {
  const match =
    /^\\begin\{tikzpicture\}\s*\\begin\{scope\}\[[^\]\n]*?color=([^\],\n]+)[^\]\n]*\] % Icon ([\w-]+:[\w-]+)[^\n]*\n([\s\S]*)\\end\{scope\}\s*\\end\{tikzpicture\}$/.exec(
      source.trim(),
    );
  if (!match || match[3]!.includes('\\end{scope}')) return undefined;
  return { icon: match[2]!, color: match[1]! };
}
