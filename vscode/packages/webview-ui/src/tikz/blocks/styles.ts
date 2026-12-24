/**
 * The named styles of every block, in one place: a person restyles a whole figure by editing the few that the
 * picture uses. Sizes, line widths and palettes follow a survey of 213 diagrams in NeurIPS, ICML, ICLR, ICSE and
 * FSE papers. Each palette keeps its fills apart in lightness, so roles survive a greyscale print; shape and text
 * carry the meaning too.
 */

interface Role {
  fill: string;
  line: string;
}

export interface Palette {
  id: string;
  name: string;
  /** Roles: `a` encoders and layers, `b` decoders and attention, `c` data and tokens, `n` plain, `d` loss. */
  a: Role;
  b: Role;
  c: Role;
  n: Role;
  d: Role;
  /** The shaded side of a 3D shape in the `a` color. */
  deep: string;
}

/** A color by its hex value, in the notation xcolor reads inside an option. */
function rgb(hex: string): string {
  const part = (at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `{rgb,255:red,${part(0)};green,${part(2)};blue,${part(4)}}`;
}

const role = (fill: string, line: string): Role => ({ fill: rgb(fill), line: rgb(line) });

const BLUE = '4a6fa5';
const AMBER = 'a86a2c';
const SAGE = '4f7a57';
const GREY = '6b6b6b';
const RED = 'a84b48';
const OCHRE = '8a6d00';

export const PALETTES: readonly Palette[] = [
  {
    id: 'blue-peach-sage',
    name: 'Blue, peach, sage',
    a: role('d4e7ff', BLUE),
    b: role('eecfae', AMBER),
    c: role('bac7ba', SAGE),
    n: role('f6f6f6', GREY),
    d: role('f4cbc9', RED),
    deep: rgb('b3cdee'),
  },
  {
    id: 'two-groups',
    name: 'Blue and red',
    a: role('cfe2f3', BLUE),
    b: role('eabfbf', RED),
    c: role('f4f4f4', GREY),
    n: role('f4f4f4', GREY),
    d: role('eabfbf', RED),
    deep: rgb('aecbe6'),
  },
  {
    id: 'blue-amber',
    name: 'Blue and amber',
    a: role('d6e4f8', BLUE),
    b: role('fff3cd', OCHRE),
    c: role('9fc5e8', BLUE),
    n: role('f6f6f6', GREY),
    d: role('f6c9ab', AMBER),
    deep: rgb('b4caea'),
  },
  {
    id: 'grey-accent',
    name: 'Grey and one accent',
    a: role('cfe2f3', BLUE),
    b: role('cbcbcb', GREY),
    c: role('f4f4f4', GREY),
    n: role('f4f4f4', GREY),
    d: role('cbcbcb', GREY),
    deep: rgb('aecbe6'),
  },
  {
    id: 'five-roles',
    name: 'Five roles',
    a: role('dbe6f6', BLUE),
    b: role('fff6d0', OCHRE),
    c: role('a6b8a5', SAGE),
    n: role('f4f4f4', GREY),
    d: role('f4cbc9', RED),
    deep: rgb('bccdea'),
  },
];

const HEAD = 'Latex[length=4pt, width=3.5pt]';
const DASH = 'dash pattern=on 2pt off 2pt';
const TEXT = 'font=\\footnotesize';
const BOX =
  'rounded corners=2.5pt, line width=0.5pt, inner xsep=4pt, inner ysep=3pt, align=center, ' + TEXT;
const SIZE = 'minimum width=2.1cm, minimum height=7.5mm';

const paint = (color: Role) => `draw=${color.line}, fill=${color.fill}`;

export function stylesFor({ a, b, c, n, d, deep }: Palette) {
  return {
    // boxes and layers
    module: `${paint(n)}, ${BOX}, ${SIZE}`,
    attention: `${paint(b)}, ${BOX}, ${SIZE}`,
    mlp: `${paint(a)}, ${BOX}, ${SIZE}`,
    norm: `${paint(n)}, ${BOX}, minimum width=2.1cm, minimum height=5.5mm`,
    latent: `${paint(n)}, ${BOX}, minimum width=9mm, minimum height=7.5mm`,
    encoder: `trapezium, trapezium angle=78, shape border rotate=270, trapezium stretches body, ${paint(a)}, line width=0.5pt, minimum width=12mm, minimum height=15mm, inner sep=2pt, align=center, ${TEXT}`,
    decoder: `trapezium, trapezium angle=78, shape border rotate=90, trapezium stretches body, ${paint(b)}, line width=0.5pt, minimum width=12mm, minimum height=15mm, inner sep=2pt, align=center, ${TEXT}`,
    // data
    token: `${paint(c)}, rounded corners=1pt, line width=0.5pt, minimum width=7mm, minimum height=6mm, inner sep=1.5pt, text height=1.6ex, text depth=0.4ex, ${TEXT}`,
    embedding: `${paint(c)}, ${BOX}, ${SIZE}`,
    cell: `${paint(c)}, line width=0.3pt, minimum size=3.2mm, inner sep=0pt`,
    emptycell: `draw=${c.line}, fill=white, line width=0.3pt, minimum size=3.2mm, inner sep=0pt`,
    dataset: `cylinder, shape border rotate=90, aspect=0.25, ${paint(c)}, line width=0.5pt, minimum width=12mm, minimum height=11mm, inner sep=2pt, align=center, ${TEXT}`,
    // small charts and tables, without a scale
    tablehead: `${paint(a)}, line width=0.4pt, minimum width=8mm, minimum height=4mm, inner sep=0pt, font=\\scriptsize`,
    tablecell: `draw=${a.line}, fill=white, line width=0.4pt, minimum width=8mm, minimum height=4mm, inner sep=0pt, font=\\scriptsize`,
    axis: `-{${HEAD}}, draw=black!75, line width=0.5pt`,
    bar: `${paint(a)}, line width=0.5pt`,
    barother: `${paint(b)}, line width=0.5pt`,
    curve: `draw=${a.line}, line width=1pt`,
    curveother: `draw=${b.line}, line width=1pt, ${DASH}`,
    point: `circle, ${paint(a)}, line width=0.5pt, minimum size=1.8mm, inner sep=0pt`,
    pointother: `rectangle, ${paint(b)}, line width=0.5pt, minimum size=1.7mm, inner sep=0pt`,
    heatlow: `draw=${a.line}, fill=white, line width=0.3pt, minimum size=4mm, inner sep=0pt`,
    heatmid: `${paint(a)}, line width=0.3pt, minimum size=4mm, inner sep=0pt`,
    heathigh: `draw=${a.line}, fill=${a.line}, line width=0.3pt, minimum size=4mm, inner sep=0pt`,
    unit: `circle, ${paint(a)}, line width=0.4pt, minimum size=2.6mm, inner sep=0pt`,
    face: `${paint(a)}, line width=0.4pt, line join=round`,
    faceside: `draw=${a.line}, fill=${deep}, line width=0.4pt, line join=round`,
    kernel: `${paint(b)}, line width=0.5pt`,
    front: `${paint(a)}, ${BOX}, ${SIZE}`,
    back: `${paint(a)}, rounded corners=2.5pt, line width=0.5pt, ${SIZE}`,
    neuron: `circle, ${paint(a)}, line width=0.4pt, minimum size=4.5mm, inner sep=0pt`,
    link: 'draw=black!40, line width=0.4pt',
    vertex: `circle, ${paint(n)}, line width=0.4pt, minimum size=5mm, inner sep=0pt, font=\\scriptsize`,
    chosen: `circle, ${paint(b)}, line width=0.4pt, minimum size=5mm, inner sep=0pt, font=\\scriptsize`,
    op: `circle, draw=black!70, fill=white, line width=0.5pt, minimum size=5mm, inner sep=0pt, ${TEXT}`,
    loss: `circle, ${paint(d)}, line width=0.5pt, minimum size=7mm, inner sep=1pt, ${TEXT}`,
    randomvar: `circle, draw=black!75, line width=0.5pt, minimum size=7mm, inner sep=0pt, ${TEXT}`,
    observed: `circle, draw=black!75, fill=black!20, line width=0.5pt, minimum size=7mm, inner sep=0pt, ${TEXT}`,
    // software: black borders, as software engineering figures mostly use
    artifact: `draw=black!80, fill=white, ${BOX}, ${SIZE}`,
    agent: `draw=black!80, fill=${a.fill}, ${BOX}, ${SIZE}`,
    codeline: `anchor=west, inner xsep=3pt, inner ysep=0pt, text width=3.5cm, align=left, text height=2.4mm, text depth=1mm, font=\\ttfamily\\scriptsize`,
    removed: `fill=${rgb('f4c4c0')}`,
    added: `fill=${rgb('e3f3df')}`,
    marked: `fill=${rgb('ffdf85')}`,
    card: `draw=black!55, fill=white, rounded corners=2.5pt, line width=0.5pt, inner xsep=4pt, inner ysep=7pt, align=left, ${TEXT}`,
    roletag: `${paint(a)}, rounded corners=2.5pt, line width=0.5pt, inner xsep=3pt, inner ysep=1.5pt, font=\\scriptsize\\bfseries`,
    codebox: 'draw=black!55, line width=0.5pt',
    focus: `draw=${rgb('b3261e')}, line width=1pt`,
    yes: `draw=${rgb('2e7d32')}, line width=1.2pt, line cap=round, line join=round`,
    no: `draw=${rgb('b3261e')}, line width=1.2pt, line cap=round`,
    // groups
    frame: 'draw=black!45, rounded corners=5pt, line width=0.5pt',
    band: 'draw=black!30, fill=black!3, rounded corners=5pt, line width=0.5pt',
    phase: `draw=black!55, rounded corners=5pt, line width=0.5pt, ${DASH}`,
    header: `${paint(a)}, line width=0.5pt`,
    divider: `draw=black!55, line width=0.5pt, ${DASH}`,
    plate: 'draw=black!65, rounded corners=3pt, line width=0.5pt',
    title: 'font=\\footnotesize\\bfseries, inner sep=2pt',
    bordertitle: 'font=\\footnotesize\\bfseries, inner xsep=3pt, inner ysep=1pt, fill=white',
    note: 'font=\\scriptsize, inner sep=1pt, align=center',
    // on an edge or beside it, with room to the line
    edgelabel: 'font=\\scriptsize, inner sep=3pt, align=center',
    // connectors
    flow: `-{${HEAD}}, draw=black!75, line width=0.6pt`,
    skip: `-{${HEAD}}, draw=black!75, line width=0.6pt, rounded corners=2.5pt`,
    wire: 'draw=black!75, line width=0.6pt',
    feedback: `-{${HEAD}}, draw=black!65, line width=0.6pt, rounded corners=2.5pt, ${DASH}`,
    guide: `draw=${b.line}, line width=0.4pt, ${DASH}`,
    blockarrow:
      'single arrow, fill=black!45, single arrow head extend=1.2mm, minimum width=4.5mm, minimum height=5mm, inner sep=0.5pt',
    badge:
      'circle, fill=black!80, text=white, minimum size=3.6mm, inner sep=0pt, font=\\scriptsize\\bfseries',
    brace: 'decorate, decoration={brace, mirror, amplitude=4pt}, draw=black!70, line width=0.6pt',
    // images and icons
    image: `draw=black!55, fill=black!3, line width=0.5pt, minimum width=24mm, minimum height=18mm, inner sep=0pt, ${TEXT}`,
    slot: `draw=black!55, fill=black!4, ${DASH}, rounded corners=1pt, line width=0.5pt, minimum size=9mm, inner sep=1pt, font=\\scriptsize`,
    glyph: 'fill=black!30, draw=none',
    ink: 'draw=black!80, line width=0.6pt, line cap=round, line join=round',
    swatch: 'minimum width=4mm, minimum height=2.6mm, inner sep=0pt, rounded corners=1pt',
    legendbox: 'draw=black!35, rounded corners=2.5pt, line width=0.5pt',
  } as const;
}

export const STYLES = stylesFor(PALETTES[0]!);

export type StyleName = keyof typeof STYLES;
