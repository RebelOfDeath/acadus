import {
  type Box,
  type MeasuredText,
  parseTable,
  type Slide,
  type SlideElement,
  SlideEditRefused,
  type TextChange,
  type TextRange,
} from '../engine';
import type { EditingText, Scene } from '../store';
import type { DeckText } from '../views';
import { pathOf } from '../views';
import { isVisible } from './inline';
import type { TextDoc } from './doc';
import { writeLine } from './inline';
import { readDoc, readRange, smallest, writeDoc } from './write';

/** What a text field edits: which part of the document, what is in it, and how a change is written. */
export interface TextTarget {
  label: string;
  doc: TextDoc;
  /** One line, where Enter finishes. */
  single: boolean;
  lists: boolean;
  write(text: DeckText, id: string, doc: TextDoc): TextChange[];
}

const METADATA = ['title', 'subtitle', 'author', 'institute', 'date'] as const;

export const elementOf = (slide: Slide | undefined, id: string): SlideElement | undefined => {
  let list = slide?.elements;
  let found: SlideElement | undefined;
  for (const part of pathOf(id).split('.')) {
    found = list?.[Number(part)];
    list = found?.children;
  }
  return found;
};

const slideOf = (text: DeckText, id: string) => text.deck.slides[Number(id.split('/')[0])];

const gone = (): never => {
  throw new SlideEditRefused('What you edited is no longer in the document.');
};

/** The cells of a table in reading order, as TeX measures them. */
export const cellsOf = (source: string, element: SlideElement) =>
  parseTable(source, element.innerRange)?.rows.flatMap((row) => row.cells) ?? [];

function plainRange(
  label: string,
  source: string,
  find: (text: DeckText, id: string) => TextRange | undefined,
  range: TextRange,
): TextTarget {
  return {
    label,
    doc: readRange(source, range),
    single: true,
    lists: false,
    write: (text, id, doc) => {
      const now = find(text, id) ?? gone();
      const value = doc.lines.map((line) => writeLine(line)).join(' ');
      // An empty cell has no space of its own yet.
      if (now.from === now.to && value !== '') {
        const { source: all } = text;
        const before = /[\s{[]/.test(all[now.from - 1] ?? ' ') ? '' : ' ';
        const after = /[\s}\]]/.test(all[now.to] ?? ' ') ? '' : ' ';
        return [{ range: now, text: `${before}${value}${after}` }];
      }
      return smallest(text.source, now, value);
    },
  };
}

export function targetOf(text: DeckText, editing: EditingText): TextTarget | undefined {
  const { source } = text;
  const slide = slideOf(text, editing.id);
  const path = pathOf(editing.id);
  if (!slide) return undefined;
  if (path === 'title' || path === 'subtitle') {
    const part = slide[path];
    return (
      part &&
      plainRange(
        path === 'title' ? 'Slide title' : 'Slide subtitle',
        source,
        (now, id) => slideOf(now, id)?.[path]?.range,
        part.range,
      )
    );
  }
  const element = elementOf(slide, editing.id);
  if (!element) return undefined;
  if (element.block && editing.part === 'title') {
    const find = (now: DeckText, id: string) => elementOf(slideOf(now, id), id)?.block?.titleRange;
    const target = plainRange('Block title', source, find, element.block.titleRange);
    return {
      ...target,
      write(now, id, doc) {
        const range = find(now, id) ?? gone();
        const value = doc.lines.map((line) => writeLine(line)).join(' ');
        // A theorem without a title has no brackets yet.
        if (range.from === range.to && !/[[{]/.test(now.source[range.from - 1] ?? ''))
          return value === '' ? [] : [{ range, text: `[${value}]` }];
        return target.write(now, id, doc);
      },
    };
  }
  if (element.kind === 'titlepage') {
    const name = METADATA[Number(editing.part)];
    const part = name && text.deck.metadata[name];
    return part
      ? plainRange(
          `Presentation ${name}`,
          source,
          (now) => now.deck.metadata[name]?.range,
          part.range,
        )
      : undefined;
  }
  if (element.kind === 'table') {
    const index = Number(editing.part ?? 0);
    const cell = cellsOf(source, element)[index];
    const find = (now: DeckText, id: string) => {
      const found = elementOf(slideOf(now, id), id);
      return found && cellsOf(now.source, found)[index]?.range;
    };
    return cell && plainRange('Table cell', source, find, cell.range);
  }
  if (element.kind !== 'text' && element.kind !== 'list') return undefined;
  const count = readDoc(source, element).lines.length;
  return {
    label: element.kind === 'list' ? 'List' : 'Text',
    doc: readDoc(source, element),
    single: false,
    lists: true,
    write(now, id, doc) {
      const found = elementOf(slideOf(now, id), id) ?? gone();
      if (found.kind !== element.kind || readDoc(now.source, found).lines.length !== count)
        throw new SlideEditRefused(
          'This text was changed in the source while you edited it, so your edit was not written.',
        );
      return writeDoc(now.source, found, doc);
    },
  };
}

export const isEmptyDoc = (doc: TextDoc): boolean =>
  doc.lines.every((line) => !line.atoms.some(isVisible));

/** Where the field is on the slide, and how its text looks there. */
export interface FieldPlace {
  box: Box;
  texts: readonly MeasuredText[];
  /** The box is that of the text alone, such as a cell. */
  tight?: boolean;
}

export function placeOf(
  scene: Scene,
  editing: EditingText,
  element?: SlideElement,
): FieldPlace | undefined {
  const box = scene.boxes.get(editing.id);
  const texts = scene.texts.get(editing.id) ?? [];
  if (!box) return undefined;
  const part = element?.block ? 0 : editing.part === undefined ? undefined : Number(editing.part);
  if (
    part === undefined ||
    !(element?.block || element?.kind === 'table' || element?.kind === 'titlepage')
  )
    return { box, texts };
  const text = texts.find((t) => t.part === part);
  if (!text) return { box, texts: [] };
  const size = (text.style.sizePt * 2.54) / 72.27;
  const next = texts.filter(
    (t) => Math.abs(t.baseline - text.baseline) < size / 2 && t.x > text.x + 0.05,
  );
  const right = Math.min(box.x + box.width, ...next.map((t) => t.x - 0.2));
  return {
    box: {
      x: text.x,
      y: text.baseline - size,
      width: Math.max(1.2, right - text.x),
      height: size * 1.35,
    },
    texts: [text],
    tight: true,
  };
}
