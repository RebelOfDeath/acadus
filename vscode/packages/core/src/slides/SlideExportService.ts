import { exportPptx, type PptxInput, type PptxReport, type RasterLayer } from '@acadus/slides';
import {
  type AcadusWorkspace,
  type CancellationToken,
  NEVER_CANCELLED,
  serviceKey,
} from '../contracts';
import { TexCancelled, TexFailed, type TexFailure, texFailure } from '../latex/TexRun';
import { sniffImage } from '../tikz/imageFormats';
import { TikzContextServiceKey } from '../tikz/TikzContextService';
import { MAX_IMAGE_BYTES, TikzGraphicsServiceKey } from '../tikz/TikzGraphicsService';
import { readValues } from '../tikz/values';
import { compileDeck, openDeck } from './openDeck';
import { plainSource } from './plainSource';
import { createRasterizer } from './rasterize';
import { SlideCompileServiceKey } from './SlideCompileService';

export interface SlideExportRequest {
  /** Absolute path of the deck. */
  readonly file: string;
  /** Its text. The editor's copy, or else the file, when absent. */
  readonly source?: string;
}

export type SlidePptxResult =
  { ok: true; data: Uint8Array; report: PptxReport; durationMs: number } | TexFailure;

export type SlidePdfResult = { ok: true; data: Uint8Array; durationMs: number } | TexFailure;

const LANE = 'export';

const failed = (message: string): TexFailed =>
  new TexFailed({ ok: false, kind: 'failed', problems: [{ message }] });

/** Writes a deck as a PowerPoint or a PDF file. The caller saves the bytes. */
export class SlideExportService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  /**
   * `editable`: text, shapes and images are those of PowerPoint, and only what it cannot show is a picture.
   * `pictures`: each step of each slide is one picture.
   */
  async exportPptx(
    request: SlideExportRequest,
    mode: PptxInput['mode'],
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<SlidePptxResult> {
    const { clock } = this.workspace.platform;
    const started = clock.now();
    try {
      const open = await openDeck(this.workspace, request.file, request.source);
      const { deck, source } = open;
      if (deck.slides.length === 0) throw failed('There is no slide in this document.');
      const compile = async (show: RasterLayer) => {
        const scope = show === 'all' ? 'deck' : 'layer';
        const lane = `${LANE} ${show}`;
        const { pages, failure } = await compileDeck(
          this.workspace,
          open,
          { scope, lane, show },
          token,
        );
        if (failure) throw new TexFailed(failure);
        if (!pages) throw failed('TeX produced no page for this deck.');
        return pages;
      };
      // The first compile leaves the auxiliary files that the layers start from.
      const all = await compile('all');
      const { measurements } = all;
      const { rootDir } = await this.workspace
        .get(TikzContextServiceKey)
        .contextFor(request.file, source);
      const { values } = await readValues(this.workspace, rootDir);
      const drawing = createRasterizer(
        this.workspace,
        async (layer) => (layer === 'all' ? all : await compile(layer)).pdf,
        measurements,
        token,
      );
      try {
        const { data, report } = await exportPptx({
          source,
          deck,
          measurements,
          mode,
          values,
          loadImage: (name) => readSlideImage(this.workspace, request.file, source, name),
          rasterize: drawing.rasterize,
          created: new Date(clock.now()),
        });
        if (token.isCancellationRequested) throw new TexCancelled();
        return { ok: true, data, report, durationMs: clock.now() - started };
      } finally {
        await drawing.dispose();
      }
    } catch (error) {
      return texFailure(error);
    }
  }

  /** `handout` leaves out the steps: each slide is one page. */
  async exportPdf(
    request: SlideExportRequest,
    options: { handout?: boolean } = {},
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<SlidePdfResult> {
    try {
      const { source, preamble, file } = await openDeck(
        this.workspace,
        request.file,
        request.source,
      );
      const marked = plainSource(source, preamble);
      const compiled = await this.workspace.get(SlideCompileServiceKey).compile(
        {
          file,
          source,
          lane: LANE,
          ...(options.handout
            ? {
                // On the line that is there already, so that TeX names the lines of the document.
                marked: {
                  ...marked,
                  preamble: `\\PassOptionsToClass{handout}{beamer}${marked.preamble}`,
                },
                scope: 'layer',
              }
            : { marked, scope: 'deck' }),
        },
        token,
      );
      if (!compiled.ok) return compiled;
      return { ok: true, data: compiled.pdf, durationMs: compiled.durationMs };
    } catch (error) {
      return texFailure(error);
    }
  }
}

/** An included PNG or JPEG as it is on disk, for `loadImage` of the engine. Undefined for another format. */
export async function readSlideImage(
  workspace: AcadusWorkspace,
  file: string,
  source: string,
  name: string,
): ReturnType<PptxInput['loadImage']> {
  const { fs } = workspace.platform;
  const found = await workspace.get(TikzGraphicsServiceKey).locate(file, name, source);
  if (found.status !== 'found') return undefined;
  if (((await fs.stat(found.file))?.size ?? Infinity) > MAX_IMAGE_BYTES) return undefined;
  const data = await fs.readFile(found.file);
  const kind = sniffImage(data);
  if (kind === 'png') return { data, type: 'png' };
  return kind === 'jpg' ? { data, type: 'jpeg' } : undefined;
}

export const SlideExportServiceKey = serviceKey<SlideExportService>('acadus.slides.export');
