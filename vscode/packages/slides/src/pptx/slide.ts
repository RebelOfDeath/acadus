/** One Beamer slide as shapes: text, tables and images where PowerPoint can hold them, pictures for the rest. */

import { inlineRuns, type InlineOptions, plainText, resolveColor, type TextRun } from '../text';
import { argument } from '../tex';
import type {
  Box,
  ListItem,
  MeasuredPage,
  MeasuredText,
  PptxInput,
  Slide,
  SlideElement,
} from '../types';
import { fontFor } from './fonts';
import type { Fill, Ink } from './ink';
import type { Package, Relationships } from './opc';
import { changesInside, showsAt, textAtStep } from './overlay';
import { type Bullet, layOutText, type Scale, type TextContext, type TextPart } from './paragraphs';
import { imageSize } from './png';
import { frameXml, type Look, solidFill } from './skeleton';
import { parseTable, type TableCell } from '../tables';
import { tableProblem, tableRules, verticalLines } from './table';
import type { Animated } from './timing';
import { attributes } from './xml';

/** Pictures have this many dots per inch on the slide. */
const PICTURE_DPI = 300;
const CM_PER_POINT = 2.54 / 72.27;

/** Thrown when a slide changes between steps in a way that showing and hiding shapes cannot say. */
export class NeedsSlidePerStep extends Error {}

export interface SlideJob {
  input: PptxInput;
  slide: Slide;
  /** The number of the slide in the file, from 1. */
  number: number;
  /** The pages this slide has to show, in order of their steps. */
  pages: MeasuredPage[];
  /** What each page draws, by page number. Absent for a picture format that cannot be read. */
  inks: ReadonlyMap<number, Ink>;
  /** What the background of a page draws, for the few cases that need to know. */
  theme: (page: MeasuredPage) => Promise<Ink | undefined>;
  pack: Package;
  relationships: Relationships;
  scale: Scale;
  look: Look;
  classSize: number;
  definitions: InlineOptions;
  /** Whether the pages are parts of one frame that breaks, so that elements can be missing on this one. */
  broken: boolean;
  /** Colors of the theme that are known already, shared between slides. */
  colors: Map<string, string>;
  report: (element: string, reason: string) => void;
  warn: (message: string) => void;
}

export interface SlideShapes {
  xml: string;
  animated: Animated[];
  /** How many steps the animations go through. */
  steps: number;
  hasTitle: boolean;
}

interface Sink {
  xml: string[];
  animated: Animated[];
  /** Where native shapes are. */
  boxes: Box[];
  /** Whether they are in a block, whose fills reach beyond the elements. */
  filled?: boolean;
}

function union(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

const close = (a: number, b: number) => Math.abs(a - b) < 0.03;

function sameBox(a: Box, b: Box): boolean {
  return close(a.x, b.x) && close(a.y, b.y) && close(a.width, b.width) && close(a.height, b.height);
}

const NAMES: Readonly<Record<string, string>> = {
  text: 'Text',
  list: 'List',
  image: 'Image',
  tikz: 'Diagram',
  math: 'Formula',
  table: 'Table',
  code: 'Code',
  block: 'Block',
  titlepage: 'Title page',
  toc: 'Table of contents',
  raw: 'LaTeX',
};

/** How an enumeration writes its numbers, from the optional argument of the environment. */
/** The argument that says how items are numbered. Steps such as `[<+->]` can stand before it. */
function numberTemplate(text: string): string | undefined {
  let found = argument(text, 0, '[');
  while (found?.text.trim().startsWith('<')) found = argument(text, found.to, '[');
  return found?.text;
}

function numberingOf(template: string | undefined): string {
  const match = /^(\(?)\s*(?:\\(?:arabic|alph|Alph|roman|Roman)\*?|([1aAiI]))\s*([.)]?)/.exec(
    template?.trim() ?? '',
  );
  const kind = match?.[2] ?? '1';
  const name = { 1: 'arabic', a: 'alphaLc', A: 'alphaUc', i: 'romanLc', I: 'romanUc' }[kind];
  const end = match?.[1] === '(' ? 'ParenBoth' : match?.[3] === ')' ? 'ParenR' : 'Period';
  return `${name ?? 'arabic'}${end}`;
}

function colorDistance(a: string, b: string): number {
  const at = (color: string, from: number) => parseInt(color.slice(from, from + 2), 16);
  return Math.max(...[1, 3, 5].map((from) => Math.abs(at(a, from) - at(b, from))));
}

/** The text of a LaTeX fragment for a person who cannot see its picture. */
export function describe(latex: string, values: ReadonlyMap<string, string>): string {
  return plainText(latex, values).slice(0, 1000);
}

export class SlideWriter {
  private nextId = 2;
  private titled = false;
  private readonly texts = new Map<string, MeasuredText[]>();
  private readonly source: string;

  constructor(private readonly job: SlideJob) {
    this.source = job.input.source;
  }

  private get single(): boolean {
    return this.job.pages.length === 1;
  }

  private ink(page: MeasuredPage | undefined): Ink | undefined {
    return page && this.job.inks.get(page.page);
  }

  /** Whether this page has any part of the element, for a frame that goes on over several pages. */
  private present(element: SlideElement): boolean {
    const [page] = this.job.pages;
    return (
      !this.job.broken ||
      page === undefined ||
      page.boxes[element.id] !== undefined ||
      this.measured(page, element.id).length > 0 ||
      (element.children ?? []).some((child) => this.present(child))
    );
  }

  private visible(steps: SlideElement['steps'], inherited: readonly boolean[]): boolean[] {
    return this.job.pages.map(
      (page, index) => inherited[index] === true && showsAt(steps, page.step),
    );
  }

  private firstPage(visible: readonly boolean[]): MeasuredPage | undefined {
    return this.job.pages.find((_, index) => visible[index]);
  }

  /** The measured parts of an element on a page, in order. */
  private measured(page: MeasuredPage, id: string): MeasuredText[] {
    const key = `${page.page} ${id}`;
    let found = this.texts.get(key);
    if (!found) {
      found = page.texts.filter((text) => text.id === id).sort((a, b) => a.part - b.part);
      this.texts.set(key, found);
    }
    return found;
  }

  private context(): TextContext {
    const { scale, look, relationships, classSize, colors } = this.job;
    return { scale, look, relationships, classSize, namedColor: (name) => colors.get(name) };
  }

  private runs(latex: string): ReturnType<typeof inlineRuns> {
    return inlineRuns(latex, this.job.input.values, this.job.definitions);
  }

  /**
   * The text for the steps this file slide shows. Throws when a look that changes inside the text would need a file
   * slide for each step, and returns `undefined` when even then the text cannot be known.
   */
  private atStep(latex: string, visible: readonly boolean[], what: string): string | undefined {
    if (!changesInside(latex)) return latex;
    if (!this.single && visible.filter(Boolean).length > 1) {
      throw new NeedsSlidePerStep(`part of ${what} changes from step to step`);
    }
    const page = this.firstPage(visible);
    return page && textAtStep(latex, page.step);
  }

  /** Everything the slide shows, as shapes. */
  async write(): Promise<SlideShapes> {
    const { slide, pages } = this.job;
    const all = pages.map(() => true);
    const sink: Sink = { xml: [], animated: [], boxes: [] };
    const covered: { box: Box; page: number }[] = [];
    this.titled = await this.title(sink, 'title', all);
    await this.title(sink, 'subtitle', all);
    for (const element of slide.elements) await this.element(element, all, sink);

    for (const page of pages) {
      for (const [id, box] of Object.entries(page.boxes)) {
        if (this.isContent(id)) covered.push({ box, page: page.page });
      }
      for (const box of sink.boxes) covered.push({ box, page: page.page });
    }
    await this.leftovers(sink, covered);
    await this.checkSteps(sink);
    this.footer(sink, all);
    return {
      xml: sink.xml.join(''),
      animated: sink.animated.filter(({ visible }) => visible.includes(false)),
      steps: pages.length,
      hasTitle: this.titled,
    };
  }

  /** The texts at the foot of the page. What is behind them is in the background. */
  private footer(sink: Sink, visible: readonly boolean[]): void {
    const { pages, number, input } = this.job;
    const { widthCm } = input.measurements;
    const texts = pages[0]?.footer ?? [];
    const said = (page: MeasuredPage) =>
      JSON.stringify(page.footer?.map(({ runs, x }) => [runs, x.toFixed(1)]) ?? []);
    if (pages.some((page) => said(page) !== said(pages[0] ?? page))) {
      throw new NeedsSlidePerStep('the text at its foot changes from step to step');
    }
    for (const { runs, x, width, baseline, align, style } of texts) {
      // The fonts of PowerPoint are a little wider, so the box has room on the side the text grows to.
      const room = width * 0.25 + 0.2;
      const before = align === 'left' ? 0 : Math.min(room, x);
      const after = align === 'right' ? 0 : Math.min(room, Math.max(0, widthCm - x - width));
      const side = align === 'center' ? Math.min(before, after) : undefined;
      this.textShape(
        sink,
        'Footer',
        [
          {
            runs: runs.map((run) => ({
              text: run.text,
              // A number that is not that of the slide in the file stays as it was printed.
              ...(run.number === number ? { slideNumber: true } : {}),
              from: 0,
              to: 0,
            })),
            x: x - (side ?? before),
            baseline,
            lineWidth: width + (side ?? before) + (side ?? after),
            maxLines: 1,
            style,
            align,
            hang: 0,
            level: 0,
          },
        ],
        visible,
        [],
      );
    }
  }

  /** Whether the box of this id is drawn by the export. The box of a container also spans what lies between. */
  private isContent(id: string): boolean {
    const find = (elements: readonly SlideElement[]): SlideElement | undefined => {
      for (const element of elements) {
        if (element.id === id) return element;
        const inner = element.children && find(element.children);
        if (inner) return inner;
      }
      return undefined;
    };
    const element = find(this.job.slide.elements);
    return element !== undefined && element.kind !== 'columns' && element.kind !== 'column';
  }

  /** A click that changes nothing here but something on the page is a change that no element explains. */
  private async checkSteps(sink: Sink): Promise<void> {
    const { pages } = this.job;
    const { widthCm, heightCm } = this.job.input.measurements;
    const whole = { x: 0, y: 0, width: widthCm, height: heightCm };
    if (pages.length > 1) {
      const themes = await Promise.all(pages.map((page) => this.job.theme(page)));
      const last = themes.at(-1);
      if (last && themes.some((theme) => theme && !theme.same(last, whole))) {
        throw new NeedsSlidePerStep('its background changes from step to step');
      }
    }
    for (let step = 1; step < pages.length; step++) {
      if (sink.animated.some(({ visible }) => visible[step] !== visible[step - 1])) continue;
      const before = this.ink(pages[step - 1]);
      const after = this.ink(pages[step]);
      if (before && after && !after.same(before, whole)) {
        throw new NeedsSlidePerStep('its steps change something that no single element explains');
      }
    }
  }

  private add(
    sink: Sink,
    xml: (id: number) => string,
    visible: readonly boolean[],
    box: Box,
    options: {
      text: boolean;
      filled?: boolean;
      paragraphs?: { index: number; visible: boolean[] }[];
    },
  ): number {
    const id = this.nextId++;
    sink.xml.push(xml(id));
    sink.boxes.push(box);
    if (options.paragraphs) {
      for (const paragraph of options.paragraphs) {
        sink.animated.push({
          shape: id,
          paragraph: paragraph.index,
          visible: paragraph.visible,
          text: true,
        });
      }
    } else {
      sink.animated.push({
        shape: id,
        visible,
        text: options.text,
        ...(options.filled ? { filled: true } : {}),
      });
    }
    return id;
  }

  // Titles

  private async title(
    sink: Sink,
    kind: 'title' | 'subtitle',
    visible: readonly boolean[],
  ): Promise<boolean> {
    const { slide, pages, look, scale } = this.job;
    const title = slide[kind];
    const page = pages[0];
    if (!title || !page || title.text.trim() === '') return false;
    const id = `${slide.index}/${kind}`;
    const text = this.measured(page, id)[0];
    const latex = this.atStep(title.text, visible, `its ${kind}`);
    const read = latex === undefined ? undefined : this.runs(latex);
    if (!text) {
      if (kind === 'title' && read && read.runs.length > 0) {
        this.hiddenTitle(sink, read.runs);
        this.job.warn(
          `Slide ${slide.index + 1}: TeX did not say where the title is, so it is only in the outline.`,
        );
        return true;
      }
      return false;
    }
    this.requireSamePlace(id, visible, 'the title');
    if (!read || read.runs.length === 0 || read.unsupported.length > 0) {
      const box = page.boxes[id] ?? this.lineBox(text);
      if (kind === 'title')
        this.hiddenTitle(sink, read?.runs ?? [{ text: title.text, from: 0, to: 0 }]);
      await this.picture(sink, {
        id,
        name: kind === 'title' ? 'Title' : 'Subtitle',
        visible,
        alt: describe(title.text, this.job.input.values),
        reason: read?.unsupported[0]?.reason ?? 'Its text changes from step to step.',
        box: () => box,
      });
      return kind === 'title';
    }
    const box = page.boxes[id];
    const part = this.part(read, text, box, box ? box.y + box.height : undefined);
    const isTitle = kind === 'title';
    const laid = layOutText(
      [part],
      this.context(),
      isTitle ? { color: look.title, font: look.titleFont } : undefined,
    );
    const name = isTitle ? 'Title' : 'Subtitle';
    this.add(
      sink,
      (shape) =>
        `<p:sp><p:nvSpPr><p:cNvPr id="${shape}" name="${name} ${shape - 1}"/>` +
        (isTitle
          ? '<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>'
          : '<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>') +
        `<p:spPr>${frameXml('a:xfrm', scale.frame(laid.box))}${isTitle ? '' : RECTANGLE}</p:spPr>` +
        `<p:txBody>${TEXT_BODY}<a:lstStyle/>${laid.xml}</p:txBody></p:sp>`,
      visible,
      laid.box,
      { text: true },
    );
    return isTitle;
  }

  /** A title above the slide: not drawn, but read by screen readers and shown in the outline. */
  private hiddenTitle(sink: Sink, runs: readonly TextRun[]): void {
    const { scale, look, input } = this.job;
    const height = (look.titleSize / 100) * CM_PER_POINT;
    const box = {
      x: 0,
      y: -(height * 1.5) / scale.factor,
      width: input.measurements.widthCm,
      height: height / scale.factor,
    };
    const id = this.nextId++;
    const text = runs
      .map((run) => run.text)
      .join('')
      .replace(/[\s\u2029]+/g, ' ');
    const plain = layOutText(
      [
        {
          runs: [{ text, from: 0, to: 0 }],
          x: 0,
          baseline: box.y + box.height * 0.8,
          lineWidth: box.width,
          maxLines: 1,
          style: { sizePt: 10, family: 'cmss', bold: false, italic: false, color: look.title },
          hang: 0,
          level: 0,
        },
      ],
      this.context(),
      { color: look.title, font: look.titleFont },
    );
    sink.xml.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Title ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>` +
        `<p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${frameXml('a:xfrm', scale.frame(box))}</p:spPr>` +
        `<p:txBody>${TEXT_BODY}<a:lstStyle/>${plain.xml}</p:txBody></p:sp>`,
    );
  }

  // Text

  private lineBox(text: MeasuredText): Box {
    const size = text.style.sizePt * CM_PER_POINT;
    return {
      x: text.x,
      y: text.baseline - size,
      width: Math.max(0.1, text.lineWidth),
      height: size * 1.4,
    };
  }

  /** Throws when a native shape would have to move or change its look between the steps on which it shows. */
  private requireSamePlace(id: string, visible: readonly boolean[], what: string): void {
    const pages = this.job.pages.filter((_, index) => visible[index]);
    const first = pages[0];
    if (!first) return;
    const texts = this.measured(first, id);
    const box = first.boxes[id];
    for (const page of pages.slice(1)) {
      const other = page.boxes[id];
      if (box && other && !(close(box.x, other.x) && close(box.y, other.y))) {
        throw new NeedsSlidePerStep(`${what} moves from step to step`);
      }
      for (const text of this.measured(page, id)) {
        const before = texts.find(({ part }) => part === text.part);
        if (!before) continue;
        if (!close(before.x, text.x) || !close(before.baseline, text.baseline)) {
          throw new NeedsSlidePerStep(`${what} moves from step to step`);
        }
      }
    }
  }

  private part(
    read: ReturnType<typeof inlineRuns>,
    text: MeasuredText,
    box: Box | undefined,
    limit: number | undefined,
  ): TextPart {
    const leading = text.style.sizePt * 1.2 * CM_PER_POINT;
    const room = limit === undefined ? 0 : limit - text.baseline;
    const page = this.job.pages.find((candidate) => candidate.texts.includes(text));
    this.learnColors(read.runs, text, limit, page);
    // The measured start of centered text is where its first line starts, so the box says where the line does.
    const start = box && box.x < text.x ? box.x : text.x;
    const width = text.lineWidth > 0 ? text.lineWidth : (box?.width ?? 1);
    const align = read.align ?? this.alignment({ ...text, x: start }, limit, page);
    const placed = align === 'center' || align === 'right';
    // Text that starts inside its box, such as a title, ends as far from the other side.
    const indent = box ? Math.max(0, text.x - box.x) : 0;
    const inside = box ? Math.max(box.width - 2 * indent, box.width / 2) : width;
    return {
      runs: read.runs,
      x: placed ? start : text.x,
      baseline: text.baseline,
      lineWidth: placed ? Math.min(width, box?.width ?? width) : Math.min(width, inside),
      maxLines: limit === undefined ? 1 : Math.max(1, 1 + Math.floor(room / leading + 0.1)),
      style: text.style,
      align,
      hang: 0,
      level: 0,
    };
  }

  /** Centered and right aligned text, seen from the empty space beside it. */
  private alignment(
    text: MeasuredText,
    limit: number | undefined,
    page: MeasuredPage | undefined,
  ): TextPart['align'] {
    const size = text.style.sizePt * CM_PER_POINT;
    const region = {
      x: text.x - 0.02,
      y: text.baseline - size * 0.9,
      width: text.lineWidth + 0.04,
      height: Math.max(size * 1.2, (limit ?? 0) - text.baseline + size * 0.9),
    };
    const drawn = this.ink(page)?.bounds(region);
    if (!drawn || !(text.lineWidth > 0.5)) return undefined;
    const gaps = ({ x, width }: Box) => [x - text.x, text.x + text.lineWidth - x - width] as const;
    if (drawn.height > size * 1.9) {
      // Of several lines the last one is short, so it shows best where the lines are set.
      const height = size * 0.9;
      const end = this.ink(page)?.bounds({ ...region, y: drawn.y + drawn.height - height, height });
      if (!end || end.x - drawn.x < 0.15) return undefined;
      const [before, after] = gaps(end);
      if (Math.abs(before - after) < 0.25) return 'center';
      return after < 0.12 ? 'right' : undefined;
    }
    const [left, right] = gaps(drawn);
    if (left < 0.15) return undefined;
    if (Math.abs(left - right) < 0.12) return 'center';
    return right < 0.12 ? 'right' : undefined;
  }

  /** Finds how the page draws a color that only the theme knows. */
  private learnColors(
    runs: readonly TextRun[],
    text: MeasuredText,
    limit: number | undefined,
    page: MeasuredPage | undefined,
  ): void {
    const { colors, look } = this.job;
    const names = new Set(
      runs.flatMap(({ colorName }) => (colorName && !colors.has(colorName) ? [colorName] : [])),
    );
    const [name] = names;
    if (name === undefined) return;
    const size = text.style.sizePt * CM_PER_POINT;
    const known = [text.style.color, ...runs.flatMap(({ color }) => color ?? [])];
    const found = this.ink(page)
      ?.colors({
        x: text.x,
        y: text.baseline - size,
        width: text.lineWidth,
        height: Math.max(size * 1.3, (limit ?? 0) - text.baseline + size),
      })
      .find(
        ({ color, share }) =>
          share > 0.01 && known.every((other) => colorDistance(color, other) > 40),
      );
    if (names.size === 1 && found) colors.set(name, found.color);
    else if (name === 'structure') colors.set(name, look.accent);
  }

  private textShape(
    sink: Sink,
    name: string,
    parts: readonly TextPart[],
    visible: readonly boolean[],
    partVisible: readonly (readonly boolean[])[],
  ): void {
    const { scale } = this.job;
    const laid = layOutText(parts, this.context());
    const differ = partVisible.some((own) => own.some((shown, index) => shown !== visible[index]));
    this.add(
      sink,
      (id) =>
        `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name} ${id - 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr>${frameXml('a:xfrm', scale.frame(laid.box))}${RECTANGLE}<a:noFill/></p:spPr>` +
        `<p:txBody>${TEXT_BODY}<a:lstStyle/>${laid.xml}</p:txBody></p:sp>`,
      visible,
      laid.box,
      {
        text: true,
        ...(differ
          ? {
              paragraphs: laid.paragraphs.flatMap(([from, to], index) =>
                Array.from({ length: to - from + 1 }, (_, offset) => ({
                  index: from + offset,
                  visible: [...(partVisible[index] ?? visible)],
                })),
              ),
            }
          : {}),
      },
    );
  }

  private async textElement(element: SlideElement, visible: boolean[], sink: Sink): Promise<void> {
    const latex = this.atStep(
      this.source.slice(element.innerRange.from, element.innerRange.to),
      visible,
      'a text',
    );
    const page = this.firstPage(visible);
    if (!page) return;
    const read = latex === undefined ? undefined : this.runs(latex);
    if (read?.runs.length === 0 && read.unsupported.length === 0) return;
    const texts = this.measured(page, element.id);
    const box = page.boxes[element.id];
    const first = texts[0];
    if (!read || !first || read.unsupported.length > 0) {
      const reason = !read
        ? 'Part of its text shows on some steps only.'
        : (read.unsupported[0]?.reason ?? 'TeX did not say where its text starts.');
      await this.elementPicture(element, visible, sink, reason);
      return;
    }
    this.requireSamePlace(element.id, visible, 'a text');
    const bottom = box ? box.y + box.height : undefined;
    const caption = await this.caption(element, read, first, page, bottom);
    if (caption) {
      this.textShape(sink, 'Caption', [caption], visible, []);
      return;
    }
    const paragraphs = this.paragraphs(read);
    const parts: TextPart[] = [];
    if (paragraphs.length === texts.length) {
      texts.forEach((text, index) => {
        const next = texts[index + 1];
        const limit = next ? next.baseline - next.style.sizePt * CM_PER_POINT : bottom;
        parts.push(this.part(paragraphs[index] ?? read, text, box, limit));
      });
    } else parts.push(this.part(read, first, box, bottom));
    this.textShape(sink, 'Text', parts, visible, []);
  }

  /** What Beamer writes before a caption. */
  private captionName(element: SlideElement): string | undefined {
    if (!this.source.startsWith('\\caption', element.range.from)) return undefined;
    if (this.source.startsWith('\\caption*', element.range.from)) return undefined;
    const before = this.source.slice(0, element.range.from);
    const isTable = before.lastIndexOf('\\begin{table') > before.lastIndexOf('\\begin{figure');
    const { theme } = this.job.input.deck.theme;
    const numbered =
      theme === 'metropolis' || /\\setbeamertemplate\s*\{caption\}\s*\[numbered\]/.test(before);
    const name = isTable ? 'Table' : 'Figure';
    if (!numbered) return name;
    const parts = before.split(isTable ? '\\begin{table' : '\\begin{figure');
    return `${name} ${parts.slice(1).filter((part) => part.includes('\\caption')).length + 1}`;
  }

  /** A caption with the words before it, whose start is only known from what the page shows. */
  private async caption(
    element: SlideElement,
    read: ReturnType<typeof inlineRuns>,
    text: MeasuredText,
    page: MeasuredPage,
    limit: number | undefined,
  ): Promise<TextPart | undefined> {
    const words = this.captionName(element);
    if (words === undefined) return undefined;
    const part = this.part(read, text, undefined, limit);
    const size = text.style.sizePt * CM_PER_POINT;
    const room = Math.min(text.x, size * words.length * 0.75);
    const ink = this.ink(page);
    const line = { y: text.baseline - size * 0.9, height: size * 1.2 };
    const before = ink?.bounds({ ...line, x: text.x - room, width: room - 0.02 });
    if (!before) return undefined;
    const theme = await this.job.theme(page);
    if (theme && ink?.isIn(theme, before)) {
      // Another package sets the words, so they are in the background and only the caption itself is text.
      part.align = 'left';
      part.lineWidth = Math.min(part.lineWidth, this.job.input.measurements.widthCm - part.x);
      return part;
    }
    const all = ink?.bounds({ ...line, x: before.x - 0.02, width: part.lineWidth + 0.04 });
    const color = this.job.colors.get('structure');
    part.runs = [{ text: `${words}: `, ...(color ? { color } : {}), from: 0, to: 0 }, ...read.runs];
    part.x = before.x;
    part.align = 'left';
    if (all && part.maxLines === 1) {
      // One line is centered in Beamer, and stays so when someone edits it.
      const middle = all.x + all.width / 2;
      const half = Math.min(part.lineWidth / 2, middle, this.job.input.deck.widthCm - middle);
      part.x = middle - half;
      part.lineWidth = half * 2;
      part.align = 'center';
    }
    return part;
  }

  private paragraphs(read: ReturnType<typeof inlineRuns>): ReturnType<typeof inlineRuns>[] {
    const result: TextRun[][] = [[]];
    for (const run of read.runs) {
      run.text.split('\u2029').forEach((text, index) => {
        if (index > 0) result.push([]);
        if (text !== '') result.at(-1)?.push({ ...run, text });
      });
    }
    return result.filter((runs) => runs.length > 0).map((runs) => ({ ...read, runs }));
  }

  // Lists

  private bullet(
    item: ListItem,
    text: MeasuredText,
    page: MeasuredPage,
    numbering: string,
    number: number,
  ): { bullet: Bullet; hang: number } {
    const size = text.style.sizePt * CM_PER_POINT;
    const room = Math.min(1.1, text.x);
    // Next to the text nothing is drawn but the fill of a block.
    const behind = this.ink(page)?.colorAt(text.x - 0.04, text.baseline - size * 0.3);
    const drawn = this.ink(page)?.bounds(
      {
        x: text.x - room,
        y: text.baseline - size * 0.85,
        width: room - 0.03,
        // What is lower can be the edge of a block.
        height: size * 0.95,
      },
      behind,
    );
    const color =
      (drawn &&
        this.ink(page)
          ?.colors(drawn)
          .find(({ color }) => color !== behind)?.color) ??
      this.job.colors.get(item.ordered ? 'enumerate item.fg' : 'itemize item.fg') ??
      this.job.look.accent;
    const hang = Math.max(drawn ? text.x - drawn.x : 0, item.ordered ? size * 1.3 : size * 0.9);
    if (item.ordered) return { bullet: { numbering, startAt: number, color }, hang };
    // The shape of the mark says which of the usual ones it is.
    let char = '\u2022';
    let share = 0.26;
    if (drawn) {
      const ink = this.ink(page);
      const third = drawn.width / 3;
      const side = (x: number) => ink?.bounds({ ...drawn, x, width: third }, behind)?.height ?? 0;
      const left = side(drawn.x);
      const right = side(drawn.x + 2 * third);
      if (drawn.width > drawn.height * 2) return { bullet: { char: '\u2013', color }, hang };
      if (left > right * 1.5) {
        char = '\u25ba';
        share = 0.57;
      } else if ((ink?.coverage(drawn, behind) ?? 0) > 0.92) {
        char = '\u25aa';
        share = 0.24;
      }
    }
    const percent = drawn
      ? Math.min(200, Math.max(40, Math.round((drawn.height / (size * share)) * 10) * 10))
      : 100;
    return { bullet: { char, color, ...(percent === 100 ? {} : { percent }) }, hang };
  }

  private async listElement(element: SlideElement, visible: boolean[], sink: Sink): Promise<void> {
    const items = element.items ?? [];
    const { pages } = this.job;
    const inner = this.source.slice(element.innerRange.from, element.innerRange.to);
    const environment = /^\s*\\begin\s*\{enumerate\}/.exec(inner);
    const template = environment && numberTemplate(inner.slice(environment[0].length));
    const base = Math.min(...items.map(({ level }) => level));
    this.requireSamePlace(element.id, visible, 'a list');

    interface Entry {
      item: ListItem;
      visible: boolean[];
      page: MeasuredPage | undefined;
      text: MeasuredText | undefined;
      read: ReturnType<typeof inlineRuns> | undefined;
      problem?: string;
      number: number;
    }
    const counters: number[] = [];
    const entries: Entry[] = items.map((item, index) => {
      const own = this.visible(item.steps, visible);
      const level = item.level - base;
      counters.length = level + 1;
      const counts = item.ordered && !item.label;
      counters[level] = (counters[level] ?? 0) + (counts ? 1 : 0);
      const page = this.firstPage(own);
      const latex = this.atStep(
        this.source.slice(item.textRange.from, item.textRange.to),
        own,
        'a list item',
      );
      const read = latex === undefined ? undefined : this.runs(latex);
      const text = page && this.measured(page, element.id).find(({ part }) => part === index);
      const problem = !read
        ? 'Part of its text shows on some steps only.'
        : (read.unsupported[0]?.reason ??
          (page && !text ? 'TeX did not say where it is.' : undefined));
      return {
        item,
        visible: own,
        page,
        text,
        read,
        number: counters[level] ?? 1,
        ...(problem === undefined ? {} : { problem }),
      };
    });
    const placed = entries.filter(
      ({ page, text }) => page !== undefined && (text !== undefined || !this.job.broken),
    );
    if (placed.every(({ text }) => text === undefined)) {
      if (placed.length > 0) {
        await this.elementPicture(element, visible, sink, 'TeX did not say where its items are.');
      }
      return;
    }

    let group: { parts: TextPart[]; visible: boolean[][] } = { parts: [], visible: [] };
    const flush = () => {
      if (group.parts.length === 0) return;
      const any = pages.map((_, index) => group.visible.some((own) => own[index]));
      this.textShape(sink, 'List', group.parts, any, group.visible);
      group = { parts: [], visible: [] };
    };
    for (const [index, entry] of placed.entries()) {
      const { item, page, text, read } = entry;
      if (!page) continue;
      // An item with nothing but an inner list in it has no text of its own to place.
      if (!text && read?.runs.length === 0 && read.unsupported.length === 0) continue;
      const box = page.boxes[element.id];
      const next = placed.slice(index + 1).find((other) => other.text !== undefined)?.text;
      const limit = next
        ? next.baseline - next.style.sizePt * CM_PER_POINT
        : box && box.y + box.height;
      if (entry.problem !== undefined || !read || !text) {
        flush();
        const start = text ? text.baseline - text.style.sizePt * CM_PER_POINT * 1.05 : box?.y;
        if (start === undefined) continue;
        // Bullets and numbers are close to the text. A label can be as far away as the edge of the list.
        const from = text?.x ?? box?.x ?? 0;
        const near = Math.max(0, from - 1);
        const x = item.label === undefined ? near : Math.min(near, box?.x ?? near);
        const region: Box = {
          x,
          y: start,
          width: (text?.lineWidth ?? box?.width ?? 1) + from - x,
          height: Math.max(0.3, (limit ?? start + 1) - start),
        };
        await this.picture(sink, {
          id: element.id,
          name: 'List item',
          visible: entry.visible,
          alt: describe(
            this.source.slice(item.textRange.from, item.textRange.to),
            this.job.input.values,
          ),
          reason: entry.problem ?? 'TeX did not say where it is.',
          box: () => region,
        });
        continue;
      }
      const part = this.part(read, text, undefined, limit);
      part.level = item.level - base;
      part.align = read.align;
      const { bullet, hang } = this.bullet(
        item,
        text,
        page,
        numberingOf(part.level === 0 ? (template ?? undefined) : undefined),
        entry.number,
      );
      part.hang = hang;
      const label = item.label === undefined ? undefined : this.runs(item.label);
      if (label) {
        const plain = label.runs.map((run) => run.text).join('');
        const color = 'color' in bullet ? bullet.color : text.style.color;
        if ([...plain].length === 1 && label.unsupported.length === 0) {
          part.bullet = { char: plain, color };
        } else if (plain !== '') {
          // A tab goes to the hanging indent, which is where the text of the item starts.
          part.runs = [
            ...label.runs.map((run) => (run.color ? run : { ...run, color, colorName: undefined })),
            { text: '\t', from: 0, to: 0 },
            ...part.runs,
          ];
        }
      } else part.bullet = bullet;
      group.parts.push(part);
      group.visible.push(entry.visible);
    }
    flush();
  }

  // Tables, images, code and blocks

  private async tableElement(element: SlideElement, visible: boolean[], sink: Sink): Promise<void> {
    const reason = this.nativeTable(element, visible, sink);
    if (reason !== undefined) await this.elementPicture(element, visible, sink, reason);
  }

  /** Adds a PowerPoint table, or says why it cannot. */
  private nativeTable(element: SlideElement, visible: boolean[], sink: Sink): string | undefined {
    const { scale } = this.job;
    const page = this.firstPage(visible);
    const box = page?.boxes[element.id];
    if (!page || !box) return 'TeX did not say where it is.';
    const latex = this.source.slice(element.innerRange.from, element.innerRange.to);
    if (changesInside(latex)) {
      if (!this.single) throw new NeedsSlidePerStep('part of a table changes from step to step');
      return 'Part of it shows on some steps only.';
    }
    const table = parseTable(this.source, element.innerRange);
    if (!table) return 'It is not a plain tabular.';
    if (element.range.from !== element.innerRange.from) {
      const before = this.source.slice(element.range.from, element.innerRange.from);
      if (/\\(?:resizebox|scalebox|rotatebox|adjustbox)/.test(before)) {
        return 'It is scaled or turned as a whole.';
      }
    }
    const problem = tableProblem(this.source, table);
    if (problem !== undefined) return problem;
    this.requireSamePlace(element.id, visible, 'a table');

    interface Cell extends TableCell {
      text: MeasuredText | undefined;
      read: ReturnType<typeof inlineRuns>;
    }
    const texts = new Map(this.measured(page, element.id).map((text) => [text.part, text]));
    let part = 0;
    const rows = table.rows.map(({ cells }) =>
      cells.map((cell): Cell => {
        const read = this.runs(this.source.slice(cell.range.from, cell.range.to));
        return { ...cell, text: texts.get(part++), read };
      }),
    );
    const cells = rows.flat();
    const refused = cells.find(({ read }) => read.unsupported.length > 0);
    if (refused) {
      return `One of its cells cannot be text. ${refused.read.unsupported[0]?.reason ?? ''}`.trim();
    }
    const style = cells.find(({ text }) => text)?.text?.style;
    if (!style || cells.some(({ text, read }) => read.runs.length > 0 && !text)) {
      return 'TeX did not say where all its cells are.';
    }

    // Column edges: a column starts where the text that is farthest to the left in it starts.
    const gap = 6 * CM_PER_POINT;
    const left = table.align.map((_, column) =>
      Math.min(
        ...cells.flatMap((cell) => (cell.column === column && cell.text ? [cell.text.x] : [])),
      ),
    );
    const edges = left.map((x) => x - gap);
    edges[0] = Math.min(box.x, left[0] ?? box.x);
    edges.push(box.x + box.width);
    for (let i = edges.length - 2; i > 0; i--) {
      if (!Number.isFinite(edges[i])) edges[i] = ((edges[i - 1] ?? 0) + (edges[i + 1] ?? 0)) / 2;
    }
    if (edges.some((edge, index) => index > 0 && edge - (edges[index - 1] ?? 0) < 0.05)) {
      return 'Its columns cannot be told apart.';
    }

    const font = fontFor(style.family);
    const size = style.sizePt * font.scale * CM_PER_POINT;
    const above = style.sizePt * 0.86 * CM_PER_POINT;
    // A cell over several rows is centered between them, so its baseline is not that of its row.
    const baselines = rows.map(
      (row) => row.find((cell) => cell.text && cell.rows === 1)?.text?.baseline,
    );
    const known = baselines.flatMap((baseline, row) =>
      baseline === undefined ? [] : [{ baseline, row }],
    );
    const first = known[0];
    if (!first) return 'Its rows cannot be told apart.';
    const line = style.sizePt * 1.24 * CM_PER_POINT;
    let last = first;
    const base = baselines.map((baseline, row) => {
      if (baseline !== undefined) last = { baseline, row };
      return last.baseline + (row - last.row) * line;
    });
    const rules = tableRules(this.source, table, element.innerRange);
    const tops = base.map((baseline, row) => {
      if (row === 0) return Math.min(box.y, baseline - above);
      // The rules of booktabs keep a distance from the row below.
      const spaced = rules.some((rule) => rule.row === row && rule.spaced);
      return baseline - above - (spaced ? style.sizePt * 0.28 * CM_PER_POINT : 0);
    });
    const bottom = Math.max(
      box.y + box.height,
      (base.at(-1) ?? 0) + style.sizePt * 0.36 * CM_PER_POINT,
    );
    tops.push(bottom);
    if (tops.some((top, index) => index > 0 && top <= (tops[index - 1] ?? 0))) {
      return 'Its rows cannot be told apart.';
    }

    const verticals = verticalLines(table.columns);
    const border = (tag: string, rule: number | undefined) =>
      rule === undefined
        ? `<a:${tag} w="0"><a:noFill/></a:${tag}>`
        : `<a:${tag} w="${Math.max(3175, Math.round(rule * scale.factor * 12700))}">${solidFill(style.color)}</a:${tag}>`;
    const ruleAt = (row: number, column: number) => {
      const found = rules.filter(
        (rule) => rule.row === row && column >= rule.from && column <= rule.to,
      );
      return found.length === 0 ? undefined : Math.max(...found.map(({ width }) => width));
    };
    const background = (cell: TableCell): string => {
      const name = cell.background ?? table.rows[cell.row]?.background;
      const color =
        name &&
        (this.job.colors.get(name) ?? resolveColor(name, this.job.definitions.colors ?? undefined));
      return color ? solidFill(color) : '<a:noFill/>';
    };
    const context = this.context();
    const properties = (cell: TableCell, margins: string, anchor = '') =>
      `<a:tcPr ${margins}${anchor}>` +
      border('lnL', verticals.has(cell.column) ? 0.4 : undefined) +
      border('lnR', verticals.has(cell.column + cell.span) ? 0.4 : undefined) +
      border('lnT', ruleAt(cell.row, cell.column)) +
      border('lnB', ruleAt(cell.row + cell.rows, cell.column)) +
      `${background(cell)}</a:tcPr>`;
    const xmlRows = rows.map((row, at) => {
      const height = (tops[at + 1] ?? 0) - (tops[at] ?? 0);
      const margin = Math.max(0, (base[at] ?? 0) - size * font.ascent - (tops[at] ?? 0));
      let xml = '';
      for (let column = 0; column < table.align.length; column++) {
        const cell = row.find((other) => other.column === column);
        const over = rows
          .slice(0, at)
          .flat()
          .find(
            (other) =>
              other.row + other.rows > at &&
              column >= other.column &&
              column < other.column + other.span,
          );
        if (over) {
          const merged = column > over.column ? ' hMerge="1" vMerge="1"' : ' vMerge="1"';
          xml += EMPTY_CELL(merged);
          continue;
        }
        if (!cell) {
          const covered = row.some(
            (other) => column > other.column && column < other.column + other.span,
          );
          xml += EMPTY_CELL(covered ? ' hMerge="1"' : '');
          continue;
        }
        const start = edges[column] ?? 0;
        const end = edges[Math.min(column + cell.span, edges.length - 1)] ?? 0;
        const inner = Math.max(0, Math.min((left[column] ?? start) - start, (end - start) / 4));
        const isLast = column + cell.span >= table.align.length;
        const right = isLast && inner < 0.05 ? 0 : Math.min(gap, (end - start) / 4);
        // Only the side the text is set against has a margin, so that it has all the room TeX gave it.
        const middle = cell.align === 'center' ? inner - right : 0;
        const before = cell.align === 'left' ? inner : Math.max(0, middle);
        // A cell with lines of a fixed width keeps them that wide.
        const wraps = /[pmbX]/.test(table.columns) && cell.text && cell.text.lineWidth > 0;
        const after =
          cell.align === 'right'
            ? right
            : wraps
              ? Math.max(0, end - (cell.text?.x ?? 0) - (cell.text?.lineWidth ?? 0))
              : Math.max(0, -middle);
        const laid = layOutText(
          [
            {
              runs: cell.read.runs,
              x: start + before,
              baseline: base[at] ?? 0,
              lineWidth: end - start - before - after,
              maxLines:
                cell.rows > 1 || /[pmbX]/.test(table.columns)
                  ? Math.max(1, Math.round((height * cell.rows) / line))
                  : 1,
              style: cell.text?.style ?? style,
              align: cell.align,
              hang: 0,
              level: 0,
            },
          ],
          context,
        );
        const margins =
          `marL="${scale.emu(before)}" marR="${scale.emu(after)}" ` +
          `marT="${scale.emu(cell.rows > 1 ? 0 : margin)}" marB="0"`;
        xml +=
          `<a:tc${attributes({
            rowSpan: cell.rows > 1 ? Math.min(cell.rows, rows.length - at) : undefined,
            gridSpan: cell.span > 1 ? cell.span : undefined,
          })}><a:txBody><a:bodyPr/><a:lstStyle/>${laid.xml}</a:txBody>` +
          `${properties(cell, margins, cell.rows > 1 ? ' anchor="ctr"' : '')}</a:tc>`;
      }
      return `<a:tr h="${scale.emu(height)}">${xml}</a:tr>`;
    });
    const grid = table.align
      .map(
        (_, index) =>
          `<a:gridCol w="${scale.emu((edges[index + 1] ?? 0) - (edges[index] ?? 0))}"/>`,
      )
      .join('');
    const area = {
      x: edges[0] ?? 0,
      y: tops[0] ?? 0,
      width: (edges.at(-1) ?? 0) - (edges[0] ?? 0),
      height: bottom - (tops[0] ?? 0),
    };
    const header = rules.some(({ row }) => row === 1) ? ' firstRow="1"' : '';
    this.add(
      sink,
      (id) =>
        `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id - 1}"/><p:cNvGraphicFramePr>` +
        `<a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${frameXml('p:xfrm', scale.frame(area))}` +
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>' +
        `<a:tblPr${header}><a:tableStyleId>{2D5ABB26-0587-4C30-8999-92F81FD0307C}</a:tableStyleId></a:tblPr>` +
        `<a:tblGrid>${grid}</a:tblGrid>${xmlRows.join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
      visible,
      area,
      { text: false },
    );
    return undefined;
  }

  private async imageElement(element: SlideElement, visible: boolean[], sink: Sink): Promise<void> {
    const reason = await this.nativeImage(element, visible, sink);
    if (reason !== undefined) await this.elementPicture(element, visible, sink, reason);
  }

  private async nativeImage(
    element: SlideElement,
    visible: boolean[],
    sink: Sink,
  ): Promise<string | undefined> {
    const { image } = element;
    const page = this.firstPage(visible);
    const box = page?.boxes[element.id];
    if (!page || !box) return 'TeX did not say where it is.';
    if (!image) return 'The name of its file is not known.';
    if (/\b(trim|clip|viewport|angle|page|decodearray|draft)\b/.test(image.options)) {
      return 'It is cropped or turned by options of \\includegraphics.';
    }
    const loaded = await this.job.input.loadImage(image.name);
    if (!loaded) return 'Its format is not PNG or JPEG, so it is drawn from the page.';
    const size = imageSize(loaded.data);
    if (!size || size.type !== loaded.type || size.width === 0 || size.height === 0) {
      return 'Its file could not be read as PNG or JPEG.';
    }
    if (
      /\\caption\s*[[{]/.test(this.source.slice(element.innerRange.from, element.innerRange.to))
    ) {
      return 'It has a caption, which stays with it in one picture.';
    }
    this.requireSamePlace(element.id, visible, 'an image');
    const place = this.imagePlace(box, page, size.width / size.height, image.options);
    if (!place) return 'TeX drew it in another shape than its file has.';
    const part = this.job.pack.addMedia(loaded.data, loaded.type);
    this.addPicture(
      sink,
      part,
      place,
      visible,
      'Image',
      image.name.split('/').at(-1) ?? image.name,
    );
    return undefined;
  }

  /** The place of the image itself inside the measured box, which can be wider when the image is centered. */
  private imagePlace(
    box: Box,
    page: MeasuredPage,
    ratio: number,
    options: string,
  ): Box | undefined {
    const matches = (candidate: Box) =>
      Math.abs(candidate.width / candidate.height / ratio - 1) < 0.03;
    if (matches(box)) return box;
    const stretched =
      /\bwidth\s*=/.test(options) &&
      /\bheight\s*=/.test(options) &&
      !/keepaspectratio/.test(options);
    const drawn = this.ink(page)?.bounds(box);
    if (drawn && (matches(drawn) || stretched)) return drawn;
    if (box.width / box.height > ratio) {
      // As high as the box and centered or at the left, as far as the ink tells.
      const width = box.height * ratio;
      const middle = drawn ? drawn.x + drawn.width / 2 : box.x + box.width / 2;
      const x = Math.min(Math.max(middle - width / 2, box.x), box.x + box.width - width);
      return { x, y: box.y, width, height: box.height };
    }
    return undefined;
  }

  private addPicture(
    sink: Sink,
    part: string,
    box: Box,
    visible: readonly boolean[],
    name: string,
    alt: string,
  ): void {
    const { scale, relationships } = this.job;
    const relationship = relationships.part('image', part);
    this.add(
      sink,
      (id) =>
        `<p:pic><p:nvPicPr><p:cNvPr${attributes({ id, name: `${name} ${id - 1}`, descr: alt })}/><p:cNvPicPr>` +
        `<a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${relationship}"/>` +
        `<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frameXml('a:xfrm', scale.frame(box))}${RECTANGLE}</p:spPr></p:pic>`,
      visible,
      box,
      { text: false },
    );
  }

  private async codeElement(element: SlideElement, visible: boolean[], sink: Sink): Promise<void> {
    const latex = this.source.slice(element.innerRange.from, element.innerRange.to);
    const match =
      /^\s*\\begin\{(verbatim|Verbatim)\}[ \t]*\n([\s\S]*?)\n?[ \t]*\\end\{\1\}\s*$/.exec(latex);
    const page = this.firstPage(visible);
    const box = page?.boxes[element.id];
    const ink = this.ink(page);
    const drawn = box && ink?.bounds(box);
    const lines = (match?.[2] ?? '').split('\n');
    const longest = Math.max(...lines.map((line) => line.trimEnd().length));
    const shortest = Math.min(
      ...lines.filter((line) => line.trim() !== '').map((line) => line.search(/\S/)),
    );
    const problem = !match
      ? 'Highlighted code is drawn from the page.'
      : !page || !drawn || !ink || /\t/.test(match[2] ?? '')
        ? 'The place of its lines is not known.'
        : ink.colors(drawn).filter(({ share }) => share > 0.05).length > 1
          ? 'It has several colors.'
          : undefined;
    if (problem !== undefined || !drawn || !ink) {
      await this.elementPicture(element, visible, sink, problem ?? 'It cannot be text.');
      return;
    }
    this.requireSamePlace(element.id, visible, 'code');
    // TeX cannot be asked inside verbatim text, but every letter of a typewriter font is as wide as the others.
    const exact = drawn.width / CM_PER_POINT / ((longest - shortest) * 0.525);
    const sizePt = CODE_SIZES.reduce((best, size) =>
      Math.abs(size - exact) < Math.abs(best - exact) ? size : best,
    );
    const advance = sizePt * 0.525 * CM_PER_POINT;
    const top = lines.findIndex((line) => line.trim() !== '');
    const baseline = drawn.y + sizePt * CM_PER_POINT * (0.62 - top * 1.24);
    this.textShape(
      sink,
      'Code',
      [
        {
          runs: [
            { text: lines.join('\n').replace(/ /g, '\u00a0'), monospace: true, from: 0, to: 0 },
          ],
          x: drawn.x - shortest * advance,
          baseline,
          lineWidth: (longest + 2) * advance,
          maxLines: lines.length,
          style: {
            sizePt,
            family: 'cmtt',
            bold: false,
            italic: false,
            color: ink.colors(drawn)[0]?.color ?? this.job.look.text,
          },
          align: 'left',
          hang: 0,
          level: 0,
        },
      ],
      visible,
      [],
    );
  }

  private async blockElement(element: SlideElement, visible: boolean[], sink: Sink): Promise<void> {
    const { scale } = this.job;
    const page = this.firstPage(visible);
    const box = page?.boxes[element.id];
    const block = element.block;
    if (!page || !box || !block) {
      await this.elementPicture(element, visible, sink, 'TeX did not say where it is.');
      return;
    }
    const title = this.measured(page, element.id)[0];
    // A fill reaches beyond the text, so it shows just beside the start of the title.
    const beside = (title?.x ?? box.x) - 0.05;
    const panel = this.ink(page)?.panel(box, beside);
    const drawn = panel?.area ?? this.ink(page)?.bounds(box);
    const background = panel ? this.ink(page)?.fills(panel.area, beside) : { fills: [], radius: 0 };
    const latex = this.atStep(block.title, visible, 'a block title');
    const read = latex === undefined ? undefined : this.runs(latex);
    const titled = block.title.trim() !== '';
    const problem =
      !background || !drawn
        ? 'The colors behind it are not plain.'
        : !read || read.unsupported.length > 0
          ? (read?.unsupported[0]?.reason ?? 'Its title changes from step to step.')
          : titled && !title
            ? 'TeX did not say where its title is.'
            : undefined;
    if (problem !== undefined || !background || !drawn || !read) {
      await this.elementPicture(element, visible, sink, problem ?? 'It cannot be drawn.');
      return;
    }
    this.requireSamePlace(element.id, visible, 'a block');

    const inner: Sink = { xml: [], animated: [], boxes: [], filled: true };
    const filled = background.fills.filter(
      // A fill in the color of the slide cannot be seen.
      ({ color }) => color !== undefined && color !== this.job.look.background,
    );
    let titleDone = !titled;
    filled.forEach((fill, index) => {
      const area = { x: drawn.x, y: fill.y, width: drawn.width, height: fill.height };
      const holdsTitle =
        !titleDone &&
        title !== undefined &&
        title.baseline > fill.y &&
        title.baseline < fill.y + fill.height &&
        // A fill behind the whole block has the title above the rest of its content.
        filled.length > 1;
      const share = Math.min(
        50000,
        Math.round((background.radius / Math.min(area.width, area.height)) * 100000),
      );
      const top = index === 0 ? share : 0;
      const end = index === filled.length - 1 ? share : 0;
      const geometry =
        share < 500
          ? RECTANGLE
          : `<a:prstGeom prst="round2SameRect"><a:avLst><a:gd name="adj1" fmla="val ${top}"/>` +
            `<a:gd name="adj2" fmla="val ${end}"/></a:avLst></a:prstGeom>`;
      let body = `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>`;
      const laid = holdsTitle
        ? layOutText([this.part(read, title, box, fill.y + fill.height)], this.context())
        : undefined;
      // A line that needs more room above it than the fill has gets a text box of its own.
      const fits = laid !== undefined && laid.box.y >= area.y;
      if (fits && title) {
        titleDone = true;
        body =
          `<p:txBody><a:bodyPr wrap="square" lIns="${scale.emu(Math.max(0, title.x - area.x))}" ` +
          `tIns="${scale.emu(Math.max(0, laid.box.y - area.y))}" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr>` +
          `<a:lstStyle/>${laid.xml}</p:txBody>`;
      }
      this.add(
        inner,
        (id) =>
          `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${fits ? 'Block title' : 'Block'} ${id - 1}"/><p:cNvSpPr/>` +
          `<p:nvPr/></p:nvSpPr><p:spPr>${frameXml('a:xfrm', scale.frame(area))}${geometry}` +
          `${solidFill(fill.color ?? '#ffffff')}<a:ln><a:noFill/></a:ln>${panel?.shadow ? SHADOW : ''}</p:spPr>${body}</p:sp>`,
        visible,
        area,
        { text: fits, filled: true },
      );
    });
    if (!titleDone && title) {
      const next = (element.children ?? []).flatMap((child) => page.boxes[child.id]?.y ?? []);
      const limit = Math.min(box.y + box.height, ...next);
      this.textShape(inner, 'Block title', [this.part(read, title, box, limit)], visible, []);
    }
    for (const child of element.children ?? []) await this.element(child, visible, inner);
    await this.insideFill(element, page, filled, drawn, visible, inner);
    this.group(inner, visible, sink);
  }

  /** Adds shapes that belong together, as one group when they always show together. */
  private group(inner: Sink, visible: readonly boolean[], sink: Sink): void {
    const together = inner.animated.every(
      (target) =>
        target.paragraph === undefined && target.visible.every((shown, i) => shown === visible[i]),
    );
    if (!together || inner.xml.length < 2 || inner.boxes.length === 0) {
      sink.xml.push(...inner.xml);
      sink.animated.push(...inner.animated);
      sink.boxes.push(...inner.boxes);
      return;
    }
    const box = union(inner.boxes);
    const { x, y, width, height } = this.job.scale.frame(box);
    const size = `<a:off x="${x}" y="${y}"/><a:ext cx="${width}" cy="${height}"/>`;
    const own = `<a:chOff x="${x}" y="${y}"/><a:chExt cx="${width}" cy="${height}"/>`;
    this.add(
      sink,
      (id) =>
        `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="Block ${id - 1}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
        `<p:grpSpPr><a:xfrm>${size}${own}</a:xfrm></p:grpSpPr>${inner.xml.join('')}</p:grpSp>`,
      visible,
      box,
      { text: false },
    );
  }

  // Everything

  private async element(
    element: SlideElement,
    inherited: readonly boolean[],
    sink: Sink,
  ): Promise<void> {
    const visible = this.visible(element.steps, inherited);
    if (!visible.includes(true)) {
      if (this.job.slide.stepCount === this.job.pages.length) {
        this.job.warn(
          `Slide ${this.job.slide.index + 1}: ${this.nameOf(element)} shows on no step and is left out.`,
        );
      }
      return;
    }
    if (!this.present(element)) return;
    const inner = () => this.source.slice(element.innerRange.from, element.innerRange.to);
    switch (element.kind) {
      case 'columns':
      case 'column':
        for (const child of element.children ?? []) await this.element(child, visible, sink);
        return;
      case 'text':
        return this.textElement(element, visible, sink);
      case 'list':
        return this.listElement(element, visible, sink);
      case 'table':
        return this.tableElement(element, visible, sink);
      case 'image':
        return this.imageElement(element, visible, sink);
      case 'code':
        return this.codeElement(element, visible, sink);
      case 'block':
        return this.blockElement(element, visible, sink);
      case 'titlepage':
        return this.titlePage(element, visible, sink);
      case 'tikz':
        return this.elementPicture(element, visible, sink, 'A TikZ picture.');
      case 'math':
        return this.elementPicture(element, visible, sink, 'A formula on its own line.');
      case 'toc':
        return this.elementPicture(element, visible, sink, 'The table of contents is made by TeX.');
      case 'raw':
        return this.elementPicture(
          element,
          visible,
          sink,
          `LaTeX that has no counterpart in PowerPoint (${/\\[a-zA-Z]+(\s*\{[a-zA-Z*]+\})?/.exec(inner())?.[0] ?? 'plain TeX'}).`,
        );
    }
  }

  /** The texts of the title page. Everything else on it belongs to the background. */
  private async titlePage(element: SlideElement, visible: boolean[], sink: Sink): Promise<void> {
    const { deck } = this.job.input;
    const page = this.firstPage(visible);
    if (!page) return;
    const box = page.boxes[element.id];
    const texts = [...this.measured(page, element.id)].sort((a, b) => a.baseline - b.baseline);
    const parts = ['title', 'subtitle', 'author', 'institute', 'date'] as const;
    this.requireSamePlace(element.id, visible, 'the title page');
    let titled = this.job.slide.title !== undefined;
    for (const [index, text] of texts.entries()) {
      const kind = parts[text.part];
      // Without a \date Beamer prints the day.
      const latex =
        kind && (deck.metadata[kind]?.text ?? (kind === 'date' ? '\\today' : undefined));
      if (!kind || latex === undefined || latex.trim() === '') continue;
      // Beamer sets authors side by side, and marks of institutes as small raised letters.
      const read = this.runs(
        latex
          .replace(/\s*\\and(?![a-zA-Z])\s*/g, kind === 'institute' ? '\\\\ ' : '\\quad ')
          .replace(/\\inst\s*(?=\{)/g, '\\textsuperscript'),
      );
      const size = text.style.sizePt * CM_PER_POINT;
      const next = texts[index + 1];
      const limit = next
        ? next.baseline - next.style.sizePt * CM_PER_POINT * 1.1
        : text.baseline + size * 1.6;
      const line = {
        x: Math.min(box?.x ?? text.x, text.x),
        y: text.baseline - size,
        width: Math.max(box?.width ?? 0, text.lineWidth),
        height: Math.max(size * 1.4, limit - text.baseline + size),
      };
      const isTitle = kind === 'title' && !titled;
      if (read.runs.length === 0 || read.unsupported.length > 0) {
        if (isTitle && read.runs.length > 0) this.hiddenTitle(sink, read.runs);
        titled ||= isTitle;
        await this.picture(sink, {
          id: element.id,
          name: `Title page ${kind}`,
          visible,
          alt: describe(latex, this.job.input.values),
          reason: read.unsupported[0]?.reason ?? 'It has no text.',
          box: () => line,
        });
        continue;
      }
      const laid = layOutText([this.part(read, text, line, limit)], this.context(), {
        color: isTitle ? this.job.look.title : this.job.look.text,
        font: isTitle ? this.job.look.titleFont : this.job.look.font,
      });
      const role = isTitle
        ? 'type="ctrTitle"'
        : kind === 'subtitle'
          ? 'type="subTitle" idx="1"'
          : '';
      titled ||= isTitle;
      const name = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
      this.add(
        sink,
        (id) =>
          `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name} ${id - 1}"/>` +
          (role
            ? `<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${role}/></p:nvPr></p:nvSpPr>`
            : '<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>') +
          `<p:spPr>${frameXml('a:xfrm', this.job.scale.frame(laid.box))}${role ? '' : RECTANGLE}</p:spPr>` +
          `<p:txBody>${TEXT_BODY}<a:lstStyle/>${laid.xml}</p:txBody></p:sp>`,
        visible,
        laid.box,
        { text: true },
      );
    }
    this.titled ||= titled;
    if (texts.length === 0) {
      const title = deck.metadata.title;
      if (title && !this.job.slide.title) {
        this.hiddenTitle(sink, this.runs(title.text).runs);
        this.titled = true;
      }
      await this.elementPicture(element, visible, sink, 'TeX did not say where its texts are.');
    }
  }

  private nameOf(element: SlideElement): string {
    return (NAMES[element.kind] ?? 'element').toLowerCase().replace('latex', 'LaTeX');
  }

  /** Text that says what the picture of an element shows. */
  private alternative(element: SlideElement): string {
    const latex = this.source.slice(element.innerRange.from, element.innerRange.to);
    const { values, deck } = this.job.input;
    const caption = /\\caption\s*(?:\[[^\]]*\])?\s*(?=\{)/.exec(latex);
    const captionText = caption && argument(latex, caption.index + caption[0].length, '{')?.text;
    if (captionText) return describe(captionText, values);
    switch (element.kind) {
      case 'math':
        return latex.trim().slice(0, 2000);
      case 'image':
        return element.image?.name ?? 'Image';
      case 'tikz': {
        const labels = [...latex.matchAll(/\bnode\b[^;{}]*(?=\{)/g)]
          .map((match) => argument(latex, match.index + match[0].length, '{')?.text ?? '')
          .map((label) => describe(label, values))
          .filter((label) => label !== '');
        return labels.length > 0 ? `Diagram: ${labels.join(', ')}`.slice(0, 1000) : 'Diagram';
      }
      case 'titlepage':
        return Object.values(deck.metadata)
          .map(({ text }) => describe(text, values))
          .filter((text) => text !== '')
          .join('\n');
      case 'toc':
        return `Contents: ${deck.sections.map(({ title }) => describe(title, values)).join(', ')}`;
      case 'code':
        return latex
          .replace(/^\s*\\begin\{[^}]*\}(\[[^\]]*\])?(\{[^}]*\})?\n?/, '')
          .replace(/\\end\{[^}]*\}\s*$/, '')
          .trimEnd()
          .slice(0, 2000);
      case 'block': {
        const parts = (element.children ?? []).map((child) => this.alternative(child));
        return [describe(element.block?.title ?? '', values), ...parts]
          .filter((text) => text !== '')
          .join('\n')
          .slice(0, 2000);
      }
      case 'list':
        return (element.items ?? [])
          .map(({ textRange }) => describe(this.source.slice(textRange.from, textRange.to), values))
          .join('\n')
          .slice(0, 2000);
      default:
        return describe(latex, values) || (NAMES[element.kind] ?? 'Picture');
    }
  }

  private elementPicture(
    element: SlideElement,
    visible: readonly boolean[],
    sink: Sink,
    reason: string,
  ): Promise<void> {
    return this.picture(sink, {
      id: element.id,
      name: NAMES[element.kind] ?? 'Picture',
      visible,
      alt: this.alternative(element),
      reason,
      box: (page) => page.boxes[element.id],
      element,
    });
  }

  /**
   * Cuts something from the page. When it looks different on different steps, each look becomes a picture of its own
   * that shows on those steps.
   */
  private async picture(
    sink: Sink,
    request: {
      id: string;
      name: string;
      visible: readonly boolean[];
      alt: string;
      reason: string;
      box: (page: MeasuredPage) => Box | undefined;
      element?: SlideElement;
    },
  ): Promise<void> {
    const { pages, scale, input, pack, report, warn, slide } = this.job;
    const variants: { page: MeasuredPage; box: Box; visible: boolean[] }[] = [];
    let missing = false;
    pages.forEach((page, index) => {
      if (!request.visible[index]) return;
      const box = request.box(page);
      if (!box) {
        missing = true;
        return;
      }
      const known = variants.find((variant) => {
        if (!sameBox(variant.box, box)) return false;
        const before = this.ink(variant.page);
        const now = this.ink(page);
        return !before || !now || now.same(before, box);
      });
      if (known) known.visible[index] = true;
      else variants.push({ page, box, visible: pages.map((_, at) => at === index) });
    });
    // TeX code that prints nothing, such as a length or a space, has no box and needs no picture.
    if (missing && variants.length === 0 && request.element?.kind !== 'raw') {
      warn(`Slide ${slide.index + 1}: TeX did not say where the ${request.name.toLowerCase()} is.`);
    }
    let made = 0;
    for (const variant of variants) {
      const ink = this.ink(variant.page);
      // Numbers in the margin of a list, for example, stand outside the box that TeX knows.
      const { x, y, width, height } = sink.filled
        ? variant.box
        : (ink?.grown(variant.box) ?? variant.box);
      const pad = 0.04;
      const area = this.onPage({
        x: x - pad,
        y: y - pad,
        width: width + 2 * pad,
        height: height + 2 * pad,
      });
      const drawn = area && (ink ? ink.bounds(area) : width > 0 && height > 0 ? area : undefined);
      if (!drawn) continue;
      const edge = 0.03;
      const box = this.onPage({
        x: drawn.x - edge,
        y: drawn.y - edge,
        width: drawn.width + 2 * edge,
        height: drawn.height + 2 * edge,
      });
      if (!box) continue;
      const data = await input.rasterize({
        layer: 'elements',
        page: variant.page.page,
        box,
        dpi: Math.round(PICTURE_DPI * scale.factor),
      });
      this.addPicture(
        sink,
        pack.addMedia(data, 'png'),
        box,
        variant.visible,
        request.name,
        request.alt,
      );
      made++;
    }
    if (made > 0) {
      report(request.name, request.reason);
    }
  }

  private onPage(box: Box): Box | undefined {
    const { widthCm, heightCm } = this.job.input.measurements;
    const x = Math.max(0, box.x);
    const y = Math.max(0, box.y);
    const width = Math.min(widthCm, box.x + box.width) - x;
    const height = Math.min(heightCm, box.y + box.height) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : undefined;
  }

  /** Cuts out what the page draws outside every element, such as a footnote or a picture placed over the page. */
  /** What a block shows besides its elements, such as a footnote. The fills of the block hide the background. */
  private async insideFill(
    element: SlideElement,
    page: MeasuredPage,
    fills: readonly Fill[],
    drawn: Box,
    visible: boolean[],
    sink: Sink,
  ): Promise<void> {
    const inner = (elements: readonly SlideElement[]): string[] =>
      elements.flatMap(({ id, children = [] }) => [id, ...inner(children)]);
    const covered = inner(element.children ?? []).flatMap((id) => page.boxes[id] ?? []);
    const inset = 0.15;
    for (const [index, fill] of fills.entries()) {
      const holdsTitle = index === 0 && element.block?.title.trim() !== '';
      if (!fill.color || (holdsTitle && fills.length > 1)) continue;
      const titles = this.measured(page, element.id).map((title) => {
        const size = title.style.sizePt * CM_PER_POINT;
        return { x: drawn.x, y: title.baseline - size, width: drawn.width, height: size * 1.4 };
      });
      const area = {
        x: drawn.x + inset,
        y: fill.y + inset,
        width: Math.max(0, drawn.width - 2 * inset),
        height: Math.max(0, fill.height - 2 * inset),
      };
      const rest = this.ink(page)?.outside([...covered, ...titles], { area, behind: fill.color });
      for (const box of rest ?? []) {
        // Bullets stand beside the box of a list.
        const list = (element.children ?? []).some(({ kind, id }) => {
          const beside = page.boxes[id];
          return (
            kind === 'list' &&
            beside !== undefined &&
            box.x < beside.x &&
            box.y >= beside.y - inset &&
            box.y + box.height <= beside.y + beside.height + inset
          );
        });
        if (list) continue;
        await this.picture(sink, {
          id: `${element.id}/rest`,
          name: 'Drawing',
          visible,
          alt: 'Drawing',
          reason: 'It is part of a block but of none of its elements, for example a footnote.',
          box: () => box,
        });
      }
    }
  }

  private async leftovers(
    sink: Sink,
    covered: readonly { box: Box; page: number }[],
  ): Promise<void> {
    const { pages, slide, warn } = this.job;
    const found: { box: Box; visible: boolean[] }[] = [];
    for (const [index, page] of pages.entries()) {
      const boxes = covered.filter((entry) => entry.page === page.page).map(({ box }) => box);
      const outside = this.ink(page)?.outside(boxes) ?? [];
      const theme = outside.length > 0 ? await this.job.theme(page) : undefined;
      for (const box of outside) {
        // What no mark surrounds, such as a footnote, is in the background already.
        if (theme && this.ink(page)?.isIn(theme, box)) continue;
        const known = found.find((entry) => sameBox(entry.box, box));
        if (known) known.visible[index] = true;
        else found.push({ box, visible: pages.map((_, at) => at === index) });
      }
    }
    for (const { box, visible } of found) {
      const page = this.firstPage(visible);
      if (page && covered.some((entry) => entry.page === page.page && overlaps(entry.box, box))) {
        warn(
          `Slide ${slide.index + 1}: a drawing runs across other elements, so parts of them can show twice.`,
        );
      }
      await this.picture(sink, {
        id: `${slide.index}/page`,
        name: 'Drawing',
        visible,
        alt: 'Drawing',
        reason: 'It is drawn outside every element, for example a picture placed over the page.',
        box: () => box,
      });
    }
  }
}

/** The font sizes of Beamer from tiny to large. */
const CODE_SIZES = [5, 6, 7, 8, 9, 10, 10.95, 12, 14.4, 17.28];

/** The soft shadow of the rounded blocks of Beamer. */
const SHADOW =
  '<a:effectLst><a:outerShdw blurRad="50800" dist="38100" dir="2700000" algn="tl" rotWithShape="0">' +
  '<a:srgbClr val="000000"><a:alpha val="40000"/></a:srgbClr></a:outerShdw></a:effectLst>';

const RECTANGLE = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
const TEXT_BODY =
  '<a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:noAutofit/></a:bodyPr>';
const EMPTY_CELL = (extra: string) =>
  `<a:tc${extra}><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></a:txBody>` +
  '<a:tcPr marL="0" marR="0" marT="0" marB="0"/></a:tc>';
