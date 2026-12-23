import { pt } from '@tikz-editor/core/coords/scalars';
import { type WorldBounds, worldPoint } from '@tikz-editor/core/coords/points';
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
import { documentFont, engineContext } from './context';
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
  const inert = inertSpans(parse.source);
  return parse.figures
    .filter((figure) => figure.span.from >= offset)
    .filter((figure) => !inert.some((s) => s.from <= figure.span.from && figure.span.from < s.to))
    .map((figure, index) => ({
      index,
      id: figure.id,
      range: { from: figure.span.from - offset, to: figure.span.to - offset },
      startLine: figure.startLine - contextLines,
      endLine: figure.endLine - contextLines,
    }));
}

/** Comments are matched so that an environment named in one does not count. */
const INERT = /(?<!\\)%.*|\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\}/g;

/**
 * Listings and comment environments, whose pictures are text. The engine knows only `verbatim`; the host, which
 * numbers the pictures the editor is opened on, knows these too.
 */
function inertSpans(source: string): TextRange[] {
  const spans: TextRange[] = [];
  const scan = new RegExp(INERT);
  for (let match = scan.exec(source); match; match = scan.exec(source)) {
    if (!match[1]) continue;
    const end = source.indexOf(`\\end{${match[1]}}`, scan.lastIndex);
    scan.lastIndex = end < 0 ? source.length : end;
    spans.push({ from: match.index, to: scan.lastIndex });
  }
  return spans;
}

/**
 * One open picture. The session holds the last rendered state and turns edit actions into new document text;
 * the owner of the document (a `TextDocument`, a file) applies the text and calls {@link update} with it. Undo
 * therefore belongs to the owner, and edits of the canvas, the source and a model share one history.
 */
export class TikzSession {
  /** One per table of class sizes; the empty key is 10 pt. */
  readonly #textEngines = new Map<string, Promise<NodeTextEngine>>();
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
    const font = documentFont(source);
    const sizes = font?.initialFont ?? '';
    let engine = this.#textEngines.get(sizes);
    if (!engine) {
      engine = createTexNodeTextEngine(font ? { namedFontSizes: font.textSizes } : {});
      this.#textEngines.set(sizes, engine);
    }
    const textEngine = await engine;
    const missing = new Set<string>();
    const graphicsResolver = resolverFor(
      input.graphics ?? new Map<string, GraphicAsset>(),
      missing,
    );

    const figures = figureInfos(parseTikz(source, { recover: true }), prefix.length);
    const figureIndex = Math.max(0, Math.min(input.figureIndex ?? 0, figures.length - 1));
    const activeFigureId = figures[figureIndex]?.id ?? null;
    const evaluate = font && {
      initialFont: font.initialFont,
      namedFontSizes: font.namedFontSizes,
    };
    const result = await withTexGlyphOutlines(() =>
      renderTikzToSvgAsync(source, {
        parse: { recover: true, activeFigureId, includeContextDefinitions: true },
        textEngine,
        graphicsResolver,
        ...(evaluate ? { evaluate } : {}),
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
    this.#evaluation.set(snapshot, { textEngine, graphicsResolver, ...evaluate });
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
    const all = snapshot.semantic.editHandles;
    const handles = all.filter(writesCoordinate);
    if (handles.length < all.length && WRITES_POSITIONS.has(action.kind)) {
      const targets = targetsOf(action);
      const lost = all.some(
        (h) => !writesCoordinate(h) && (targets.has(h.sourceRef.sourceId) || targets.has(h.id)),
      );
      if (lost) return { ok: false, reason: NOT_WRITTEN_HERE };
    }
    const run = (source: string, parseOptions: EditParseOptions) =>
      applyEditAction(source, handles.map(onCoordinate), placeable(full, snapshot, action), {
        ...(evaluateOptions ? { evaluateOptions } : {}),
        ...options,
        parseOptions,
      });
    let result = run(full, this.parseOptions(snapshot));
    if (result.kind === 'success' || result.kind === 'partial') {
      if (breaksPicture(full, result.newSource, snapshot, action)) {
        const opened = withOptionList(full, snapshot, action);
        if (opened === undefined) return { ok: false, reason: CANNOT_PLACE };
        const activeFigureId = snapshot.parse.activeFigureId;
        result = run(opened, {
          activeFigureId,
          colorAliases: snapshot.semantic.colorAliases,
        });
      }
    }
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

const CANNOT_PLACE = 'The editor cannot tell where to write this. Change it in the source.';

/**
 * Whether the result lost the `\begin` or `\end` of the picture, or changed text around it. The engine does that
 * when it has no place for an option, as on a `\matrix` without an option list. Only a change of a style
 * definition may touch what comes before the picture.
 */
function breaksPicture(
  before: string,
  after: string,
  snapshot: SessionSnapshot,
  action: EditAction,
): boolean {
  const figure = snapshot.parse.figures.find((f) => f.id === snapshot.parse.activeFigureId);
  if (!figure) return false;
  const text = before.slice(figure.span.from, figure.span.to);
  const begin = /^\\begin\s*\{[^}]*\}/.exec(text)?.[0] ?? '';
  const end = /\\end\s*\{[^}]*\}$/.exec(text)?.[0] ?? '';
  if (!after.endsWith(end + before.slice(figure.span.to))) return true;
  const actions =
    action.kind === 'setProperties'
      ? action.actions
      : action.kind === 'setProperty'
        ? [action]
        : [];
  if (actions.some((a) => a.level !== 'command')) return false;
  return !after.startsWith(before.slice(0, figure.span.from) + begin);
}

/**
 * A copy is moved by the engine itself, which writes a node's `at={(x,y)}` option as a bare coordinate. Such a
 * copy is placed on its original instead.
 */
function placeable(source: string, snapshot: SessionSnapshot, action: EditAction): EditAction {
  if (action.kind !== 'duplicateElements' && action.kind !== 'pasteStatements') return action;
  const copied =
    action.kind === 'pasteStatements'
      ? action.snippets
      : action.elementIds.map((id) => {
          const span = findStatement(snapshot, new Set([id]))?.span;
          return span ? source.slice(span.from, span.to) : '';
        });
  if (!copied.some((statement) => /\[[^\]]*\bat\s*=/.test(statement))) return action;
  return { ...action, delta: worldPoint(pt(0), pt(0)) };
}

function findStatement(snapshot: SessionSnapshot, ids: ReadonlySet<string>): Statement | undefined {
  const find = (list: readonly Statement[]): Statement | undefined => {
    for (const statement of list) {
      if (ids.has(statement.id)) return statement;
      const inner = find(statement.body ?? []);
      if (inner) return inner;
    }
    return undefined;
  };
  return find(snapshot.parse.figure.body as unknown as Statement[]);
}

/** The source with `[]` on the `\\matrix` the action styles, so that there is a place to write. */
function withOptionList(
  source: string,
  snapshot: SessionSnapshot,
  action: EditAction,
): string | undefined {
  const targets = targetsOf(action);
  if (action.kind === 'setProperties') for (const a of action.actions) targets.add(a.elementId);
  const statement = findStatement(snapshot, targets);
  if (!statement) return undefined;
  const at = statement.span.from + '\\matrix'.length;
  if (!source.startsWith('\\matrix', statement.span.from) || /^\s*\[/.test(source.slice(at)))
    return undefined;
  return `${source.slice(0, at)}[]${source.slice(at)}`;
}

interface Statement {
  id: string;
  span: TextRange;
  body?: Statement[];
}

/** The actions that write coordinates where a handle points. The others keep or remove whole statements. */
const WRITES_POSITIONS: ReadonlySet<EditAction['kind']> = new Set([
  'moveElement',
  'moveElements',
  'moveHandle',
  'resizeElement',
  'rotateElement',
  'alignElements',
  'distributeElements',
  'connectHandle',
  'deletePathPoint',
  'insertPathPoint',
  'splitPath',
  'joinPaths',
]);

const NOT_WRITTEN_HERE =
  'A macro, loop or other construct writes this position, so change it in the source.';

/**
 * The engine replaces the text of a handle with a new coordinate. For some constructs (a macro call, a loop, a
 * decorated path, a tree child) that text is not a coordinate, and writing there destroys source. A node
 * without `at` has an empty handle where one is inserted.
 */
function writesCoordinate(handle: EditHandle): boolean {
  if (handle.handleType !== 'coordinate') return true;
  const { from, to } = handle.sourceRef.sourceSpan;
  return from === to || AT_OPTION.test(handle.sourceText) || COORDINATE.test(handle.sourceText);
}

const COORDINATE = /^\s*(\+{1,2}\s*)?\([\s\S]*\)\s*$/;
const AT_OPTION = /^(\s*at\s*=\s*\{?\s*)(\([\s\S]*\))\s*\}?\s*$/;

type EditHandle = EvaluateTikzResult['editHandles'][number];

/**
 * A handle of `at={(x,y)}` covers the whole option, and the engine would replace the option by the bare
 * coordinate (`\node[(2,3)]`). Narrowed to the coordinate, the option stays.
 */
function onCoordinate(handle: EditHandle): EditHandle {
  const option = handle.handleType === 'coordinate' ? AT_OPTION.exec(handle.sourceText) : null;
  if (!option) return handle;
  const from = handle.sourceRef.sourceSpan.from + (option[1] as string).length;
  const text = option[2] as string;
  return {
    ...handle,
    sourceText: text,
    sourceRef: { ...handle.sourceRef, sourceSpan: { from, to: from + text.length } },
  } as EditHandle;
}

/** The elements and handles an action names. */
function targetsOf(action: EditAction): Set<string> {
  const { elementId, elementIds, handleId } = action as {
    elementId?: string;
    elementIds?: string[];
    handleId?: string;
  };
  return new Set([elementId, handleId, ...(elementIds ?? [])].filter((id) => id !== undefined));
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
