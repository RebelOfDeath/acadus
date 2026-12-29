// What a compiled slide tells about its layout: where its elements are, and what is wrong with that.
import {
  type Box,
  type Deck,
  emptySections,
  flattenElements,
  type MeasuredPage,
  type Measurements,
  plainText,
  showsOn,
  type Slide,
  type SlideElement,
} from '@acadus/slides';
import type { OverfullBox } from '../SlideCompileService';
import { type Placeholders, placeholdersIn } from './placeholders';

export interface SlideFinding {
  check:
    | 'overflow'
    | 'outside'
    | 'overlap'
    | 'small-text'
    | 'empty-section'
    | 'unknown-value'
    | 'placeholder';
  slide: number;
  /** Ids of the elements it is about. */
  elements?: string[];
  message: string;
}

/** What the findings of a deck are made from. */
export interface Measured {
  source: string;
  deck: Deck;
  measurements: Measurements;
  overfull: readonly OverfullBox[];
  values: ReadonlyMap<string, string>;
  placeholders: Placeholders;
}

/** Smaller text is hard to read from the back of a room. Beamer's `\scriptsize` is 8 pt on a slide 9 cm tall. */
export const SMALLEST_PT = 7.5;
/** TeX positions differ by less than this without a visible effect. */
const TOLERANCE_CM = 0.1;
/** Boxes are as wide as the line they may fill, so a small common area means little. */
const OVERLAP_CM = 0.15;
const TEXT_LENGTH = 160;

export const round = (cm: number): number => Math.round(cm * 100) / 100;

export function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let at = source.indexOf('\n'); at >= 0 && at < offset; at = source.indexOf('\n', at + 1))
    line++;
  return line;
}

/** Elements that are drawn themselves: a group stands for nothing but what is in it. */
function drawn(elements: readonly SlideElement[]): SlideElement[] {
  return elements.flatMap((element) =>
    (element.kind === 'columns' || element.kind === 'column') && element.children
      ? drawn(element.children)
      : [element],
  );
}

export function textOf(
  source: string,
  element: SlideElement,
  values: ReadonlyMap<string, string>,
): string {
  const { from, to } = element.innerRange;
  const text = plainText(source.slice(from, to), values).replace(/\s+/g, ' ').trim();
  return text.length > TEXT_LENGTH ? `${text.slice(0, TEXT_LENGTH)}...` : text;
}

const nameOf = (element: SlideElement): string => `${element.id} (${element.kind})`;

/** By how much two boxes cover each other, on the shorter side. */
function common(a: Box, b: Box): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.min(width, height);
}

/** The largest box an element has on any step, and the steps it was measured on. */
export function boxOf(pages: readonly MeasuredPage[], id: string): Box | undefined {
  let found: Box | undefined;
  for (const page of pages) {
    const box = page.boxes[id];
    if (box && (!found || box.width * box.height > found.width * found.height)) found = box;
  }
  return found;
}

export function findingsOf(measured: Measured, slide: Slide): SlideFinding[] {
  const { source, measurements, overfull, values } = measured;
  const pages = measurements.pages.filter((page) => page.slide === slide.index);
  const { widthCm, heightCm } = measurements;
  const findings: SlideFinding[] = [];
  const add = (check: SlideFinding['check'], message: string, elements?: SlideElement[]): void => {
    findings.push({
      check,
      slide: slide.index,
      ...(elements ? { elements: elements.map((e) => e.id) } : {}),
      message,
    });
  };
  const elements = drawn(slide.elements);

  // The title page of some themes is taller than the page by design, here and below.
  if (!elements.some((e) => e.kind === 'titlepage')) {
    const [first, last] = [
      lineOf(source, slide.range.from),
      lineOf(source, Math.max(slide.range.from, slide.range.to - 1)),
    ];
    const cm = Math.max(
      0,
      ...overfull.filter((o) => o.line >= first && o.line <= last).map((o) => o.cm),
    );
    if (cm > TOLERANCE_CM) {
      add(
        'overflow',
        `The content is ${round(cm)} cm taller than the slide. Shorten it, make an image smaller, or split the slide.`,
      );
    }
  }

  for (const element of elements) {
    const box = element.kind === 'titlepage' ? undefined : boxOf(pages, element.id);
    if (!box) continue;
    // The measured box of text ends at the edge of the slide. Its place tells how far the lines go.
    const { placement } = element;
    const end = box.x + box.width;
    const right =
      placement && end > widthCm - TOLERANCE_CM
        ? Math.max(end, placement.x + placement.width)
        : end;
    const beyond = [
      ['left', -box.x],
      ['top', -box.y],
      ['right', right - widthCm],
      ['bottom', box.y + box.height - heightCm],
    ].filter((side): side is [string, number] => (side[1] as number) > TOLERANCE_CM);
    if (beyond.length > 0) {
      add(
        'outside',
        `${nameOf(element)} goes beyond the ${beyond.map(([side, cm]) => `${side} edge by ${round(cm)} cm`).join(' and the ')}.`,
        [element],
      );
    }
  }

  for (const [at, a] of elements.entries()) {
    for (const b of elements.slice(at + 1)) {
      // What TeX sets below each other cannot overlap. An element with a place of its own can.
      if (!a.placement && !b.placement) continue;
      const worst = Math.max(
        0,
        ...pages.map((page) => {
          const [one, two] = [page.boxes[a.id], page.boxes[b.id]];
          return one && two && showsOn(a.steps, page.step) && showsOn(b.steps, page.step)
            ? common(one, two)
            : 0;
        }),
      );
      if (worst > OVERLAP_CM) {
        add(
          'overlap',
          `${nameOf(a)} and ${nameOf(b)} cover each other by ${round(worst)} cm. That is fine for a label on an image.`,
          [a, b],
        );
      }
    }
  }

  for (const element of elements) {
    const sizes = pages.flatMap((page) =>
      page.texts
        .filter((text) => text.id === element.id || text.id.startsWith(`${element.id}.`))
        .map((text) => text.style.sizePt),
    );
    const smallest = Math.min(...sizes);
    if (smallest < SMALLEST_PT) {
      add(
        'small-text',
        `${nameOf(element)} has text of ${round(smallest)} pt. Below ${SMALLEST_PT} pt it is hard to read on a screen in a room.`,
        [element],
      );
    }
  }

  const written = source.slice(slide.range.from, slide.range.to);
  const unknown = [...written.matchAll(/\\acadusvalue\s*\{([^{}]*)\}/g)]
    .map((match) => (match[1] as string).trim())
    .filter((id, i, all) => !values.has(id) && all.indexOf(id) === i);
  for (const id of unknown) {
    add('unknown-value', `\\acadusvalue{${id}} has no value yet, so the slide shows ??.`);
  }

  for (const { element, what } of placeholdersIn(
    source,
    measured.deck,
    slide,
    measured.placeholders,
  )) {
    add(
      'placeholder',
      `${element ? nameOf(element) : 'The slide'} still has ${what}. Replace or delete it.`,
      element && [element],
    );
  }
  return findings;
}

/** Sections of the deck that have no slide. */
export function sectionFindings(source: string, deck: Deck): SlideFinding[] {
  return emptySections(source, deck).map((index) => {
    const section = deck.sections[index] as Deck['sections'][number];
    return {
      check: 'empty-section',
      slide: Math.max(0, Math.min(section.beforeSlide, deck.slides.length - 1)),
      message: `Section ${index} "${plainText(section.title)}" has no slide. Some themes, such as metropolis, make a page for it all the same. deleteSection takes it away.`,
    };
  });
}

/** The same finding before and after an edit has the same key, although ids and sizes may differ. */
export function findingKey(measured: Measured, finding: SlideFinding): string {
  const about = (finding.elements ?? []).map((id) => {
    for (const slide of measured.deck.slides) {
      const element = flattenElements(slide.elements).find((e) => e.id === id);
      if (element) return measured.source.slice(element.innerRange.from, element.innerRange.to);
    }
    return id;
  });
  return [
    finding.check,
    ...(about.length > 0 ? about : [finding.message.replace(/[\d.]+/g, '')]),
  ].join('\0');
}
