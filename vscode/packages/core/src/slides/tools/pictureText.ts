// Text in TikZ pictures that is too small on a slide. TeX does not say its size, the diagram engine does.
import { flattenElements, type Slide } from '@acadus/slides';
import type { AcadusWorkspace } from '../../contracts';
import { TikzContextServiceKey } from '../../tikz/TikzContextService';
import { measures, Picture } from '../../tikz/tools/picture';
import { TikzEngineKey } from '../../tikz/tools/engine';
import type { OpenDeck } from '../openDeck';
import { boxOf, type Measured, SMALLEST_PT, type SlideFinding, round } from './findings';

/** Beamer sizes for which the engine has no table, so that its sizes would be wrong. */
const UNKNOWN_SIZE = /\\documentclass\s*\[[^\]]*\b(?:8|9|14|17|20)pt\b/;
/** How many texts a finding names. */
const NAMED = 3;

/** Nothing when the engine is absent, which is usual in the CLI, or cannot read a picture. */
export async function smallPictureText(
  workspace: AcadusWorkspace,
  open: OpenDeck,
  measured: Measured,
  slides: readonly Slide[],
): Promise<SlideFinding[]> {
  const pictures = slides.flatMap((slide) =>
    flattenElements(slide.elements)
      .filter((element) => element.kind === 'tikz' && element.figureIndex !== undefined)
      .map((element) => ({ slide, element, index: element.figureIndex as number })),
  );
  if (pictures.length === 0 || UNKNOWN_SIZE.test(open.preamble ?? open.source)) return [];
  const engine = await workspace
    .tryGet(TikzEngineKey)
    ?.load()
    .catch(() => undefined);
  if (!engine) return [];
  const { context } = await workspace.get(TikzContextServiceKey).contextFor(open.file, open.source);

  const findings: SlideFinding[] = [];
  for (const { slide, element, index } of pictures) {
    try {
      const picture = await Picture.open(
        { engine, figureIndex: index, context, graphics: new Map() },
        open.source,
      );
      const { nodes, widthPt } = picture.description;
      const pages = measured.measurements.pages.filter((page) => page.slide === slide.index);
      const { printScale } = measures(
        open.source,
        index,
        [],
        widthPt,
        boxOf(pages, element.id)?.width,
      );
      const small = nodes.filter(
        (node) => node.text && !node.image && node.fontSizePt * printScale < SMALLEST_PT - 0.05,
      );
      if (small.length === 0) continue;
      const smallest = Math.min(...small.map((node) => node.fontSizePt * printScale));
      const names = small.slice(0, NAMED).map((node) => `"${node.text}"`);
      const more = small.length - names.length;
      findings.push({
        check: 'small-text',
        slide: slide.index,
        elements: [element.id],
        message: `${element.id} (tikz) has text of ${round(smallest)} pt in the picture: ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}. Below ${SMALLEST_PT} pt it is hard to read on a screen in a room.`,
      });
    } catch {
      // The engine does not read all of TikZ. TeX has the last word about errors.
    }
  }
  return findings;
}
