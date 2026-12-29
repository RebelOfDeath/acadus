import type { Box } from '../engine';
import type { IconName } from '../shell/icons';
import type { Point } from './geometry';

/** A simple shape that is drawn on the canvas and becomes a small TikZ picture, which the diagram editor can open. */
export interface Shape {
  label: string;
  icon: IconName;
  line?: boolean;
  /** TikZ of the shape in a box of this size. For a line, from one point to the other, with y going up. */
  draw(width: number, height: number, from: Point, to: Point): string;
}

const number = (value: number): string => {
  const text = String(Math.round(value * 100) / 100);
  return text === '-0' ? '0' : text;
};
const at = (x: number, y: number) => `(${number(x)},${number(y)})`;
/** Colors of the theme, so that a shape fits the deck and follows a new template. */
const STROKE = 'thick, draw=structure.fg';
const FILL = `${STROKE}, fill=structure.fg!12`;

const line = (arrow: string) => (_w: number, _h: number, from: Point, to: Point) =>
  `\\draw[${arrow}${arrow ? ', ' : ''}${STROKE}] ${at(from.x, from.y)} -- ${at(to.x, to.y)};`;

export const SHAPES: readonly Shape[] = [
  {
    label: 'Rectangle',
    icon: 'rectangle',
    draw: (w, h) => `\\draw[${FILL}] (0,0) rectangle ${at(w, h)};`,
  },
  {
    label: 'Rounded rectangle',
    icon: 'rounded',
    draw: (w, h) => `\\draw[${FILL}, rounded corners=4pt] (0,0) rectangle ${at(w, h)};`,
  },
  {
    label: 'Ellipse',
    icon: 'ellipse',
    draw: (w, h) =>
      `\\draw[${FILL}] ${at(w / 2, h / 2)} ellipse [x radius=${number(w / 2)}, y radius=${number(h / 2)}];`,
  },
  {
    label: 'Rectangle with text',
    icon: 'text',
    draw: (w, h) =>
      `\\node[${FILL}, minimum width=${number(w)}cm, minimum height=${number(h)}cm, align=center] {Text};`,
  },
  { label: 'Arrow', icon: 'arrow', line: true, draw: line('-stealth') },
  { label: 'Arrow both ways', icon: 'arrow', line: true, draw: line('stealth-stealth') },
  { label: 'Line', icon: 'line', line: true, draw: line('') },
];

const LEAST = 0.3;

export function shapeSource(
  shape: Shape,
  box: Box,
  from: Point,
  to: Point,
): { source: string; box: Box } {
  const width = shape.line ? box.width : Math.max(LEAST, box.width);
  const height = shape.line ? box.height : Math.max(LEAST, box.height);
  // TikZ counts y upwards from the bottom of the picture.
  const inside = (p: Point): Point => ({ x: p.x - box.x, y: box.y + height - p.y });
  const drawn = shape.draw(width, height, inside(from), inside(to));
  return {
    source: `\\begin{tikzpicture}\n  ${drawn}\n\\end{tikzpicture}`,
    // The text block may not be narrower than what it holds, or TeX complains about its width.
    box: { x: box.x, y: box.y, width: Math.max(LEAST, width) + 0.1, height },
  };
}

/** A picture to start from, which the diagram editor then opens. */
export const STARTER_DIAGRAM = `\\begin{tikzpicture}
  \\node[draw, rounded corners, minimum width=2.4cm, minimum height=1cm] (a) at (0,0) {First};
  \\node[draw, rounded corners, minimum width=2.4cm, minimum height=1cm] (b) at (4,0) {Second};
  \\draw[->, thick] (a) -- (b);
\\end{tikzpicture}`;
