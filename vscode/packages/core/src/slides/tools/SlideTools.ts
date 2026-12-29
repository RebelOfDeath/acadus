// The logic of the acadus_slides_* tools: find decks, measure a slide, edit it, draw it, start a deck, export it.
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  type Deck,
  flattenElements,
  plainText,
  type Slide,
  type SlideEdit,
  type SlideElement,
} from '@acadus/slides';
import {
  type AcadusWorkspace,
  type CancellationToken,
  NEVER_CANCELLED,
  StalenessDetectorKey,
  ToolError,
} from '../../contracts';
import { parseLatexBindings } from '../../latex/LaTeXBindingParser';
import type { TexFailure } from '../../latex/TexRun';
import { TexFilesKey } from '../../latex/TexFiles';
import { relativize, resolveInProject } from '../../ops/support';
import { lineChanges } from '../../tikz/tools/diff';
import { TikzContextServiceKey } from '../../tikz/TikzContextService';
import { readValues } from '../../tikz/values';
import { compileDeck, openDeck, type OpenDeck } from '../openDeck';
import { rasterizePage } from '../rasterize';
import { SlideExportServiceKey } from '../SlideExportService';
import {
  type SlideTemplate,
  SlideTemplateError,
  type SlideTemplateService,
  SlideTemplateServiceKey,
} from '../SlideTemplateService';
import {
  boxOf,
  findingKey,
  findingsOf,
  lineOf,
  type Measured,
  round,
  sectionFindings,
  type SlideFinding,
  textOf,
} from './findings';
import { smallPictureText } from './pictureText';
import { type Placeholders, placeholdersOf } from './placeholders';
import { withIcons } from './icons';
import { applyGiven, type GivenOperation, slidesToMeasure } from './operations';

const MAX_OPERATIONS = 100;
/** Up to this many changed slides are compiled one by one, which is faster than the deck. */
const MAX_SINGLE = 3;
/** A larger picture is not sent along; the agent reads the file. */
const MAX_IMAGE_CONTENT = 2 * 1024 * 1024;
const DEFAULT_WIDTH_PX = 1280;

/** Calls that run at the same time do not cancel each other. */
let calls = 0;
const lane = (): string => `tool ${++calls}`;

export interface RenderedSlide {
  data: string;
  mimeType: 'image/png';
}

/** Asks the person. Throws when they refuse. */
type Confirm = (absolute: string) => Promise<void>;

const hashOf = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 16);

interface Opened extends OpenDeck {
  /** Relative to the project. */
  readonly name: string;
  readonly values: ReadonlyMap<string, string>;
}

/** What TeX said about some slides of a deck. */
interface Checked {
  measured: Measured;
  findings: SlideFinding[];
  errors: TexFailure['problems'];
}

export class SlideTools {
  private placeholders: Promise<Placeholders> | undefined;

  constructor(private readonly workspace: AcadusWorkspace) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  private get service(): SlideTemplateService {
    return this.workspace.get(SlideTemplateServiceKey);
  }

  private async open(file: string): Promise<Opened> {
    const absolute = await resolveInProject(this.workspace, file);
    let open: OpenDeck;
    try {
      open = await openDeck(this.workspace, absolute);
    } catch {
      throw new ToolError(`${file} could not be read. Give a path relative to the project.`);
    }
    const name = await relativize(this.workspace, absolute);
    if (open.deck.slides.length === 0) throw new ToolError(`${name} has no slide.`);
    const { rootDir } = await this.workspace
      .get(TikzContextServiceKey)
      .contextFor(absolute, open.source);
    const { values } = await readValues(this.workspace, rootDir);
    return { ...open, name, values };
  }

  private slideOf(open: Opened, index: number): Slide {
    const slide = open.deck.slides[index];
    if (slide) return slide;
    throw new ToolError(
      `${open.name} has slides 0 to ${open.deck.slides.length - 1}, not ${index}.`,
    );
  }

  async list(file: string | null): Promise<Record<string, unknown>> {
    if (file !== null) {
      const open = await this.open(file);
      const { deck, source, values, name } = open;
      const { theme } = deck;
      return {
        file: name,
        hash: hashOf(source),
        ...titleOf(deck, values),
        widthCm: deck.widthCm,
        heightCm: deck.heightCm,
        ...(theme.theme === undefined ? {} : { theme: theme.theme }),
        slides: deck.slides.map((slide) => ({
          slide: slide.index,
          title: slide.title ? plainText(slide.title.text, values) : null,
          ...(slide.section === undefined ? {} : { section: plainText(slide.section, values) }),
          steps: slide.stepCount,
          lines: linesOf(source, slide.range),
          elements: flattenElements(slide.elements).map((element) => element.kind),
          ...(slide.notes.length > 0 ? { hasNotes: true } : {}),
        })),
      };
    }
    const decks: Record<string, unknown>[] = [];
    for (const absolute of await this.workspace.get(TexFilesKey).all()) {
      const source = await this.workspace.platform.documents
        .readText(absolute)
        .catch(() => undefined);
      if (source === undefined || !/\\begin\s*\{frame\}|\{beamer\}/.test(source)) continue;
      const { deck } = await openDeck(this.workspace, absolute, source);
      if (!deck.isBeamer) continue;
      decks.push({
        file: await relativize(this.workspace, absolute),
        ...titleOf(deck, new Map()),
        slides: deck.slides.length,
        ...(deck.documentStart < 0 ? { partOfAnotherFile: true } : {}),
      });
    }
    return {
      decks,
      ...(decks.length === 0
        ? { next: 'Start one with acadus_slides_create, for example in slides/talk.tex.' }
        : {}),
    };
  }

  /** Compiles the given slides and says what is wrong with their layout. */
  private async check(
    open: Opened,
    slides: readonly number[],
    token: CancellationToken,
  ): Promise<Checked> {
    const measured: Measured = {
      placeholders: await (this.placeholders ??= this.service.builtInDecks().then(placeholdersOf)),
      source: open.source,
      deck: open.deck,
      values: open.values,
      overfull: [],
      measurements: { widthCm: open.deck.widthCm, heightCm: open.deck.heightCm, pages: [] },
    };
    const errors: TexFailure['problems'] = [];
    const runs = slides.length > MAX_SINGLE ? [undefined] : slides;
    for (const slide of runs) {
      const { pages, failure } = await compileDeck(
        this.workspace,
        open,
        slide === undefined
          ? { scope: 'deck', lane: lane() }
          : { scope: 'slide', lane: lane(), slide },
        token,
      );
      if (failure && failure.kind !== 'failed') throw new ToolError(reasonOf(failure));
      errors.push(...(failure?.problems ?? []));
      if (!pages) continue;
      measured.overfull = [...measured.overfull, ...pages.overfull];
      measured.measurements = {
        ...pages.measurements,
        pages: [...measured.measurements.pages, ...pages.measurements.pages],
      };
    }
    const checked = slides.map((index) => open.deck.slides[index] as Slide);
    const inPictures = await smallPictureText(this.workspace, open, measured, checked);
    return {
      measured,
      findings: checked.flatMap((slide) => [
        ...findingsOf(measured, slide),
        ...inPictures.filter((finding) => finding.slide === slide.index),
      ]),
      errors: errors.filter(
        (e, i) => errors.findIndex((o) => o.message === e.message && o.line === e.line) === i,
      ),
    };
  }

  async inspect(
    file: string,
    index: number | null,
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<Record<string, unknown>> {
    const open = await this.open(file);
    const { source, deck, values } = open;
    const head = {
      file: open.name,
      hash: hashOf(source),
      widthCm: deck.widthCm,
      heightCm: deck.heightCm,
    };
    if (index === null) {
      const { findings, errors } = await this.check(
        open,
        deck.slides.map((slide) => slide.index),
        token,
      );
      return {
        ...head,
        slides: deck.slides.length,
        findings: [...findings, ...sectionFindings(source, deck)],
        ...(errors.length > 0 ? { errors } : {}),
        note: 'Pass slide for the elements of one slide.',
      };
    }
    const slide = this.slideOf(open, index);
    const { measured, findings, errors } = await this.check(open, [index], token);
    const used = [
      ...new Set(
        [
          ...source
            .slice(slide.range.from, slide.range.to)
            .matchAll(/\\acadusvalue\s*\{([^{}]*)\}/g),
        ].map((match) => (match[1] as string).trim()),
      ),
    ];
    const figures = figuresOf(source, slide);
    const stale = new Set(
      used.length === 0 && figures.size === 0
        ? []
        : ((await this.workspace.tryGet(StalenessDetectorKey)?.allStale()) ?? []).map(
            (status) => status.artifactId,
          ),
    );
    return {
      ...head,
      slide: index,
      lines: linesOf(source, slide.range),
      title: slide.title ? slide.title.text : null,
      ...(slide.subtitle ? { subtitle: slide.subtitle.text } : {}),
      ...(slide.section === undefined ? {} : { section: slide.section }),
      ...(slide.options.length > 0 ? { options: slide.options } : {}),
      steps: slide.stepCount,
      ...(slide.transition === undefined ? {} : { transition: slide.transition }),
      elements: slide.elements.map((element) =>
        this.reported(measured, slide, element, { figures, stale }),
      ),
      ...(slide.notes.length > 0
        ? { notes: slide.notes.map((n) => source.slice(n.textRange.from, n.textRange.to).trim()) }
        : {}),
      ...(used.length > 0
        ? {
            values: used.map((id) => ({
              id,
              value: values.get(id) ?? null,
              ...(stale.has(id) ? { stale: true } : {}),
            })),
          }
        : {}),
      findings,
      ...(errors.length > 0 ? { errors } : {}),
      note: 'Positions are those of the top left corner in cm, y down, as TeX set them. Ids hold for this state of the file only.',
    };
  }

  private reported(
    measured: Measured,
    slide: Slide,
    element: SlideElement,
    bound: { figures: ReadonlyMap<string, string>; stale: ReadonlySet<string> },
  ): Record<string, unknown> {
    const { source, values } = measured;
    const figure = bound.figures.get(element.id);
    const pages = measured.measurements.pages.filter((page) => page.slide === slide.index);
    const box = boxOf(pages, element.id);
    const style = pages.flatMap((page) => page.texts).find((text) => text.id === element.id)?.style;
    const text = element.children ? '' : textOf(source, element, values);
    return {
      id: element.id,
      kind: element.kind,
      line: lineOf(source, element.range.from),
      ...(box
        ? { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) }
        : {}),
      // Only such an element can be moved. The others are where TeX puts them.
      placed: element.placement !== undefined,
      ...(element.overlay === undefined ? {} : { steps: element.overlay }),
      ...(element.block ? { style: element.block.style, title: element.block.title } : {}),
      ...(element.columnWidth === undefined ? {} : { columnWidth: element.columnWidth }),
      ...(element.image ? { image: element.image.name } : {}),
      ...(figure === undefined
        ? {}
        : { figure, ...(bound.stale.has(figure) ? { stale: true } : {}) }),
      ...(element.figureIndex === undefined ? {} : { picture: element.figureIndex }),
      ...(element.items
        ? {
            items: element.items.map((item, i) => ({
              item: i,
              text: source.slice(item.textRange.from, item.textRange.to).trim(),
              ...(item.level > 0 ? { level: item.level } : {}),
              ...(item.steps.length > 0 ? { steps: item.steps } : {}),
            })),
          }
        : text === ''
          ? {}
          : { text }),
      ...(style ? { fontSizePt: round(style.sizePt) } : {}),
      ...(element.children
        ? {
            children: element.children.map((child) => this.reported(measured, slide, child, bound)),
          }
        : {}),
    };
  }

  async edit(
    file: string,
    operations: GivenOperation[],
    options: { dryRun: boolean; expectedHash: string | null },
    token: CancellationToken = NEVER_CANCELLED,
    confirmOnline: () => Promise<void> = () => Promise.resolve(),
  ): Promise<Record<string, unknown>> {
    if (operations.length === 0) throw new ToolError('Give at least one operation.');
    if (operations.length > MAX_OPERATIONS) {
      throw new ToolError(`At most ${MAX_OPERATIONS} operations in one call.`);
    }
    const open = await this.open(file);
    const { source } = open;
    if (options.expectedHash !== null && options.expectedHash !== hashOf(source)) {
      throw new ToolError(
        `${open.name} changed since you read it (its hash is now ${hashOf(source)}). Inspect it again. Nothing was changed.`,
      );
    }
    operations = await withIcons(this.workspace, operations, confirmOnline);
    const needed = slidesToMeasure(operations).filter((index) => open.deck.slides[index]);
    // Without TeX the operations that need no positions still work. The others say what they need.
    const positions =
      needed.length > 0
        ? await this.check(open, needed, token).catch((error: unknown) => {
            if (token.isCancellationRequested) throw error;
            return undefined;
          })
        : undefined;
    const edit = applyGiven(
      source,
      operations,
      {
        ...(positions ? { measurements: positions.measured.measurements } : {}),
        ...(open.preamble === undefined ? {} : { preamble: open.preamble }),
      },
      (error) => this.workspace.platform.log.error(error instanceof Error ? error : String(error)),
    );
    const next = edit.source;

    const after: Opened = { ...open, ...(await openDeck(this.workspace, open.file, next)) };
    const changed = changedSlides(open, after);
    const all = (deck: Deck): number[] => deck.slides.map((slide) => slide.index);
    // Another preamble can change each slide.
    const before = changed.preamble ? all(open.deck) : changed.before;
    const touched = changed.preamble ? all(after.deck) : changed.after;
    const then =
      positions && before.every((index) => needed.includes(index))
        ? positions
        : await this.check(open, before, token).catch(() => undefined);
    const now = await this.check(after, touched, token).catch((error: unknown) => {
      if (token.isCancellationRequested) throw error;
      // The edit is still made. The answer says that nobody looked at it.
      return error instanceof Error ? error.message : String(error);
    });
    if (next !== source && !options.dryRun) {
      const applied = await this.workspace.platform.documents.applyEdits(
        open.file,
        textEdits(edit),
        {
          label: 'Edit slides',
          expectedText: source,
        },
      );
      if (!applied) {
        throw new ToolError(
          `${open.name} changed while the edit was computed. Inspect it again. Nothing was changed.`,
        );
      }
    }
    const known = new Set(then?.findings.map((f) => findingKey(then.measured, f)));
    const nameless = (f: SlideFinding): string => f.message.replace(/^Section \d+/, '');
    const had = new Set(sectionFindings(source, open.deck).map(nameless));
    const empty = sectionFindings(next, after.deck);
    return {
      file: open.name,
      changed: next !== source,
      dryRun: options.dryRun,
      hash: hashOf(options.dryRun ? source : next),
      slides: after.deck.slides.length,
      changedSlides: changed.after,
      ...(changed.preamble ? { preambleChanged: true } : {}),
      changes: lineChanges(source, next),
      ...(typeof now === 'string'
        ? { notChecked: now }
        : {
            newFindings: [
              ...now.findings.filter((f) => !known.has(findingKey(now.measured, f))),
              ...empty.filter((f) => !had.has(nameless(f))),
            ],
            remainingFindings: now.findings.length + empty.length,
            ...(now.errors.length > 0 ? { errors: now.errors } : {}),
          }),
    };
  }

  async render(
    file: string,
    index: number,
    step: number | null,
    widthPx: number | null,
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<{ result: Record<string, unknown>; images: RenderedSlide[] }> {
    const open = await this.open(file);
    this.slideOf(open, index);
    const width = Math.round(widthPx ?? DEFAULT_WIDTH_PX);
    if (width < 200 || width > 4000) throw new ToolError('widthPx goes from 200 to 4000.');
    const { pages, failure } = await compileDeck(
      this.workspace,
      open,
      { scope: 'slide', lane: lane(), slide: index },
      token,
    );
    const head = { file: open.name, slide: index };
    const errors = failure ? { errors: failure.problems } : {};
    const made = pages?.measurements.pages.filter((page) => page.slide === index) ?? [];
    if (!pages || made.length === 0) {
      if (failure && failure.kind !== 'failed') throw new ToolError(reasonOf(failure));
      return {
        result: {
          ...head,
          ok: false,
          ...errors,
          ...(failure?.log ? { logTail: failure.log.slice(-1500) } : {}),
        },
        images: [],
      };
    }
    const wanted = step ?? made.length;
    const page = made.find((p) => p.step === wanted);
    if (!page) throw new ToolError(`Slide ${index} has steps 1 to ${made.length}, not ${wanted}.`);
    const { widthCm } = pages.measurements;
    const data = await this.guarded(() =>
      rasterizePage(this.workspace, pages.pdf, { page: page.page, widthPx: width, widthCm }, token),
    );
    const folder = path.join(this.workspace.platform.env.cacheDir, 'slides', 'renders');
    const base = path.basename(open.name).replace(/\.\w+$/, '');
    const png = path.join(
      folder,
      `${base}-${index}-${wanted}-${hashOf(`${open.file}\0${width}\0${open.source}`)}.png`,
    );
    await this.fs.mkdir(folder);
    await this.fs.writeFileAtomic(png, data);
    const sent = data.byteLength <= MAX_IMAGE_CONTENT;
    return {
      result: {
        ...head,
        step: wanted,
        steps: made.length,
        ok: failure === undefined,
        png,
        ...errors,
        ...(sent ? {} : { note: 'The image is too large to send along. Read the file.' }),
      },
      images: sent ? [{ data: Buffer.from(data).toString('base64'), mimeType: 'image/png' }] : [],
    };
  }

  async create(
    file: string,
    template: string,
    metadata: { title: string | null; author: string | null },
  ): Promise<Record<string, unknown>> {
    if (!/\.tex$/i.test(file)) throw new ToolError('Give a file name that ends in .tex.');
    const absolute = await resolveInProject(this.workspace, file);
    const made = await this.guarded(() =>
      this.service.create(template, absolute, {
        ...(metadata.title === null ? {} : { title: metadata.title }),
        ...(metadata.author === null ? {} : { author: metadata.author }),
      }),
    );
    const listed = await this.list(await relativize(this.workspace, absolute));
    return {
      ...listed,
      template,
      copied: made.copied,
      ...(made.warnings.length > 0 ? { warnings: made.warnings } : {}),
      next: 'The slides are examples. Change or delete them with acadus_slides_edit, then look at each slide with acadus_slides_render.',
    };
  }

  async templates(): Promise<Record<string, unknown>> {
    return { templates: (await this.service.list()).map(described) };
  }

  /** Gives a deck the look of a template. */
  async applyTemplate(id: string, file: string, dryRun: boolean): Promise<Record<string, unknown>> {
    const open = await this.open(file);
    const { source, name } = open;
    const deck = { file: open.file, source };
    // The files of the template come first, and only when the document can take the change.
    const { edit, copied, warnings } = await this.guarded(() =>
      this.service.apply(id, deck, { dryRun }),
    );
    if (!dryRun && edit.source !== source) {
      const applied = await this.workspace.platform.documents.applyEdits(
        open.file,
        textEdits(edit),
        { label: 'Change slide template', expectedText: source },
      );
      if (!applied) throw new ToolError(`${name} changed meanwhile. Nothing in it was changed.`);
    }
    return {
      file: name,
      template: id,
      changed: edit.source !== source,
      dryRun,
      hash: hashOf(dryRun ? source : edit.source),
      copied,
      changes: lineChanges(source, edit.source),
      ...(warnings.length > 0 ? { warnings } : {}),
      next: 'Look at a few slides with acadus_slides_render: another theme leaves another height for the content.',
    };
  }

  /**
   * Adds a template from a folder or a `.tex` file. `confirm` is asked before a file that is not in the project is
   * read or written.
   */
  async addTemplate(
    from: string,
    options: { name: string | null; description: string | null; to: string },
    confirm: Confirm,
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<Record<string, unknown>> {
    const { to } = options;
    if (to !== 'project' && to !== 'personal') {
      throw new ToolError('"to" is project or personal.');
    }
    const given = path.resolve(this.workspace.root, from);
    const real = await this.fs.realpath(given).catch(() => undefined);
    if (real === undefined) throw new ToolError(`${from} does not exist.`);
    if (!(await this.inProject(real))) await confirm(real);
    if (to === 'personal') await confirm(this.service.folderOf('personal'));
    const source = /\.tex$/i.test(real)
      ? await this.workspace.platform.documents.readText(real).catch(() => undefined)
      : undefined;
    const { template, notes } = await this.guarded(() =>
      this.service.add(
        {
          from: real,
          to,
          ...(source === undefined ? {} : { source }),
          ...(options.name === null ? {} : { name: options.name }),
          ...(options.description === null ? {} : { description: options.description }),
        },
        token,
      ),
    );
    return {
      template: described(template),
      folder: await relativize(this.workspace, template.folder),
      ...(notes.length > 0 ? { notes } : {}),
    };
  }

  async export(
    file: string,
    options: {
      format: string;
      output: string | null;
      pictures: boolean;
      handout: boolean;
      overwrite: boolean;
    },
    confirm: Confirm,
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<Record<string, unknown>> {
    const { format } = options;
    if (format !== 'pptx' && format !== 'pdf') throw new ToolError('format is pptx or pdf.');
    const open = await this.open(file);
    const given =
      options.output === null
        ? open.file.replace(/\.\w+$/, `.${format}`)
        : path.resolve(this.workspace.root, options.output);
    if (!given.toLowerCase().endsWith(`.${format}`)) {
      throw new ToolError(`The output file has to end in .${format}.`);
    }
    // A link in the way would lead the export to another place than the one that is checked here.
    const target = path.join(await this.realFolder(path.dirname(given)), path.basename(given));
    const there = await this.fs.lstat(target).catch(() => undefined);
    if (there && there.type !== 'file') throw new ToolError(`${given} is not a plain file.`);
    if (there && !options.overwrite) {
      throw new ToolError(
        `${await relativize(this.workspace, target)} exists already. Pass overwrite to replace it, or another output.`,
      );
    }
    if (!(await this.inProject(target))) await confirm(target);
    const service = this.workspace.get(SlideExportServiceKey);
    const deck = { file: open.file, source: open.source };
    const pptx =
      format === 'pptx'
        ? await service.exportPptx(deck, options.pictures ? 'pictures' : 'editable', token)
        : undefined;
    const made = pptx ?? (await service.exportPdf(deck, { handout: options.handout }, token));
    const report = pptx?.ok ? pptx.report : undefined;
    if (!made.ok) {
      if (made.kind !== 'failed') throw new ToolError(reasonOf(made));
      return { file: open.name, ok: false, errors: made.problems };
    }
    await this.fs.mkdir(path.dirname(target));
    await this.fs.writeFileAtomic(target, made.data);
    return {
      file: open.name,
      ok: true,
      output: await relativize(this.workspace, target),
      bytes: made.data.byteLength,
      ...(report
        ? {
            slides: report.slides,
            pictures: report.pictures,
            ...(report.warnings.length > 0 ? { warnings: report.warnings } : {}),
          }
        : {}),
    };
  }

  /** The folder once each link on the way is followed. What does not exist yet stays as written. */
  private async realFolder(folder: string): Promise<string> {
    const real = await this.fs.realpath(folder).catch(() => undefined);
    if (real !== undefined) return real;
    const parent = path.dirname(folder);
    return parent === folder
      ? folder
      : path.join(await this.realFolder(parent), path.basename(folder));
  }

  private async inProject(real: string): Promise<boolean> {
    const relative = path.relative(await this.fs.realpath(this.workspace.root), real);
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  }

  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof SlideTemplateError)) {
        this.workspace.platform.log.error(error instanceof Error ? error : String(error));
      }
      throw new ToolError(error instanceof Error ? error.message : String(error));
    }
  }
}

function reasonOf(failure: TexFailure): string {
  return failure.kind === 'cancelled'
    ? 'The compile was cancelled.'
    : (failure.problems[0]?.message ?? 'TeX is not available.');
}

function described(template: SlideTemplate): Record<string, unknown> {
  const { id, name, description, origin, missing } = template;
  return {
    id,
    name,
    description,
    origin,
    ...(missing.length > 0
      ? { missing: missing.map((m) => (m.package ? `${m.file} (package ${m.package})` : m.file)) }
      : {}),
  };
}

/** The generated figure that an image shows, by the id of the element. */
function figuresOf(source: string, slide: Slide): Map<string, string> {
  const { from, to } = slide.range;
  const found = new Map<string, string>();
  const images = flattenElements(slide.elements).filter((element) => element.kind === 'image');
  for (const binding of parseLatexBindings(source.slice(from, to), '')) {
    if (binding.kind !== 'figure') continue;
    // A binding ends with the command that includes the image, also when its comment is above the element.
    const end = from + binding.endOffset;
    const image = images.find((e) => end > e.range.from && end <= e.range.to);
    if (image) found.set(image.id, binding.artifactId);
  }
  return found;
}

function titleOf(deck: Deck, values: ReadonlyMap<string, string>): { title?: string } {
  const { title } = deck.metadata;
  return title ? { title: plainText(title.text, values) } : {};
}

function linesOf(source: string, range: { from: number; to: number }): string {
  return `${lineOf(source, range.from)} to ${lineOf(source, Math.max(range.from, range.to - 1))}`;
}

function textEdits({ changes }: SlideEdit): { start: number; end: number; newText: string }[] {
  return changes.map(({ range, text }) => ({ start: range.from, end: range.to, newText: text }));
}

/** The slides whose text differs, and whether the preamble does. */
function changedSlides(
  before: OpenDeck,
  after: OpenDeck,
): { before: number[]; after: number[]; preamble: boolean } {
  const head = ({ source, deck }: OpenDeck): string =>
    source.slice(0, Math.max(0, deck.documentStart));
  const text = ({ source }: OpenDeck, { range }: Slide): string =>
    source.slice(range.from, range.to);
  const other = (one: OpenDeck, two: OpenDeck): number[] => {
    const left = new Map<string, number>();
    for (const slide of two.deck.slides) {
      const key = text(two, slide);
      left.set(key, (left.get(key) ?? 0) + 1);
    }
    return one.deck.slides.flatMap((slide) => {
      const key = text(one, slide);
      const count = left.get(key) ?? 0;
      if (count === 0) return [slide.index];
      left.set(key, count - 1);
      return [];
    });
  };
  return {
    before: other(before, after),
    after: other(after, before),
    preamble: head(before) !== head(after),
  };
}
