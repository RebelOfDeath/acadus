// The logic of the acadus_tikz_* tools: find a picture, measure it, edit it, compile it, and add images.
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { GraphicAsset } from '@acadus/tikz-engine';
import { type CancellationToken, processSucceeded, ToolError } from '../../contracts';
import type { AcadusWorkspace } from '../../contracts/workspace';
import { shouldEnterDirectory } from '../../latex/TexFiles';
import { relativize, resolveInProject } from '../../ops/support';
import { MAX_IMAGE_BYTES, TikzGraphicsServiceKey } from '../TikzGraphicsService';
import { type FoundIcon, TikzIconServiceKey } from '../TikzIconService';
import { TikzContextServiceKey, type TikzContext } from '../TikzContextService';
import { TikzPreviewServiceKey } from '../TikzPreviewService';
import {
  findTikzPictures,
  graphicsNames,
  groupEnd,
  stripComments,
  type TikzPictureSpan,
} from '../tex';
import { lineChanges } from './diff';
import { TikzEngineKey, type TikzEngine } from './engine';
import { findIcons } from './icons';
import { Editing, type Operation, Refused } from './operations';
import { findingKey, findingsOf, measures, Picture, reported, toCm } from './picture';

const MAX_FILES = 500;
const MAX_MEASURED = 40;
const MAX_OPERATIONS = 100;
/** A larger picture is not sent along; the agent reads the file. */
const MAX_IMAGE_CONTENT = 2 * 1024 * 1024;

export interface RenderedImage {
  data: string;
  mimeType: 'image/png';
}

const hashOf = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 16);

interface Opened {
  absolute: string;
  file: string;
  source: string;
  index: number;
  pictures: TikzPictureSpan[];
  context: TikzContext;
  picture: Picture;
}

export class TikzTools {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  private engine(): Promise<TikzEngine> {
    const loader = this.workspace.tryGet(TikzEngineKey);
    if (!loader) throw new ToolError('The diagram engine is not available in this build.');
    return loader.load();
  }

  private async read(file: string): Promise<{ absolute: string; file: string; source: string }> {
    const absolute = await resolveInProject(this.workspace, file);
    let source: string;
    try {
      source = await this.workspace.platform.documents.readText(absolute);
    } catch {
      throw new ToolError(`${file} could not be read. Give a path relative to the project.`);
    }
    return { absolute, file: await relativize(this.workspace, absolute), source };
  }

  /** `images` are those about to be added, so that they are measured at their real size. */
  private async open(
    file: string,
    wanted: number | null,
    images: readonly string[] = [],
  ): Promise<Opened> {
    const read = await this.read(file);
    const pictures = findTikzPictures(read.source);
    if (pictures.length === 0) {
      throw new ToolError(`${read.file} has no tikzpicture.`);
    }
    if (wanted === null && pictures.length > 1) {
      throw new ToolError(
        `${read.file} has ${pictures.length} pictures (at lines ${pictures.map((p) => p.startLine).join(', ')}). Pass picture, 0 to ${pictures.length - 1}.`,
      );
    }
    const index = wanted ?? 0;
    if (index < 0 || index >= pictures.length) {
      throw new ToolError(`${read.file} has pictures 0 to ${pictures.length - 1}, not ${index}.`);
    }
    const context = await this.workspace
      .get(TikzContextServiceKey)
      .contextFor(read.absolute, read.source);
    const picture = await Picture.open(
      {
        engine: await this.engine(),
        figureIndex: index,
        context: context.context,
        graphics: await this.graphics(read.absolute, read.source, images),
      },
      read.source,
    );
    return { ...read, index, pictures, context, picture };
  }

  private async graphics(
    file: string,
    source: string,
    images: readonly string[],
  ): Promise<Map<string, GraphicAsset>> {
    const names = [...new Set([...graphicsNames(source), ...images])];
    if (names.length === 0) return new Map();
    const loaded = await this.workspace.get(TikzGraphicsServiceKey).load(file, names, { source });
    return new Map(Object.entries(loaded));
  }

  private async texFiles(): Promise<string[]> {
    const out: string[] = [];
    const visit = async (dir: string, root: boolean): Promise<void> => {
      const entries = await this.fs.readDir(dir).catch(() => []);
      if (
        !root &&
        !shouldEnterDirectory(
          path.basename(dir),
          entries.map((e) => e.name),
        )
      )
        return;
      for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.name.startsWith('.') || out.length >= MAX_FILES) continue;
        const absolute = path.join(dir, entry.name);
        if (entry.type === 'directory') {
          if (entry.name !== 'node_modules') await visit(absolute, false);
        } else if (entry.type === 'file' && /\.(tex|tikz)$/i.test(entry.name)) out.push(absolute);
      }
    };
    await visit(this.workspace.root, true);
    return out;
  }

  async list(file: string | null): Promise<Record<string, unknown>> {
    const files = file === null ? await this.texFiles() : [(await this.read(file)).absolute];
    const pictures: Record<string, unknown>[] = [];
    let measured = 0;
    for (const absolute of files) {
      let read: { absolute: string; file: string; source: string };
      try {
        read = await this.read(await relativize(this.workspace, absolute));
      } catch (error) {
        if (file !== null) throw error;
        continue;
      }
      const spans = findTikzPictures(read.source);
      for (const span of spans) {
        const entry: Record<string, unknown> = {
          file: read.file,
          picture: span.index,
          lines: `${span.startLine} to ${span.endLine}`,
          ...captionOf(read.source, span),
        };
        if (measured < MAX_MEASURED) {
          measured++;
          try {
            const { picture } = await this.open(read.file, span.index);
            entry.widthCm = toCm(picture.description.widthPt);
            entry.heightCm = toCm(picture.description.heightPt);
          } catch (error) {
            entry.problem = error instanceof Error ? error.message : String(error);
          }
        }
        pictures.push(entry);
      }
    }
    return { pictures };
  }

  async inspect(
    file: string,
    index: number | null,
    columnWidthCm: number | null,
  ): Promise<Record<string, unknown>> {
    const opened = await this.open(file, index);
    const { picture, context } = opened;
    const { description, snapshot } = picture;
    const m = measures(
      opened.source,
      opened.index,
      context.paperWidths,
      description.widthPt,
      columnWidthCm ?? undefined,
    );
    return {
      file: opened.file,
      picture: opened.index,
      hash: hashOf(opened.source),
      widthCm: toCm(description.widthPt),
      heightCm: toCm(description.heightPt),
      leftCm: toCm(description.bounds.minX),
      bottomCm: toCm(description.bounds.minY),
      ...(m.columnWidthPt === undefined ? {} : { columnWidthCm: toCm(m.columnWidthPt) }),
      ...(m.printScale === 1 ? {} : { printScale: Math.round(m.printScale * 100) / 100 }),
      ...(context.rootFile !== undefined && !context.ownPreamble
        ? { preamble: await relativize(this.workspace, context.rootFile) }
        : {}),
      elements: description.elements.map(reported),
      ...iconsOf(opened),
      findings: findingsOf(picture, m),
      ...(snapshot.diagnostics.length > 0
        ? {
            engineProblems: snapshot.diagnostics.slice(0, 20).map((d) => ({
              severity: d.severity,
              message: d.message,
              ...(d.range ? { line: opened.source.slice(0, d.range.from).split('\n').length } : {}),
            })),
          }
        : {}),
      note: 'Positions are the centres of elements in cm, y up, measured by the diagram engine. acadus_tikz_render shows what TeX makes of it.',
    };
  }

  async edit(
    file: string,
    index: number | null,
    operations: Operation[],
    options: { dryRun: boolean; expectedHash: string | null; columnWidthCm: number | null },
    confirmOnline: () => Promise<void>,
  ): Promise<Record<string, unknown>> {
    if (operations.length === 0) throw new ToolError('Give at least one operation.');
    if (operations.length > MAX_OPERATIONS) {
      throw new ToolError(`At most ${MAX_OPERATIONS} operations in one call.`);
    }
    const images = operations.flatMap((o) =>
      o.op === 'addImage' && typeof o.image === 'string' ? [o.image.trim()] : [],
    );
    const opened = await this.open(file, index, images);
    const { picture, context, source } = opened;
    if (options.expectedHash !== null && options.expectedHash !== hashOf(source)) {
      throw new ToolError(
        `${opened.file} changed since you read it (its hash is now ${hashOf(source)}). Inspect it again. Nothing was changed.`,
      );
    }
    const measure = () =>
      measures(
        picture.source,
        opened.index,
        context.paperWidths,
        picture.description.widthPt,
        options.columnWidthCm ?? undefined,
      );
    const before = findingsOf(picture, measure());
    const elementsBefore = new Map(picture.description.elements.map((e) => [e.id, reported(e)]));
    const librariesBefore = new Set(picture.snapshot.semantic.scene.requiredTikzLibraries);

    const editing = new Editing(picture, await this.icons(operations, confirmOnline));
    for (const [position, operation] of operations.entries()) {
      try {
        await editing.apply(operation);
      } catch (error) {
        if (!(error instanceof Refused)) {
          this.workspace.platform.log.error(error instanceof Error ? error : String(error));
        }
        throw new ToolError(
          `Operation ${position + 1} (${operation.op}) was refused: ${error instanceof Error ? error.message : String(error)} Nothing was changed.`,
        );
      }
    }

    const next = picture.source;
    const after = findingsOf(picture, measure());
    const keys = new Set(before.map(findingKey));
    const left = new Set(after.map(findingKey));
    const startIds = editing.startIds();
    const changedElements = picture.description.elements.flatMap((element) => {
      const now = reported(element);
      const start = startIds.get(element.id);
      const then = start === undefined ? undefined : elementsBefore.get(start);
      const moved = !then || ['x', 'y', 'width', 'height', 'text'].some((k) => then[k] !== now[k]);
      if (!moved) return [];
      const rest = Object.fromEntries(
        Object.entries(now).filter(([key]) => key !== 'line' && key !== 'group'),
      );
      return [{ ...rest, ...(then ? {} : { added: true }) }];
    });

    const notes = [...editing.notes];
    const needed = picture.snapshot.semantic.scene.requiredTikzLibraries.filter(
      (library) => !librariesBefore.has(library) && !loadsLibrary(picture.everything, library),
    );
    if (needed.length > 0) notes.push(`The preamble needs \\usetikzlibrary{${needed.join(',')}}.`);

    if (next !== source && !options.dryRun) {
      const change = picture.engine.smallestChange(source, next);
      const applied = await this.workspace.platform.documents.applyEdits(
        opened.absolute,
        [{ start: change.range.from, end: change.range.to, newText: change.text }],
        { label: 'Edit TikZ picture', expectedText: source },
      );
      if (!applied) {
        throw new ToolError(
          `${opened.file} changed while the edit was computed. Inspect it again. Nothing was changed.`,
        );
      }
    }
    return {
      file: opened.file,
      picture: opened.index,
      changed: next !== source,
      dryRun: options.dryRun,
      hash: hashOf(options.dryRun ? source : next),
      widthCm: toCm(picture.description.widthPt),
      heightCm: toCm(picture.description.heightPt),
      changes: lineChanges(source, next),
      elements: changedElements,
      newFindings: after.filter((f) => !keys.has(findingKey(f))),
      fixedFindings: before.filter((f) => !left.has(findingKey(f))).length,
      remainingFindings: after.length,
      ...(notes.length > 0 ? { notes } : {}),
    };
  }

  /** The icons that operations name. One that is not known here is fetched when the person allows it. */
  private async icons(
    operations: readonly Operation[],
    confirmOnline: () => Promise<void>,
  ): Promise<Map<string, FoundIcon>> {
    const service = this.workspace.get(TikzIconServiceKey);
    const out = new Map<string, FoundIcon>();
    const wanted = operations.flatMap((o) =>
      o.op === 'addIcon' && typeof o.icon === 'string' ? [o.icon.trim()] : [],
    );
    let online: boolean | undefined;
    for (const id of new Set(wanted)) {
      let icon = await service.get(id, { online: false });
      if (!icon) {
        if (online === undefined) {
          online = await service.isOnline();
          if (!online) await confirmOnline();
          online = true;
        }
        icon = await service.get(id, { online }).catch((error: unknown) => {
          throw new ToolError(
            `The icon ${id} could not be loaded: ${error instanceof Error ? error.message : String(error)}. Nothing was changed.`,
          );
        });
      }
      if (icon) out.set(id, icon);
    }
    return out;
  }

  async searchIcons(
    query: string,
    iconSet: string | null,
    limit: number | null,
    confirmOnline: () => Promise<void>,
  ): Promise<Record<string, unknown>> {
    const service = this.workspace.get(TikzIconServiceKey);
    if (query.trim() === '') throw new ToolError('Give words to search for, such as "database".');
    const engine = await this.engine();
    const search = async (online: boolean) => {
      try {
        return await service.search(query, {
          online,
          ...(iconSet === null ? {} : { set: iconSet }),
          limit: limit ?? 20,
        });
      } catch (error) {
        throw new ToolError(error instanceof Error ? error.message : String(error));
      }
    };
    let result = await search(await service.isOnline());
    if (result.offlineOnly && result.icons.length === 0) {
      await confirmOnline();
      result = await search(true);
    }
    const icons = result.icons.flatMap((icon) => {
      try {
        engine.iconToTikz(icon.shape);
        return [
          {
            icon: icon.id,
            set: icon.set,
            license: icon.license,
            ...(engine.hasOwnColors(icon.shape) ? { ownColors: true } : {}),
          },
        ];
      } catch {
        return [];
      }
    });
    return {
      icons,
      ...(result.problem === undefined ? {} : { problem: result.problem }),
      next:
        icons.length > 0
          ? 'Place one with the operation {"op": "addIcon", "icon": "<icon>", "width": 1, "name": "..."} of acadus_tikz_edit. Keep to one set in a figure, so that the icons look alike. Logos can be trademarks of their owners.'
          : 'Try one common word, such as "robot" or "server".',
    };
  }

  async render(
    file: string,
    index: number | null,
    token?: CancellationToken,
  ): Promise<{ result: Record<string, unknown>; images: RenderedImage[] }> {
    const read = await this.read(file);
    const pictures = findTikzPictures(read.source);
    if (pictures.length === 0) throw new ToolError(`${read.file} has no tikzpicture.`);
    if (index === null && pictures.length > 1) {
      throw new ToolError(`${read.file} has ${pictures.length} pictures. Pass picture.`);
    }
    const figureIndex = index ?? 0;
    if (!pictures[figureIndex]) {
      throw new ToolError(`${read.file} has pictures 0 to ${pictures.length - 1}.`);
    }
    const compiled = await this.workspace
      .get(TikzPreviewServiceKey)
      .export({ file: read.absolute, source: read.source, figureIndex }, 'png', token);
    const base = `${path.basename(read.file).replace(/\.\w+$/, '')}-${figureIndex}-${hashOf(read.absolute + read.source)}`;
    const folder = path.join(this.workspace.platform.env.cacheDir, 'tikz', 'renders');
    const head = { file: read.file, picture: figureIndex };

    if (compiled.ok) {
      const png = path.join(folder, `${base}.png`);
      await this.fs.mkdir(folder);
      await this.fs.writeFileAtomic(png, compiled.data);
      const sent = compiled.data.byteLength <= MAX_IMAGE_CONTENT;
      return {
        result: {
          ...head,
          ok: true,
          compiledWith: 'TeX',
          png,
          ...(sent ? {} : { note: 'The image is too large to send along. Read the file.' }),
        },
        images: sent
          ? [{ data: Buffer.from(compiled.data).toString('base64'), mimeType: 'image/png' }]
          : [],
      };
    }
    if (compiled.kind !== 'no-tex') {
      return {
        result: {
          ...head,
          ok: false,
          compiledWith: 'TeX',
          errors: compiled.problems,
          ...(compiled.log ? { logTail: compiled.log.slice(-1500) } : {}),
        },
        images: [],
      };
    }
    return this.approximate(read, figureIndex, folder, base, compiled.problems[0]?.message);
  }

  /** Without TeX: the engine's own drawing, as PNG when rsvg-convert is there. */
  private async approximate(
    read: { absolute: string; file: string },
    figureIndex: number,
    folder: string,
    base: string,
    why: string | undefined,
  ): Promise<{ result: Record<string, unknown>; images: RenderedImage[] }> {
    const { picture } = await this.open(read.file, figureIndex);
    const svg = path.join(folder, `${base}.svg`);
    const png = path.join(folder, `${base}-approximate.png`);
    await this.fs.mkdir(folder);
    await this.fs.writeFileAtomic(svg, Buffer.from(picture.snapshot.svg));
    const converted = await this.workspace.platform.process.run({
      argv: ['rsvg-convert', '--zoom=3', '--background-color=white', `--output=${png}`, svg],
      cwd: folder,
      timeoutMs: 30_000,
    });
    const data = processSucceeded(converted)
      ? await this.fs.readFile(png).catch(() => undefined)
      : undefined;
    return {
      result: {
        file: read.file,
        picture: figureIndex,
        ok: true,
        compiledWith: 'engine',
        approximate: `This is not TeX output: ${why ?? 'TeX is not available.'} It is the diagram engine's approximation, so fonts and fine spacing differ.`,
        svg,
        ...(data ? { png } : {}),
      },
      images:
        data && data.byteLength <= MAX_IMAGE_CONTENT
          ? [{ data: Buffer.from(data).toString('base64'), mimeType: 'image/png' }]
          : [],
    };
  }

  /**
   * Copies an image into the project. `confirmOutside` is asked before a file that is not part of the project
   * is read.
   */
  async importImage(
    image: string,
    document: string,
    name: string | null,
    confirmOutside: (absolute: string) => Promise<void>,
  ): Promise<Record<string, unknown>> {
    const read = await this.read(document);
    const given = path.resolve(this.workspace.root, image);
    const real = await this.fs.realpath(given).catch(() => undefined);
    const stat = real === undefined ? undefined : await this.fs.stat(real);
    if (real === undefined || stat?.type !== 'file') {
      throw new ToolError(`${image} is not a file.`);
    }
    if (stat.size > MAX_IMAGE_BYTES) {
      throw new ToolError(
        `${image} is ${Math.ceil(stat.size / 1024 / 1024)} MB. Images up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB can be added.`,
      );
    }
    const root = await this.fs.realpath(this.workspace.root);
    const inside = path.relative(root, real);
    if (inside.startsWith('..') || path.isAbsolute(inside)) await confirmOutside(real);
    const result = await this.workspace
      .get(TikzGraphicsServiceKey)
      .importImage(
        read.absolute,
        { name: name ?? path.basename(given), data: await this.fs.readFile(real) },
        { source: read.source },
      );
    if (!result.ok) {
      throw new ToolError(
        result.needsRaster
          ? 'No program here turns this SVG into a PDF (rsvg-convert or inkscape). Install one, or give a PDF or PNG.'
          : result.reason,
      );
    }
    const { asset } = result.image;
    return {
      includePath: result.image.path,
      file: await relativize(this.workspace, result.image.file),
      ...(asset.status === 'resolved'
        ? { naturalWidthCm: toCm(asset.widthPt), naturalHeightCm: toCm(asset.heightPt) }
        : {
            problem:
              asset.status === 'unsupported' ? asset.reason : 'The image could not be read back.',
          }),
      ...(result.image.note ? { note: result.image.note } : {}),
      next: `Place it with the operation {"op": "addImage", "image": "${result.image.path}", "width": 3} of acadus_tikz_edit.`,
    };
  }
}

/** Icons by name: the engine lists the paths they are made of, and the edit tool moves them as a whole. */
function iconsOf(opened: Opened): { icons?: Record<string, unknown>[] } {
  const span = opened.pictures[opened.index]!;
  const icons = findIcons(opened.source, span.from, span.to).flatMap((icon) =>
    icon.name === undefined ? [] : [{ name: icon.name, icon: icon.icon }],
  );
  return icons.length > 0 ? { icons } : {};
}

function loadsLibrary(text: string, library: string): boolean {
  return [...stripComments(text).matchAll(/\\usetikzlibrary\s*\{([^}]*)\}/g)].some((match) =>
    match[1]!.split(',').some((name) => name.trim() === library),
  );
}

/** The caption and label of the figure around a picture. */
function captionOf(source: string, span: TikzPictureSpan): { caption?: string; label?: string } {
  const code = stripComments(source);
  const lines = code.split('\n');
  let from = -1;
  for (let i = span.startLine - 1; i >= 0; i--) {
    if (/\\end\s*\{(sub)?figure\*?\}/.test(lines[i]!) && i < span.startLine - 1) return {};
    if (/\\begin\s*\{(sub)?figure\*?\}/.test(lines[i]!)) {
      from = i;
      break;
    }
  }
  if (from < 0) return {};
  let to = span.endLine;
  while (to < lines.length && !/\\end\s*\{(sub)?figure\*?\}/.test(lines[to]!)) to++;
  const block = [...lines.slice(from, span.startLine - 1), ...lines.slice(span.endLine, to)].join(
    '\n',
  );
  const out: { caption?: string; label?: string } = {};
  const caption = /\\caption\s*(\[[^\]]*\])?\s*(?=\{)/.exec(block);
  if (caption) {
    const open = caption.index + caption[0].length;
    const end = groupEnd(block, open);
    if (end !== undefined)
      out.caption = block
        .slice(open + 1, end - 1)
        .replace(/\s+/g, ' ')
        .trim();
  }
  const label = /\\label\s*\{([^}]*)\}/.exec(block);
  if (label) out.label = label[1]!;
  return out;
}
