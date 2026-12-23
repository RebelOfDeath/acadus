// One picture of a document as the tools see it: rendered by the engine, described and measured. All offsets
// are into the document with `\n` line endings, as the documents seam gives it.
import type {
  DescribedElement,
  Finding,
  GraphicAsset,
  PictureDescription,
  SessionSnapshot,
  TikzSession,
} from '@acadus/tikz-engine';
import type { PaperWidth } from '../paperWidths';
import { findTikzPictures, stripComments } from '../tex';
import type { TikzEngine } from './engine';

export interface PictureInput {
  engine: TikzEngine;
  figureIndex: number;
  /** The definitions the engine reads before this document. */
  context: string;
  /** Everything TeX reads before it, when that is more: packages and libraries are looked up here. */
  preamble?: string;
  graphics: ReadonlyMap<string, GraphicAsset>;
}

export class Picture {
  private readonly session: TikzSession;
  snapshot!: SessionSnapshot;
  description!: PictureDescription;

  private constructor(private readonly input: PictureInput) {
    this.session = new input.engine.TikzSession();
  }

  static async open(input: PictureInput, source: string): Promise<Picture> {
    const picture = new Picture(input);
    await picture.load(source);
    return picture;
  }

  get source(): string {
    return this.snapshot.source;
  }

  get engine(): TikzEngine {
    return this.input.engine;
  }

  /** The preamble the picture is read with, then the document. */
  get everything(): string {
    return `${this.input.preamble ?? this.input.context}\n${this.source}`;
  }

  async load(source: string): Promise<void> {
    this.snapshot = await this.session.update({
      source,
      figureIndex: this.input.figureIndex,
      context: this.input.context,
      graphics: this.input.graphics,
    });
    this.description = this.input.engine.describePicture(this.snapshot);
  }

  /** The text of the document after an edit action of the engine, or why it was refused. */
  apply(
    action: Parameters<TikzSession['apply']>[0],
  ): { ok: true; source: string; note?: string } | { ok: false; reason: string } {
    return this.session.apply(action);
  }

  element(id: string): DescribedElement | undefined {
    return this.description.elements.find((e) => e.id === id);
  }

  errors(): string[] {
    return this.snapshot.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);
  }
}

export interface Measures {
  /** Column or text width the picture is printed in, when the paper's layout is known. */
  columnWidthPt?: number;
  /** Factor of a `\resizebox` or `\scalebox` around the picture. */
  printScale: number;
}

const CM = 28.4527559055;
const LENGTH_PT: Readonly<Record<string, number>> = {
  pt: 1,
  bp: 72.27 / 72,
  mm: 2.84527559,
  cm: CM,
  in: 72.27,
};

/** The column of the picture and the factor it is scaled by, read from what stands around it. */
export function measures(
  source: string,
  figureIndex: number,
  widths: readonly PaperWidth[],
  widthPt: number,
  columnWidthCm?: number,
): Measures {
  const span = findTikzPictures(source)[figureIndex];
  const before = span ? stripComments(source.slice(0, span.from)) : '';
  const starred = before.lastIndexOf('\\begin{figure*}') > before.lastIndexOf('\\end{figure*}');
  const full = widths.find((w) => w.label === 'Text width')?.widthPt;
  const column =
    columnWidthCm !== undefined && columnWidthCm > 0
      ? columnWidthCm * CM
      : ((starred ? full : undefined) ?? widths[0]?.widthPt);

  let printScale = 1;
  const scaled = /\\scalebox\s*\{\s*([\d.]+)\s*\}(?:\s*\[[^\]]*\])?\s*\{\s*$/.exec(before);
  const resized =
    /\\resizebox\*?\s*\{\s*([\d.]*)\s*(\\columnwidth|\\linewidth|\\textwidth|cm|mm|in|pt|bp)\s*\}\s*\{\s*!\s*\}\s*\{\s*$/.exec(
      before,
    );
  if (scaled) printScale = Number(scaled[1]);
  else if (resized && widthPt > 0) {
    const factor = resized[1] === '' ? 1 : Number(resized[1]);
    const unit = resized[2] as string;
    const base =
      unit === '\\textwidth' ? (full ?? column) : unit.startsWith('\\') ? column : LENGTH_PT[unit];
    if (base !== undefined) printScale = (factor * base) / widthPt;
  }
  return { ...(column === undefined ? {} : { columnWidthPt: column }), printScale };
}

export function findingsOf(picture: Picture, m: Measures): Finding[] {
  return picture.engine.checkPicture(picture.description, m);
}

export const findingKey = (finding: Finding): string =>
  `${finding.check} ${[...finding.elements].sort().join(' ')}`;

export const toCm = (pt: number): number => Math.round((pt / CM) * 100) / 100;

/** An element as a tool answers it: lengths in cm, the position at its centre. */
export function reported(element: DescribedElement): Record<string, unknown> {
  const { box, style, ...described } = element;
  const rest = Object.fromEntries(Object.entries(described).filter(([key]) => key !== 'range'));
  const { fontSizePt, lineWidthPt, ...look } = style;
  const said = {
    ...look,
    ...(fontSizePt !== undefined && fontSizePt !== 10 ? { fontSizePt } : {}),
    ...(lineWidthPt !== undefined && lineWidthPt !== 0.4 ? { lineWidthPt } : {}),
  };
  return {
    ...rest,
    x: toCm((box.minX + box.maxX) / 2),
    y: toCm((box.minY + box.maxY) / 2),
    width: toCm(box.maxX - box.minX),
    height: toCm(box.maxY - box.minY),
    ...(Object.keys(said).length > 0 ? { style: said } : {}),
  };
}
