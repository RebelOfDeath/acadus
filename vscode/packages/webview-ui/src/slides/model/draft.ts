import {
  type Box,
  type Deck,
  inlineRuns,
  type InlineOptions,
  type Slide,
  type SlideElement,
  textDefinitions,
  type TextRun,
} from '../engine';
import type { ValueInfo } from '../protocol';
import { CM_PER_PT } from './units';

/**
 * A rough drawing of a slide without TeX: enough to see what is on it, to select and to edit. The page of TeX replaces
 * it as soon as there is one.
 */

export interface DraftParagraph {
  runs: readonly TextRun[];
  /** 0 for a paragraph, from 1 for a list item. */
  level: number;
  marker: string;
  /** Which item of the list. */
  item?: number;
}

export interface DraftItem {
  id: string;
  kind: SlideElement['kind'] | 'title' | 'subtitle';
  box: Box;
  sizePt: number;
  align?: 'left' | 'center' | 'right';
  paragraphs: DraftParagraph[];
  /** What stands in a box that only TeX can fill. */
  label?: string;
  image?: string;
  /** Title of a block. */
  heading?: readonly TextRun[];
}

export interface Draft {
  items: DraftItem[];
  boxes: Map<string, Box>;
}

const MARGIN = 1;
const BODY_PT = 11;
const LINE = 1.25;

const lineHeight = (sizePt: number) => sizePt * LINE * CM_PER_PT;

const definitions = new Map<string, Required<InlineOptions>>();
function definitionsOf(preamble: string): Required<InlineOptions> {
  let known = definitions.get(preamble);
  if (!known) {
    if (definitions.size > 4) definitions.clear();
    known = textDefinitions(preamble);
    definitions.set(preamble, known);
  }
  return known;
}

/** Height of text of this size in a column, from the average width of a letter. */
function textHeight(paragraphs: readonly DraftParagraph[], width: number, sizePt: number): number {
  let lines = 0;
  for (const { runs, level } of paragraphs) {
    const room = Math.max(1, width - level * 0.7);
    for (const part of runs
      .map((r) => r.text)
      .join('')
      .split(/[\n\u2029]/))
      lines += Math.max(1, Math.ceil((part.length * sizePt * 0.47 * CM_PER_PT) / room));
  }
  return Math.max(1, lines) * lineHeight(sizePt) + (paragraphs.length - 1) * 0.12;
}

/** A TeX length as a share of the text width, or in cm. */
export function lengthCm(text: string | undefined, textWidth: number): number | undefined {
  const share = /^\s*([\d.]*)\s*\\(?:text|line|column|paper)width\s*$/.exec(text ?? '');
  if (share) return (share[1] ? Number(share[1]) : 1) * textWidth;
  const fixed = /^\s*([\d.]+)\s*(cm|mm|in|pt|em)\s*$/.exec(text ?? '');
  if (!fixed) return undefined;
  const unit = { cm: 1, mm: 0.1, in: 2.54, pt: CM_PER_PT, em: 0.4 }[fixed[2]!]!;
  return Number(fixed[1]) * unit;
}

export function draftPage(
  slide: Slide,
  deck: Deck,
  source: string,
  values: ReadonlyMap<string, ValueInfo>,
): Draft {
  const items: DraftItem[] = [];
  const boxes = new Map<string, Box>();
  const plain = new Map([...values].map(([id, info]) => [id, info.value]));
  const options = definitionsOf(source.slice(0, Math.max(0, deck.documentStart)));
  const read = (text: string) => inlineRuns(text, plain, options);
  const add = (item: DraftItem) => {
    items.push(item);
    boxes.set(item.id, item.box);
  };

  let top = 0.5;
  for (const part of ['title', 'subtitle'] as const) {
    const text = slide[part]?.text;
    if (!text) continue;
    const sizePt = part === 'title' ? 14.4 : 11;
    const paragraphs = [{ runs: read(text).runs, level: 0, marker: '' }];
    const height = textHeight(paragraphs, deck.widthCm - 2 * MARGIN, sizePt);
    const box = { x: MARGIN, y: top, width: deck.widthCm - 2 * MARGIN, height };
    add({ id: `${slide.index}/${part}`, kind: part, box, sizePt, paragraphs });
    top += height + 0.1;
  }

  /** Lays out elements below each other and returns the height they take. */
  const stack = (
    elements: readonly SlideElement[],
    x: number,
    y: number,
    width: number,
  ): number => {
    const start = y;
    for (const element of elements) {
      if (element.placement) {
        const { placement } = element;
        const height = one(element, placement.x, placement.y, placement.width);
        boxes.set(element.id, { ...placement, height });
        continue;
      }
      y += one(element, x, y, width) + 0.25;
    }
    return Math.max(0, y - start - 0.25);
  };

  const one = (element: SlideElement, x: number, y: number, width: number): number => {
    const text = source.slice(element.innerRange.from, element.innerRange.to);
    const place = (height: number, w = width, left = x): Box => ({ x: left, y, width: w, height });
    switch (element.kind) {
      case 'text': {
        const parts = text.split(/\n\s*\n/).filter((part) => part.trim() !== '');
        const inline = parts.map(read);
        const paragraphs = inline.map(({ runs }) => ({ runs, level: 0, marker: '' }));
        const height = textHeight(paragraphs, width, BODY_PT);
        const align = inline.find((part) => part.align)?.align;
        add({
          id: element.id,
          kind: 'text',
          box: place(height),
          sizePt: BODY_PT,
          paragraphs,
          ...(align ? { align } : {}),
        });
        return height;
      }
      case 'list': {
        const counters: number[] = [];
        const paragraphs = (element.items ?? []).map((item, index) => {
          counters.length = item.level + 1;
          counters[item.level] = (counters[item.level] ?? 0) + 1;
          return {
            runs: read(source.slice(item.textRange.from, item.textRange.to)).runs,
            level: item.level,
            marker: item.label ?? (item.ordered ? `${counters[item.level]}.` : '\u2022'),
            item: index,
          };
        });
        // Levels count from the outermost list.
        const least = Math.min(1, ...paragraphs.map((p) => p.level));
        for (const p of paragraphs) p.level += 1 - least;
        const height = textHeight(paragraphs, width, BODY_PT);
        add({ id: element.id, kind: 'list', box: place(height), sizePt: BODY_PT, paragraphs });
        return height;
      }
      case 'columns': {
        const columns = element.children ?? [];
        const widths = columns.map((c) => lengthCm(c.columnWidth, width) ?? width / columns.length);
        const gap = Math.max(
          0,
          (width - widths.reduce((a, b) => a + b, 0)) / Math.max(1, columns.length),
        );
        let at = x;
        let height = 1;
        columns.forEach((column, i) => {
          const inside = stack(column.children ?? [], at, y, widths[i]!);
          boxes.set(column.id, { x: at, y, width: widths[i]!, height: Math.max(1, inside) });
          height = Math.max(height, inside);
          at += widths[i]! + gap;
        });
        boxes.set(element.id, place(height));
        return height;
      }
      case 'block': {
        const heading = read(element.block?.title ?? '').runs;
        const head = heading.length > 0 ? lineHeight(12) + 0.15 : 0.1;
        const index = items.length;
        const inside = stack(element.children ?? [], x + 0.2, y + head + 0.1, width - 0.4);
        const box = place(head + Math.max(0.5, inside) + 0.3);
        items.splice(index, 0, {
          id: element.id,
          kind: 'block',
          box,
          sizePt: BODY_PT,
          paragraphs: [],
          heading,
        });
        boxes.set(element.id, box);
        return box.height;
      }
      case 'image': {
        const width_ = /(?:^|,)\s*width\s*=\s*([^,]+)/.exec(element.image?.options ?? '')?.[1];
        const w = Math.min(width, lengthCm(width_, width) ?? width * 0.6);
        const height = w * 0.6;
        const centered = /\\centering|\\begin\{center\}/.test(
          source.slice(element.range.from, element.range.to),
        );
        add({
          id: element.id,
          kind: 'image',
          box: place(height, w, centered ? x + (width - w) / 2 : x),
          sizePt: 9,
          paragraphs: [],
          label: element.image?.name ?? '',
          ...(element.image ? { image: element.image.name } : {}),
        });
        return height;
      }
      case 'titlepage': {
        const { metadata } = deck;
        const paragraphs = (['title', 'subtitle', 'author', 'institute', 'date'] as const).flatMap(
          (name) => {
            const found = metadata[name]?.text;
            if (!found) return [];
            const { runs } = read(found);
            // The title stands out as it does in every theme.
            const shown = name === 'title' ? runs.map((run) => ({ ...run, bold: true })) : runs;
            return [{ runs: shown, level: 0, marker: '' }];
          },
        );
        const height = textHeight(paragraphs, width, 14) + 0.6;
        add({
          id: element.id,
          kind: 'titlepage',
          box: place(height),
          sizePt: 14,
          align: 'center',
          paragraphs,
          ...(paragraphs.length === 0 ? { label: 'Title page' } : {}),
        });
        return height;
      }
      default: {
        const labels: Partial<Record<SlideElement['kind'], string>> = {
          tikz: 'Diagram',
          toc: 'Outline',
        };
        const label = labels[element.kind];
        const lines = text.split('\n').length;
        const height = label ? 3 : Math.min(5, lines * 0.42 + 0.3);
        add({
          id: element.id,
          kind: element.kind,
          box: place(height),
          sizePt: 8,
          paragraphs: [],
          label: label ?? text.trim(),
        });
        return height;
      }
    }
  };

  // Beamer puts what is on a slide in the middle of the room it has.
  const before = items.length;
  const height = stack(slide.elements, MARGIN, 0, deck.widthCm - 2 * MARGIN);
  const down = Math.max(top + 0.2, (deck.heightCm + top - height) / 2);
  const placed = new Set<string>();
  const mark = (elements: readonly SlideElement[], inside: boolean) => {
    for (const element of elements) {
      const fixed = inside || !!element.placement;
      if (fixed) placed.add(element.id);
      mark(element.children ?? [], fixed);
    }
  };
  mark(slide.elements, false);
  for (const [id, box] of [...boxes]) {
    if (placed.has(id) || /\/(sub)?title$/.test(id)) continue;
    boxes.set(id, { ...box, y: box.y + down });
  }
  for (const item of items.slice(before)) item.box = boxes.get(item.id)!;
  return { items, boxes };
}
