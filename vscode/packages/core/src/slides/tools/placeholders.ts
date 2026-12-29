// The example text of the built-in templates, layouts and components that is still in a deck.
import {
  COMPONENTS,
  type Deck,
  flattenElements,
  LAYOUTS,
  parseDeck,
  plainText,
  type Slide,
  type SlideElement,
  textParts,
} from '@acadus/slides';

const FIELDS = ['title', 'subtitle', 'author', 'institute'] as const;
type Field = (typeof FIELDS)[number];

/** Example text that people also write themselves. On its own it says nothing. */
const ORDINARY = new Set([
  'Outline',
  'What to take home',
  'What is still missing',
  'The main result',
  'First',
  'Second',
  'Third',
  'Before',
  'After',
  'Thank you',
  'A new method',
  'A study with users',
  'Why it matters',
  'How it works',
  'What it costs',
  'studies',
  'participants',
  'agreement',
]);

/** Example text by the place it stands in, because an author named like a slide title is no example. */
export interface Placeholders {
  fields: Record<Field, Set<string>>;
  titles: Set<string>;
  items: Set<string>;
  paragraphs: Set<string>;
  images: Set<string>;
  /** Whole tables and pictures, without their white space. */
  drawings: Set<string>;
}

const NO_VALUES: ReadonlyMap<string, string> = new Map();
const plain = (text: string): string => plainText(text, NO_VALUES).replace(/\s+/g, ' ').trim();

interface Texts {
  items: string[];
  paragraphs: string[];
  images: string[];
  drawings: string[];
}

/** What an element says, as far as it can be an example. */
function textsOf(source: string, element: SlideElement): Texts {
  const { from, to } = element.innerRange;
  const drawing =
    element.kind === 'table' || element.kind === 'tikz'
      ? /\\begin\s*\{(tabular|tikzpicture)\}[^]*\\end\s*\{\1\}/.exec(source.slice(from, to))
      : null;
  return {
    items: (element.items ?? []).map((i) =>
      plain(source.slice(i.textRange.from, i.textRange.to).trim()),
    ),
    paragraphs:
      element.kind === 'text'
        ? textParts(source, element).map((part) => plain(source.slice(part.from, part.to)))
        : [],
    images: element.image ? [element.image.name] : [],
    drawings: drawing ? [drawing[0].replace(/\s+/g, '')] : [],
  };
}

/** The example text of the built-in layouts and components and of the given decks. */
export function placeholdersOf(templates: readonly string[]): Placeholders {
  const found: Placeholders = {
    fields: { title: new Set(), subtitle: new Set(), author: new Set(), institute: new Set() },
    titles: new Set(),
    items: new Set(),
    paragraphs: new Set(),
    images: new Set(),
    drawings: new Set(),
  };
  const add = (set: Set<string>, texts: readonly string[]): void => {
    for (const text of texts) if (text !== '' && !ORDINARY.has(text)) set.add(text);
  };
  const layouts = `\\documentclass{beamer}\n\\begin{document}\n${[...LAYOUTS.map((l) => l.source), ...COMPONENTS.map((c) => `\\begin{frame}\n${c.source}\n\\end{frame}`)].join('\n')}\n\\end{document}\n`;
  for (const source of [layouts, ...templates]) {
    const deck = parseDeck(source);
    for (const field of FIELDS) {
      add(found.fields[field], [plain(deck.metadata[field]?.text ?? '')]);
    }
    for (const slide of deck.slides) {
      add(found.titles, [plain(slide.title?.text ?? '')]);
      for (const element of flattenElements(slide.elements)) {
        const texts = textsOf(source, element);
        for (const key of ['items', 'paragraphs', 'images', 'drawings'] as const) {
          add(found[key], texts[key]);
        }
      }
    }
  }
  return found;
}

export interface Placeholder {
  element?: SlideElement;
  /** What is still there, in words. */
  what: string;
}

const quoted = (texts: readonly string[]): string => texts.map((text) => `"${text}"`).join(', ');

/** The example text a slide still has. */
export function placeholdersIn(
  source: string,
  deck: Deck,
  slide: Slide,
  known: Placeholders,
): Placeholder[] {
  const found: Placeholder[] = [];
  const title = plain(slide.title?.text ?? '');
  if (known.titles.has(title)) found.push({ what: `the example title "${title}"` });
  for (const element of flattenElements(slide.elements)) {
    if (element.kind === 'titlepage') {
      const fields = FIELDS.map((field) => [field, plain(deck.metadata[field]?.text ?? '')]).filter(
        ([field, text]) => known.fields[field as Field].has(text as string),
      );
      if (fields.length > 0) {
        const what = fields.map(([field, text]) => `"${text}" as ${field}`).join(', ');
        found.push({ element, what: `the example text ${what}` });
      }
      continue;
    }
    // The paragraphs of a column or a block are those of the elements in it.
    if (element.children && element.children.length > 0) continue;
    const texts = textsOf(source, element);
    const said = [
      ...texts.items.filter((text) => known.items.has(text)),
      ...texts.paragraphs.filter((text) => known.paragraphs.has(text)),
    ];
    if (said.length > 0) {
      found.push({ element, what: `the example text ${quoted([...new Set(said)])}` });
    }
    if (texts.images.some((name) => known.images.has(name))) {
      found.push({ element, what: 'the example image' });
    }
    if (texts.drawings.some((drawing) => known.drawings.has(drawing))) {
      found.push({
        element,
        what: element.kind === 'table' ? 'the example table' : 'the example diagram',
      });
    }
  }
  return found;
}
