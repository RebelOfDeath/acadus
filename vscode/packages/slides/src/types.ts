/** The contract of the slide engine. Offsets are UTF-16 units into the document. Lengths are cm, y goes down. */

export interface TextRange {
  from: number;
  to: number;
}

export interface TextChange {
  range: TextRange;
  text: string;
}

/** An edit as the engine computes it: one undo step. `source` is the text after it. */
export interface SlideEdit {
  source: string;
  changes: TextChange[];
  /** The element to select afterwards, by its id in the new source. */
  select?: string[];
}

export class SlideEditRefused extends Error {}

/** Steps (from 1) on which something shows. `to` absent: until the end of the slide. */
export interface StepRange {
  from: number;
  to?: number;
}

export type SlideElementKind =
  | 'text'
  | 'list'
  | 'image'
  | 'tikz'
  | 'math'
  | 'table'
  | 'code'
  | 'block'
  | 'columns'
  /** Inside `columns`, or without `columnWidth` a group: several elements in one wrapper. */
  | 'column'
  | 'titlepage'
  | 'toc'
  | 'raw';

export interface Placement {
  x: number;
  y: number;
  width: number;
  /** The arguments of `textblock*`, so that a move rewrites only these. */
  argsRange: TextRange;
}

export interface ListItem {
  range: TextRange;
  /** The text after `\item`, its options and its overlay specification, without nested lists. */
  textRange: TextRange;
  level: number;
  steps: StepRange[];
  label?: string;
  ordered: boolean;
}

export interface SlideElement {
  /** `<frame index>/<path>`, for example `3/0` or `3/1.0`. Positional: never keep one across an edit. */
  id: string;
  kind: SlideElementKind;
  /** All of the element in the source, with its `textblock*` and overlay wrapper. */
  range: TextRange;
  /** The element itself, inside those wrappers. */
  innerRange: TextRange;
  placement?: Placement;
  /** Empty when it always shows. */
  steps: StepRange[];
  /** Overlay specification as written, for example `2-`. */
  overlay?: string;
  items?: ListItem[];
  /** image: the name in `\includegraphics`; `optionsRange` holds what is between the brackets. */
  image?: { name: string; nameRange: TextRange; options: string; optionsRange?: TextRange };
  /** tikz: which picture of the document it is, as the diagram editor counts them. */
  figureIndex?: number;
  block?: {
    /** The environment: `block`, `alertblock`, `exampleblock`, or one like `theorem`. */
    style: string;
    title: string;
    titleRange: TextRange;
  };
  /** column: its width argument, for example `0.5\textwidth`. */
  columnWidth?: string;
  children?: SlideElement[];
}

export interface SlideNote {
  range: TextRange;
  textRange: TextRange;
}

export interface Slide {
  index: number;
  range: TextRange;
  /** Between the frame's opening (with its options and title) and `\end{frame}`. */
  bodyRange: TextRange;
  options: string[];
  title?: { text: string; range: TextRange };
  subtitle?: { text: string; range: TextRange };
  elements: SlideElement[];
  notes: SlideNote[];
  /** Beamer command without the backslash, for example `transfade`. */
  transition?: string;
  /** Pages this slide makes. */
  stepCount: number;
  section?: string;
  /** Beamer takes fragile frames verbatim, so marks inside verbatim text are left out. */
  fragile: boolean;
}

export interface DeckTheme {
  theme?: string;
  themeOptions?: string;
  colorTheme?: string;
  fontTheme?: string;
}

export interface Deck {
  /** False when the document is not Beamer and has no frame. */
  isBeamer: boolean;
  /** Offset of `\begin{document}`; -1 for a part that another file inputs. */
  documentStart: number;
  /** Paper size of the aspect ratio option: 16 by 9 for `169`, 12.8 by 9.6 for the default. */
  widthCm: number;
  heightCm: number;
  theme: DeckTheme;
  metadata: Partial<
    Record<
      'title' | 'subtitle' | 'author' | 'institute' | 'date',
      { text: string; range: TextRange }
    >
  >;
  sections: { title: string; range: TextRange; beforeSlide: number }[];
  slides: Slide[];
}

/** Which copy of the deck to compile. */
export interface MarkOptions {
  /** Only this slide, with the frame number and the sections it has in the deck. All slides when absent. */
  slide?: number;
  /** `all`: as the deck looks. `theme`: elements hidden. `elements`: the theme's decoration and background hidden. */
  show?: 'all' | 'theme' | 'elements';
}

/** What TeX reads. The preamble is separate so that a host can dump it. Line numbers of both are the document's. */
export interface MarkedSource {
  /** Up to `\begin{document}`, without it. */
  preamble: string;
  /** From `\begin{document}` on. Writes `\jobname.marks`. */
  body: string;
}

/** The text style TeX has at a place. */
export interface TextStyle {
  sizePt: number;
  /** TeX family such as `cmss`. */
  family: string;
  bold: boolean;
  italic: boolean;
  /** `#rrggbb`. */
  color: string;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One paragraph start, item start, title line or table cell. */
export interface MeasuredText {
  /** Element id, `<frame>/title`, or `<frame>/subtitle`. */
  id: string;
  /**
   * Item or paragraph of the element, from 0. In a table, the cell in reading order, empty ones counted; in a title page, 0 title,
   * 1 subtitle, 2 author, 3 institute, 4 date. The title of a block has the id of the block and part 0.
   */
  part: number;
  x: number;
  baseline: number;
  /** Width of the line TeX fills. */
  lineWidth: number;
  style: TextStyle;
}

/** One text at the foot of the page, which the theme sets. */
export interface FooterText {
  /** `number` is set where TeX printed the number of the frame. */
  runs: { text: string; number?: number }[];
  /** Where TeX set it, from its first to its last letter, in cm. */
  x: number;
  width: number;
  baseline: number;
  align: 'left' | 'center' | 'right';
  style: TextStyle;
}

export interface MeasuredPage {
  /** Page of the PDF, from 0. */
  page: number;
  /** -1 for a page that no slide of this source makes, such as a section page of the theme. */
  slide: number;
  step: number;
  /** By element id. An element that TeX did not reach has no box. */
  boxes: Record<string, Box>;
  /**
   * For an element that begins a line: where TeX was before the space above the element. A block
   * placed there shows the element where it is now. For a formula it is always the top of such
   * a block, and for a column the top of a block that holds its columns, when this column is the highest one.
   */
  tops?: Record<string, number>;
  texts: MeasuredText[];
  /** The texts at the foot that are nothing but text. The `theme` layer leaves them out. */
  footer?: FooterText[];
}

export interface Measurements {
  widthCm: number;
  heightCm: number;
  pages: MeasuredPage[];
  /**
   * Colors that only TeX knows, as `#rrggbb`: `alert`, `structure`, the names and mixtures that the deck uses, and
   * Beamer's own by name and part, for example `block title.bg`.
   */
  colors?: Record<string, string>;
}

// PowerPoint export

export type RasterLayer = 'all' | 'theme' | 'elements';

/** Draws a part of a compiled page. `box` absent: the whole page. The PNG is transparent where nothing is drawn. */
export type Rasterize = (request: {
  layer: RasterLayer;
  page: number;
  box?: Box;
  dpi: number;
}) => Promise<Uint8Array>;

export interface PptxInput {
  source: string;
  deck: Deck;
  measurements: Measurements;
  mode: 'editable' | 'pictures';
  /** Generated values by id, for `\acadusvalue`. */
  values: ReadonlyMap<string, string>;
  /** The bytes of an included PNG or JPEG; `undefined` when it is another format, which is then drawn from the page. */
  loadImage(name: string): Promise<{ data: Uint8Array; type: 'png' | 'jpeg' } | undefined>;
  rasterize: Rasterize;
  /** For the document properties; the caller passes it so that output is reproducible. */
  created: Date;
}

export interface PptxReport {
  slides: number;
  /** What is a picture in the file, and why, in a short plain sentence. */
  pictures: { slide: number; element: string; reason: string }[];
  warnings: string[];
}

export interface PptxResult {
  data: Uint8Array;
  report: PptxReport;
}

// The functions of the package, implemented next to this file and exported from index.ts.
export interface SlidesApi {
  parseDeck(source: string, options?: { preamble?: string }): Deck;
  markSource(
    source: string,
    deck: Deck,
    options?: MarkOptions & { preamble?: string },
  ): MarkedSource;
  parseMarks(marks: string, deck: Deck): Measurements;
  exportPptx(input: PptxInput): Promise<PptxResult>;
}
