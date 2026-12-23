/**
 * The named styles of every block, in one place: a person restyles a whole figure by editing the few that the
 * picture uses. Fills differ in lightness as well as hue (grey is lightest, then blue,
 * orange and teal), which helps in greyscale and with a color vision deficiency. Shape and text carry the meaning too.
 */
export const STYLES = {
  module:
    'draw=black!65, fill=black!3, rounded corners=2pt, line width=0.5pt, minimum width=20mm, minimum height=7mm, align=center, font=\\small',
  encoder:
    'trapezium, trapezium angle=75, shape border rotate=270, trapezium stretches body, draw=blue!55!black, fill=blue!12, line width=0.5pt, minimum width=14mm, minimum height=15mm, inner sep=2pt, align=center, font=\\small',
  decoder:
    'trapezium, trapezium angle=75, shape border rotate=90, trapezium stretches body, draw=orange!60!black, fill=orange!55, line width=0.5pt, minimum width=14mm, minimum height=15mm, inner sep=2pt, align=center, font=\\small',
  attention:
    'draw=orange!60!black, fill=orange!55, rounded corners=2pt, line width=0.5pt, minimum width=26mm, minimum height=7mm, align=center, font=\\small',
  mlp: 'draw=blue!55!black, fill=blue!12, rounded corners=2pt, line width=0.5pt, minimum width=26mm, minimum height=7mm, align=center, font=\\small',
  norm: 'draw=black!55, fill=black!8, rounded corners=2pt, line width=0.5pt, minimum width=26mm, minimum height=5mm, align=center, font=\\footnotesize',
  token:
    'draw=teal!60!black, fill=teal!42, rounded corners=1pt, line width=0.5pt, minimum width=8mm, minimum height=6mm, inner sep=1pt, text height=1.6ex, text depth=0.4ex, font=\\footnotesize',
  cell: 'draw=teal!60!black, fill=teal!18, line width=0.4pt, minimum width=3mm, minimum height=3mm, inner sep=0pt',
  neuron:
    'circle, draw=blue!55!black, fill=blue!12, line width=0.5pt, minimum size=4.5mm, inner sep=0pt',
  link: 'draw=black!35, line width=0.3pt',
  op: 'circle, draw=black!70, fill=white, line width=0.5pt, minimum size=5mm, inner sep=0pt, font=\\footnotesize',
  loss: 'circle, draw=red!60!black, fill=red!10, line width=0.6pt, minimum size=8mm, inner sep=1pt, font=\\small',
  dataset:
    'cylinder, shape border rotate=90, aspect=0.25, draw=teal!60!black, fill=teal!42, line width=0.5pt, minimum width=14mm, minimum height=13mm, inner sep=2pt, align=center, font=\\small',
  image:
    'draw=black!55, fill=black!3, line width=0.5pt, minimum width=24mm, minimum height=18mm, inner sep=0pt, font=\\footnotesize',
  face: 'draw=blue!55!black, fill=blue!12, line width=0.4pt, line join=round',
  faceside: 'draw=blue!55!black, fill=blue!28, line width=0.4pt, line join=round',
  kernel: 'draw=orange!60!black, fill=orange!60, line width=0.5pt',
  frame: 'draw=black!45, rounded corners=4pt, line width=0.5pt, dashed',
  plate: 'draw=black!65, rounded corners=3pt, line width=0.5pt',
  randomvar:
    'circle, draw=black!75, line width=0.6pt, minimum size=8mm, inner sep=0pt, font=\\small',
  observed:
    'circle, draw=black!75, fill=black!20, line width=0.6pt, minimum size=8mm, inner sep=0pt, font=\\small',
  swatch: 'minimum width=4.5mm, minimum height=3mm, inner sep=0pt, rounded corners=1pt',
  guide: 'draw=orange!60!black, line width=0.4pt, densely dashed',
  glyph: 'fill=black!30, draw=none',
  legendbox: 'draw=black!35, line width=0.4pt',
  latent:
    'draw=black!65, fill=black!3, rounded corners=2pt, line width=0.5pt, minimum width=9mm, minimum height=7mm, align=center, font=\\small',
  embedding:
    'draw=teal!60!black, fill=teal!42, rounded corners=1pt, line width=0.5pt, minimum width=26mm, minimum height=6mm, inner sep=1pt, font=\\footnotesize',
  compare:
    '-{Stealth[length=1.8mm, width=1.5mm]}, draw=black!55, line width=0.5pt, rounded corners=3pt, densely dashed',
  note: 'font=\\footnotesize, inner sep=1pt',
  title: 'font=\\small\\bfseries, inner sep=2pt',
  flow: '-{Stealth[length=1.8mm, width=1.5mm]}, draw=black!70, line width=0.6pt',
  skip: '-{Stealth[length=1.8mm, width=1.5mm]}, draw=black!70, line width=0.6pt, rounded corners=3pt',
  brace: 'decorate, decoration={brace, mirror, amplitude=4pt}, draw=black!70, line width=0.6pt',
} as const;

export type StyleName = keyof typeof STYLES;
