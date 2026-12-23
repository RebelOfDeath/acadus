import type { WorldBounds } from '@tikz-editor/core/coords/points';
import {
  applyEditAction,
  type EditAction,
  type EditActionApplyOptions,
} from '@tikz-editor/core/edit/actions';
import type { EditParseOptions } from '@tikz-editor/core/edit/parse-options';
import { collectSourceWorldBounds } from '@tikz-editor/core/edit/snapping/geometry';
import type {
  DocumentGraphicsResolution,
  DocumentGraphicsResolver,
} from '@tikz-editor/core/graphics/types';
import { parseTikz, type ParseTikzResult } from '@tikz-editor/core/parser/index';
import { renderTikzToSvgAsync } from '@tikz-editor/core/render/index';
import type { EvaluateTikzResult } from '@tikz-editor/core/semantic/evaluate';
import type { SvgRenderModel } from '@tikz-editor/core/svg/types';
import { withTexGlyphOutlines } from '@tikz-editor/core/text/tex/fonts/glyph-outlines';
import { createTexNodeTextEngine } from '@tikz-editor/core/text/tex-node-text-engine';
import type { NodeTextEngine } from '@tikz-editor/core/text/types';
import { engineContext } from './context';
import { withLibrariesTexNeeds } from './libraries';

/** Offsets into the document text (UTF-16 units), end exclusive. */
export interface TextRange {
  from: number;
  to: number;
}

/** One picture of a document. `index` is its place in the document, starting at 0. */
export interface FigureInfo {
  index: number;
  id: string;
  range: TextRange;
  startLine: number;
  endLine: number;
}

export interface EngineDiagnostic {
  severity: 'error' | 'warning' | 'info';
  message: string;
  code?: string;
  /** Where in the document, or undefined when it points into the preamble given as `context`. */
  range?: TextRange;
}

/** An image the host loaded. The key is the name exactly as `\includegraphics` writes it. */
export type GraphicAsset =
  | {
      status: 'resolved';
      mimeType: 'image/png' | 'image/jpeg' | 'image/svg+xml';
      dataBase64: string;
      widthPt: number;
      heightPt: number;
      /** Changes when the bytes change. */
      revision: string;
    }
  | { status: 'missing' }
  | { status: 'unsupported'; reason: string };

export interface SessionInput {
  /** The document as it is on disk or in the editor. */
  source: string;
  /** Which picture to show, by its place in the document. */
  figureIndex?: number;
  /**
   * Text that TeX reads before the document, such as the preamble of the paper that inputs this file. It gives
   * the engine the macros, colors and styles. Edits never change it.
   */
  context?: string;
  graphics?: ReadonlyMap<string, GraphicAsset>;
}

export interface SessionSnapshot {
  /** The document, without the context. */
  source: string;
  figures: FigureInfo[];
  figureIndex: number;
  /** SVG of the picture, y pointing down; world points have y pointing up (SVG y = -world y). */
  svg: string;
  model: SvgRenderModel;
  semantic: EvaluateTikzResult;
  parse: ParseTikzResult;
  /** World bounds in pt of each selectable element, by source id. */
  bounds: ReadonlyMap<string, WorldBounds>;
  diagnostics: EngineDiagnostic[];
  /** Image names the picture asks for that `graphics` did not have. */
  missingGraphics: string[];
  /** Length of `context` plus its separator. Engine spans are document offsets plus this. */
  contextLength: number;
}

export type EditOutcome =
  | {
      ok: true;
      source: string;
      /** The smallest single replacement that turns the old document into the new one. */
      change: { range: TextRange; text: string };
      /** What to select next, when the edit made or renamed elements. */
      selectIds?: string[];
      /** Set when only part of the selection could be edited. */
      note?: string;
    }
  | { ok: false; reason: string };

/** Smallest single replacement between two texts. Never splits a surrogate pair. */
export function smallestChange(before: string, after: string): { range: TextRange; text: string } {
  const max = Math.min(before.length, after.length);
  let start = 0;
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) start--;
  let end = 0;
  while (
    end < max - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  )
    end++;
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end--;
  return {
    range: { from: start, to: before.length - end },
    text: after.slice(start, after.length - end),
  };
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** The pictures of a document, without rendering them. */
export function parseFigures(source: string): FigureInfo[] {
  return figureInfos(parseTikz(source, { recover: true }), 0);
}

function figureInfos(parse: ParseTikzResult, offset: number): FigureInfo[] {
  const contextLines = offset === 0 ? 0 : parse.source.slice(0, offset).split('\n').length - 1;
  return parse.figures
    .filter((figure) => figure.span.from >= offset)
    .map((figure, index) => ({
      index,
      id: figure.id,
      range: { from: figure.span.from - offset, to: figure.span.to - offset },
      startLine: figure.startLine - contextLines,
      endLine: figure.endLine - contextLines,
    }));
}

/**
 * One open picture. The session holds the last rendered state and turns edit actions into new document text;
 * the owner of the document (a `TextDocument`, a file) applies the text and calls {@link update} with it. Undo
 * therefore belongs to the owner, and edits of the canvas, the source and a model share one history.
 */
export class TikzSession {
  #textEngine: Promise<NodeTextEngine> | undefined;
  #snapshot: SessionSnapshot | undefined;
  #generation = 0;
  /** What each snapshot was evaluated with, so that edits measure nodes and images the way the picture does. */
  readonly #evaluation = new WeakMap<
    SessionSnapshot,
    NonNullable<EditActionApplyOptions['evaluateOptions']>
  >();

  get snapshot(): SessionSnapshot | undefined {
    return this.#snapshot;
  }

  /**
   * Renders the picture. When calls overlap, the newest wins: an older call resolves to the newest snapshot
   * known when it ends and does not replace it.
   */
  async update(input: SessionInput): Promise<SessionSnapshot> {
    const generation = ++this.#generation;
    const snapshot = await this.#render(input);
    if (generation === this.#generation || !this.#snapshot) this.#snapshot = snapshot;
    return this.#snapshot;
  }

  async #render(input: SessionInput): Promise<SessionSnapshot> {
    const prefix = input.context ? `${engineContext(input.context).trimEnd()}\n` : '';
    const source = prefix + input.source;
    this.#textEngine ??= Promise.resolve(createTexNodeTextEngine());
    const textEngine = await this.#textEngine;
    const missing = new Set<string>();
    const graphicsResolver = resolverFor(
      input.graphics ?? new Map<string, GraphicAsset>(),
      missing,
    );

    const figures = figureInfos(parseTikz(source, { recover: true }), prefix.length);
    const figureIndex = Math.max(0, Math.min(input.figureIndex ?? 0, figures.length - 1));
    const activeFigureId = figures[figureIndex]?.id ?? null;
    const result = await withTexGlyphOutlines(() =>
      renderTikzToSvgAsync(source, {
        parse: { recover: true, activeFigureId, includeContextDefinitions: true },
        textEngine,
        graphicsResolver,
      }),
    );
    const all = [...result.parse.diagnostics, ...result.semantic.diagnostics];
    const snapshot: SessionSnapshot = {
      source: input.source,
      figures,
      figureIndex,
      svg: result.svg.svg,
      model: result.svg.model,
      semantic: withLibrariesTexNeeds(result.semantic, source),
      parse: result.parse,
      bounds: collectSourceWorldBounds(result.semantic.scene.elements),
      diagnostics: all.map((d) => ({
        severity: d.severity,
        message: d.message,
        ...(d.code === undefined ? {} : { code: d.code }),
        ...(d.span.from < prefix.length
          ? {}
          : { range: { from: d.span.from - prefix.length, to: d.span.to - prefix.length } }),
      })),
      missingGraphics: [...missing],
      contextLength: prefix.length,
    };
    this.#evaluation.set(snapshot, { textEngine, graphicsResolver });
    return snapshot;
  }

  /** Parse options that make the engine's edit functions act on the open picture. */
  parseOptions(snapshot: SessionSnapshot): EditParseOptions {
    const activeFigureId = snapshot.parse.activeFigureId;
    return {
      activeFigureId,
      preparedParse: { source: snapshot.parse.source, activeFigureId, result: snapshot.parse },
      colorAliases: snapshot.semantic.colorAliases,
    };
  }

  /** The document text after `action`, computed on the current snapshot. Changes no state. */
  apply(
    action: EditAction,
    options: Omit<EditActionApplyOptions, 'parseOptions'> = {},
  ): EditOutcome {
    const snapshot = this.#snapshot;
    if (!snapshot) return { ok: false, reason: 'No picture is open.' };
    const full = snapshot.parse.source;
    const evaluateOptions = this.#evaluation.get(snapshot);
    const result = applyEditAction(full, snapshot.semantic.editHandles, action, {
      ...(evaluateOptions ? { evaluateOptions } : {}),
      ...options,
      parseOptions: this.parseOptions(snapshot),
    });
    if (result.kind === 'unsupported') return { ok: false, reason: result.reason };
    if (result.kind === 'error') return { ok: false, reason: result.message };
    const change = smallestChange(full, result.newSource);
    const changed = change.text !== '' || change.range.to > change.range.from;
    if (changed && change.range.from < snapshot.contextLength) {
      return {
        ok: false,
        reason: 'This would change the preamble of the paper. Edit the preamble in its own file.',
      };
    }
    const offset = snapshot.contextLength;
    return {
      ok: true,
      source: result.newSource.slice(offset),
      change: {
        range: { from: change.range.from - offset, to: change.range.to - offset },
        text: change.text,
      },
      ...(result.selectedSourceIds ? { selectIds: result.selectedSourceIds } : {}),
      ...(result.kind === 'partial' ? { note: result.reason } : {}),
    };
  }
}

function resolverFor(
  graphics: ReadonlyMap<string, GraphicAsset>,
  missing: Set<string>,
): DocumentGraphicsResolver {
  const cacheKey = [...graphics]
    .map(
      ([name, asset]) => `${name}=${asset.status === 'resolved' ? asset.revision : asset.status}`,
    )
    .sort()
    .join('|');
  return {
    cacheKey,
    resolve: ({ filename }): DocumentGraphicsResolution => {
      const asset = graphics.get(filename);
      if (!asset) {
        missing.add(filename);
        return { status: 'missing' };
      }
      if (asset.status !== 'resolved') return asset;
      return {
        status: 'resolved',
        mimeType: asset.mimeType,
        dataBase64: asset.dataBase64,
        naturalWidthPt: asset.widthPt,
        naturalHeightPt: asset.heightPt,
        revision: asset.revision,
      };
    },
  };
}
