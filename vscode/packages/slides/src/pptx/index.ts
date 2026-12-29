/** The deck as a PowerPoint file. */

import { inlineRuns, type InlineOptions, textDefinitions } from '../text';
import type {
  MeasuredPage,
  MeasuredText,
  PptxInput,
  PptxReport,
  PptxResult,
  Slide,
} from '../types';
import { fontFor } from './fonts';
import { Ink } from './ink';
import { Package } from './opc';
import { Scale } from './paragraphs';
import {
  addNotes,
  addSkeleton,
  backgroundXml,
  frameXml,
  GROUP_ROOT,
  type LayoutName,
  LAYOUTS,
  type Look,
  TYPES,
} from './skeleton';
import { describe, NeedsSlidePerStep, SlideWriter } from './slide';
import { todayText } from './today';
import { timingXml, transitionXml } from './timing';
import { attributes, NAMESPACES } from './xml';

/** Height of PowerPoint's own slide sizes, 7.5 inches. Text keeps its share of the slide. */
const SLIDE_HEIGHT_CM = 19.05;
/** Dots per inch on the slide of a picture that fills it: 2667 by 1500 pixels at 16 by 9. */
const PAGE_DPI = 200;
/** How many slides are drawn ahead of the one that is written. */
const AHEAD = 3;

/** A slide of the file before its background is known to be that of its layout. */
interface FileSlide {
  /** Absent for a page that no slide of the source makes. */
  slide?: Slide;
  /** Index of the slide of the deck that it is or stands before. */
  next: number;
  layout: LayoutName;
  shapes: string;
  background?: string;
  timing: string;
  title: string;
}

/** Pages of one slide that follow each other. */
interface PageGroup {
  slide?: Slide;
  pages: MeasuredPage[];
  /** A frame that goes on over several pages, which have the same step. */
  broken: boolean;
}

function groupPages(pages: readonly MeasuredPage[], slides: readonly Slide[]): PageGroup[] {
  const groups: PageGroup[] = [];
  for (const page of [...pages].sort((a, b) => a.page - b.page)) {
    const slide = slides.find(({ index }) => index === page.slide);
    const last = groups.at(-1);
    if (last && slide && last.slide === slide) {
      if (last.pages.some(({ step }) => step === page.step)) last.broken = true;
      last.pages.push(page);
    } else groups.push({ ...(slide ? { slide } : {}), pages: [page], broken: false });
  }
  return groups;
}

/** The value that carries the most weight. */
function mostCommon<T>(values: readonly (readonly [T, number])[]): T | undefined {
  const counts = new Map<T, number>();
  for (const [value, weight] of values) counts.set(value, (counts.get(value) ?? 0) + weight);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function lightness(color: string): number {
  const channel = (at: number) => parseInt(color.slice(at, at + 2), 16);
  return (channel(1) * 0.3 + channel(3) * 0.59 + channel(5) * 0.11) / 255;
}

async function lookOf(input: PptxInput, scale: Scale): Promise<Look> {
  const { pages, widthCm, heightCm } = input.measurements;
  const titles: MeasuredText[] = [];
  const texts: MeasuredText[] = [];
  for (const { texts: all } of pages) {
    for (const text of all) {
      if (/\/title$/.test(text.id)) titles.push(text);
      else if (!/\/subtitle$/.test(text.id)) texts.push(text);
    }
  }
  const pick = <T extends string | number | boolean>(
    from: readonly MeasuredText[],
    read: (text: MeasuredText) => T,
    otherwise: T,
  ): T => mostCommon(from.map((text) => [read(text), 1] as const)) ?? otherwise;

  const known = input.measurements.colors ?? {};
  let background = known['normal text.bg'] ?? '#ffffff';
  // An ordinary slide stands for the deck. The first one often has a look of its own.
  const usual = pages.find((page) => page.texts.some(({ id }) => /\/title$/.test(id))) ?? pages[0];
  if (usual && input.mode === 'editable') {
    const theme = await Ink.of(input.rasterize, usual.page, widthCm, 'theme', 30);
    const colors = theme?.colors({
      x: 0,
      y: heightCm * 0.3,
      width: widthCm,
      height: heightCm * 0.5,
    });
    background = colors?.[0]?.color ?? background;
  }
  const dark = lightness(background) < 0.5;
  const text =
    known['normal text.fg'] ??
    pick(texts, ({ style }) => style.color, dark ? '#ffffff' : '#000000');
  const title = pick(titles, ({ style }) => style.color, text);
  const contrast = Math.abs(lightness(title) - lightness(background));
  const size = pick(texts, ({ style }) => style.sizePt, 10.95);
  const family = pick(texts, ({ style }) => style.family, 'cmss');
  const titleFamily = pick(titles, ({ style }) => style.family, family);
  const titleSize = pick(titles, ({ style }) => style.sizePt, 14.4);
  const place = titles.find(({ style }) => style.sizePt === titleSize);
  const lineHeight = (titleSize * 1.3 * 2.54) / 72.27;
  return {
    text,
    background,
    title,
    accent:
      known.structure ?? (contrast > 0.2 && title !== text ? title : dark ? '#8ab4f8' : '#3333b2'),
    font: fontFor(family).name,
    titleFont: fontFor(titleFamily).name,
    size: scale.size(size * fontFor(family).scale),
    titleSize: scale.size(titleSize * fontFor(titleFamily).scale),
    titleBold: pick(titles, ({ style }) => style.bold, false),
    titleFrame: scale.frame({
      x: place?.x ?? widthCm * 0.06,
      y: place ? Math.max(0, place.baseline - lineHeight * 0.8) : heightCm * 0.04,
      width: place && place.lineWidth > 1 ? place.lineWidth : widthCm * 0.88,
      height: lineHeight,
    }),
  };
}

/** The paragraphs of the notes of a slide. */
function notesOf(input: PptxInput, slide: Slide): string[] {
  const paragraphs = slide.notes.flatMap(({ textRange }) => {
    const latex = input.source
      .slice(textRange.from, textRange.to)
      .replace(/\\(?:begin|end)\s*\{(?:itemize|enumerate|description)\}(?:\[[^\]]*\])?/g, '\\par ')
      .replace(/\\item(?![a-zA-Z])\s*(?:<[^>]*>)?/g, '\\par \u2022 ');
    const text = inlineRuns(latex, input.values)
      .runs.map((run) => run.text)
      .join('');
    return text.split(/[\n\u2029]/).map((line) => line.trim());
  });
  while (paragraphs.at(-1) === '') paragraphs.pop();
  return paragraphs;
}

function plain(input: PptxInput, latex: string | undefined): string | undefined {
  return latex === undefined ? undefined : describe(latex, input.values) || undefined;
}

export async function exportPptx(input: PptxInput): Promise<PptxResult> {
  const { deck, measurements, source, mode } = input;
  const { widthCm, heightCm } = measurements;
  const scale = new Scale(SLIDE_HEIGHT_CM / heightCm);
  const slideWidth = scale.emu(widthCm);
  const slideHeight = scale.emu(heightCm);
  const pageDpi = Math.round(PAGE_DPI * scale.factor);
  const pack = new Package();
  const report: PptxReport = { slides: 0, pictures: [], warnings: [] };
  const preamble = source.slice(0, Math.max(0, deck.documentStart));
  const definitions: InlineOptions = { ...textDefinitions(preamble) };
  const classOptions = /\\documentclass\s*\[([^\]]*)\]/.exec(preamble)?.[1] ?? '';
  const classSize = Number(/\b(\d+)pt\b/.exec(classOptions)?.[1] ?? 11);
  const look = await lookOf(input, scale);
  // What TeX says about colors is more than the preamble shows, since themes define most of them.
  const colors = new Map(Object.entries(measurements.colors ?? {}));
  const today = todayText(preamble, input.created);
  if (today !== undefined && !definitions.macros?.has('today')) {
    definitions.macros = new Map([
      ...(definitions.macros ?? []),
      ['today', { args: 0, body: today }],
    ]);
  }
  definitions.colors = new Map([...colors, ...(definitions.colors ?? [])]);
  const files: FileSlide[] = [];

  const groups = groupPages(measurements.pages, deck.slides);
  for (const { index } of deck.slides) {
    if (groups.some(({ slide }) => slide?.index === index)) continue;
    report.warnings.push(`Slide ${index + 1}: TeX made no page of it, so it is left out.`);
  }

  /** The background of a group, and what the elements layer of each page shows. */
  const draw = async ({ pages }: PageGroup) => {
    const last = pages.at(-1)?.page ?? 0;
    const [background, ...inks] = await Promise.all([
      input.rasterize({ layer: 'theme', page: last, dpi: pageDpi }),
      ...pages.map(({ page }) => Ink.of(input.rasterize, page, widthCm)),
    ]);
    const byPage = new Map<number, Ink>();
    pages.forEach(({ page }, index) => {
      const ink = inks[index];
      if (ink) byPage.set(page, ink);
    });
    return { background, inks: byPage };
  };
  const drawn = new Map<PageGroup, ReturnType<typeof draw>>();
  const drawAhead = (from: number) => {
    for (const group of groups.slice(from, from + 1 + AHEAD)) {
      if (drawn.has(group) || !group.slide) continue;
      const work = draw(group);
      // The error is thrown where the slide is written. Until then it is not unhandled.
      work.catch(() => undefined);
      drawn.set(group, work);
    }
  };
  const themes = new Map<number, Promise<Ink | undefined>>();
  const themeOf = ({ page }: MeasuredPage) => {
    let ink = themes.get(page);
    if (!ink) themes.set(page, (ink = Ink.of(input.rasterize, page, widthCm, 'theme')));
    return ink;
  };
  const addPagePicture = async (page: MeasuredPage, name: string, file: Partial<FileSlide>) => {
    const part = `ppt/slides/slide${files.length + 1}.xml`;
    const data = await input.rasterize({ layer: 'all', page: page.page, dpi: pageDpi });
    const relationship = pack.relationshipsOf(part).part('image', pack.addMedia(data, 'png'));
    const shapes =
      `<p:pic><p:nvPicPr><p:cNvPr${attributes({ id: 2, name: 'Slide', descr: name })}/><p:cNvPicPr>` +
      `<a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${relationship}"/>` +
      '<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>' +
      `${frameXml('a:xfrm', { x: 0, y: 0, width: slideWidth, height: slideHeight })}` +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
    files.push({ layout: 'blank', shapes, timing: '', title: name, next: 0, ...file });
  };

  for (const [at, group] of groups.entries()) {
    const { slide, pages } = group;
    // The slide that a page of the theme stands before, which also says the section it is in.
    const next = slide?.index ?? groups.slice(at).find((other) => other.slide)?.slide?.index;
    const place = next ?? deck.slides.length;
    if (!slide) {
      const section = deck.sections.findLast(({ beforeSlide }) => beforeSlide === place);
      for (const page of pages) {
        await addPagePicture(page, plain(input, section?.title) ?? 'Slide', { next: place });
      }
      report.pictures.push({
        slide: Math.max(0, Math.min(place, deck.slides.length - 1)),
        element: 'Page before the slide',
        reason: 'The theme or the preamble makes this page.',
      });
      continue;
    }
    const title = plain(input, slide.title?.text);
    if (mode === 'pictures') {
      const name = title ?? `Slide ${slide.index + 1}`;
      for (const [index, page] of pages.entries()) {
        const step = pages.length > 1 ? `, step ${index + 1} of ${pages.length}` : '';
        await addPagePicture(page, name + step, { slide, next: place, title: name });
      }
      report.pictures.push({
        slide: slide.index,
        element: 'Slide',
        reason: 'The export was asked for one picture for each page.',
      });
      continue;
    }

    drawAhead(at);
    const { background, inks } = await (drawn.get(group) ?? draw(group));
    drawn.delete(group);
    themes.clear();
    const isTitlePage = slide.elements.some(({ kind }) => kind === 'titlepage');

    const write = async (shown: MeasuredPage[], theme: Uint8Array) => {
      const part = `ppt/slides/slide${files.length + 1}.xml`;
      pack.discard(part);
      const pictures: PptxReport['pictures'] = [];
      const warnings: string[] = [];
      const shapes = await new SlideWriter({
        input,
        slide,
        number: files.length + 1,
        pages: shown,
        broken: group.broken,
        inks,
        theme: themeOf,
        pack,
        relationships: pack.relationshipsOf(part),
        scale,
        look,
        classSize,
        definitions,
        colors,
        report: (element, reason) => pictures.push({ slide: slide.index, element, reason }),
        warn: (message) => warnings.push(message),
      }).write();
      for (const entry of pictures) {
        // The steps of a slide that became several slides would repeat each entry.
        const same = report.pictures.some(
          (other) =>
            shown.length < pages.length &&
            other.slide === entry.slide &&
            other.element === entry.element &&
            other.reason === entry.reason,
        );
        if (!same) report.pictures.push(entry);
      }
      for (const warning of warnings) {
        if (!report.warnings.includes(warning)) report.warnings.push(warning);
      }
      files.push({
        slide,
        next: place,
        layout: shapes.hasTitle ? (isTitlePage ? 'title' : 'titleOnly') : 'blank',
        shapes: shapes.xml,
        background: pack.addMedia(theme, 'png'),
        timing: timingXml(shapes.animated, shapes.steps),
        title: title ?? '',
      });
    };
    /** Whether the background shows the elements too, since TeX hid them on the first page of the frame only. */
    const isMixed = async (page: MeasuredPage) => {
      const [ink, theme] = [inks.get(page.page), await themeOf(page)];
      if (!ink || !theme) return false;
      const drawnBoxes = slide.elements.flatMap(({ id }) => {
        const box = page.boxes[id];
        return box && ink.bounds(box) ? [box] : [];
      });
      return drawnBoxes.filter((box) => ink.isIn(theme, box)).length > drawnBoxes.length / 2;
    };
    const writeEach = async () => {
      for (const page of pages) {
        const theme = await input.rasterize({ layer: 'theme', page: page.page, dpi: pageDpi });
        await write([page], theme);
      }
    };

    if (group.broken) {
      for (const page of pages) {
        if (await isMixed(page)) {
          await addPagePicture(page, title ?? `Slide ${slide.index + 1}`, { slide, next: place });
          report.pictures.push({
            slide: slide.index,
            element: 'Slide',
            reason: 'The frame goes on over several pages, and this one cannot be taken apart.',
          });
        } else {
          const theme = await input.rasterize({ layer: 'theme', page: page.page, dpi: pageDpi });
          await write([page], theme);
        }
      }
      continue;
    }
    try {
      await write(pages, background);
    } catch (error) {
      if (!(error instanceof NeedsSlidePerStep)) throw error;
      report.warnings.push(
        `Slide ${slide.index + 1}: it became ${pages.length} slides, because ${error.message}.`,
      );
      await writeEach();
    }
  }

  // The background that most slides of a layout have is that of the layout, so a new slide has it too.
  const backgrounds: Partial<Record<LayoutName, string>> = {};
  for (const layout of Object.keys(LAYOUTS) as LayoutName[]) {
    const common = mostCommon(
      files.flatMap((file) =>
        file.background !== undefined && file.layout === layout
          ? [[file.background, 1] as const]
          : [],
      ),
    );
    if (common !== undefined) backgrounds[layout] = common;
  }
  const usual = backgrounds.titleOnly ?? backgrounds.blank;
  if (usual !== undefined) {
    for (const layout of Object.keys(LAYOUTS) as LayoutName[]) backgrounds[layout] ??= usual;
  }

  const parts: { part: string; section?: number }[] = [];
  let notesCount = 0;
  files.forEach((file, index) => {
    const part = `ppt/slides/slide${index + 1}.xml`;
    const relationships = pack.relationshipsOf(part);
    relationships.part('slideLayout', LAYOUTS[file.layout].part);
    const own = file.background !== undefined && file.background !== backgrounds[file.layout];
    const background =
      own && file.background !== undefined
        ? backgroundXml(relationships.part('image', file.background))
        : '';
    pack.addXml(
      part,
      TYPES.slide,
      `<p:sld ${NAMESPACES}><p:cSld${attributes({ name: file.title || undefined })}>${background}<p:spTree>` +
        `${GROUP_ROOT}${file.shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>` +
        `${transitionXml(file.slide?.transition)}${file.timing}</p:sld>`,
    );
    const notes = file.slide ? notesOf(input, file.slide) : [];
    if (notes.length > 0) {
      notesCount++;
      addNotes(pack, notesCount, part, notes, slideWidth, slideHeight);
    }
    const section = deck.sections.findLastIndex(({ beforeSlide }) => beforeSlide <= file.next);
    parts.push({ part, ...(section < 0 ? {} : { section }) });
  });

  const { metadata } = deck;
  const title = plain(input, metadata.title?.text);
  const subject = plain(input, metadata.subtitle?.text);
  const author = plain(
    input,
    metadata.author?.text
      .replace(/\\(?:inst|thanks)\s*\{[^{}]*\}/g, '')
      .replace(/\s*\\and(?![a-zA-Z])\s*/g, ', '),
  );
  addSkeleton(pack, {
    look,
    slideWidth,
    slideHeight,
    backgrounds,
    slides: parts,
    sections: deck.sections.map((section) => plain(input, section.title) ?? 'Section'),
    properties: {
      ...(title ? { title } : {}),
      ...(subject ? { subject } : {}),
      ...(author ? { author } : {}),
      created: input.created,
    },
    hasNotes: notesCount > 0,
  });
  report.slides = files.length;
  return { data: pack.build(input.created), report };
}
