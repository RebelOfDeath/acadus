/** Slides, steps, notes, and what the whole deck has. */
import {
  type Deck,
  LAYOUTS,
  type MetadataField,
  PAPER_SIZES,
  type SlideElement,
  type SlideOperation,
  type StepRange,
  type ThemeChange,
} from '../engine';
import type { Store } from '../store';
import { perform, typed } from './perform';

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

/** Runs a change of the slide list and shows the slides it is about. */
async function onSlides(
  store: Store,
  label: string,
  operations: (slide: (index: number) => number) => SlideOperation[],
  show: number,
  slides: readonly number[] = [show],
): Promise<void> {
  const done = await perform(store, label, (context) =>
    operations((index) => context.slide(index)),
  );
  if (done) store.setSlide(show, slides);
}

export const layouts = (): readonly { id: string; name: string }[] => LAYOUTS;

export function newSlide(store: Store, layout?: string): void {
  const count = store.deck?.slides.length ?? 0;
  if (!store.deck) return;
  const at = count === 0 ? 0 : store.state.slide + 1;
  void onSlides(
    store,
    'New slide',
    (slide) => [
      {
        op: 'addSlide',
        layout: layout ?? (count === 0 ? 'title' : 'content'),
        ...(at >= count ? {} : { at: slide(at) }),
      },
    ],
    at,
  );
}

/** A new slide with this frame, behind the present one. */
export function newSlideFrom(store: Store, source: string): void {
  if (!store.deck) return;
  const count = store.deck.slides.length;
  const at = count === 0 ? 0 : store.state.slide + 1;
  void onSlides(
    store,
    'New slide',
    (slide) => [{ op: 'addSlide', source, ...(at >= count ? {} : { at: slide(at) }) }],
    at,
  );
}

const chosen = (store: Store) => [...store.state.slides].sort((a, b) => a - b);

export function duplicateSlides(store: Store): void {
  const slides = chosen(store);
  if (!store.slide) return;
  void onSlides(
    store,
    slides.length === 1 ? 'Duplicate slide' : 'Duplicate slides',
    (slide) => slides.map((index) => ({ op: 'duplicateSlide', slide: slide(index) })),
    slides[0]! + 1,
    slides.map((index, i) => index + i + 1),
  );
}

export function deleteSlides(store: Store): void {
  const slides = chosen(store);
  if (!store.slide) return;
  void onSlides(
    store,
    slides.length === 1 ? 'Delete slide' : 'Delete slides',
    (slide) => [{ op: 'deleteSlides', slides: slides.map(slide) }],
    slides[0]!,
  );
}

async function moveTo(store: Store, slides: readonly number[], to: number): Promise<void> {
  if (slides.every((index, i) => index === to + i)) return;
  const place = Math.max(0, slides.indexOf(store.state.slide));
  await onSlides(
    store,
    slides.length === 1 ? 'Move slide' : 'Move slides',
    (slide) => [{ op: 'moveSlides', slides: slides.map(slide), to }],
    to + place,
    range(to, slides.length),
  );
}

const turns = new WeakMap<Store, Promise<void>>();

/** A move by one place starts from where the one before it ended, also when a key repeats fast. */
function inTurn(store: Store, move: () => Promise<void>): void {
  turns.set(store, (turns.get(store) ?? Promise.resolve()).then(move, move));
}

/** Moves the selected slides one place up or down. */
export function shiftSlides(store: Store, step: number): void {
  inTurn(store, async () => {
    const slides = chosen(store);
    const count = store.deck?.slides.length ?? 0;
    const to = slides[0]! + step;
    if (to >= 0 && to + slides.length <= count) await moveTo(store, slides, to);
  });
}

/** Moves the section of the current slide one place up or down. */
export function shiftSection(store: Store, step: number): void {
  inTurn(store, async () => {
    const section = sectionAt(store.deck?.sections ?? [], store.state.slide);
    if (section >= 0) await moveSection(store, section, section + step);
  });
}

/** Moves the selected slides in front of the slide `before`. */
export function moveSlides(store: Store, before: number): void {
  const slides = chosen(store);
  void moveTo(store, slides, before - slides.filter((index) => index < before).length);
}

export function newSection(store: Store): void {
  const { slide } = store.state;
  store.setDialog({
    kind: 'section',
    title: '',
    save: (title) =>
      void perform(store, 'Add section', (context) => [
        { op: 'addSection', slide: context.slide(slide), title: typed(title) },
      ]),
  });
}

/** Changes the title of a section, or takes the section away and keeps its slides. */
export function editSection(store: Store, index: number): void {
  const section = store.deck?.sections[index];
  if (!section || !store.editable) return;
  store.setDialog({
    kind: 'section',
    title: section.title,
    save: (title) =>
      void perform(store, 'Rename section', () => [
        { op: 'renameSection', section: index, title: typed(title) },
      ]),
    remove: () =>
      void perform(store, 'Remove section', () => [{ op: 'deleteSection', section: index }]),
  });
}

/** The section that a slide is in, or -1 before the first one. */
export const sectionAt = (sections: readonly { beforeSlide: number }[], slide: number): number =>
  sections.findLastIndex((section) => section.beforeSlide <= slide);

/** The slides of a section. */
export function slidesOf(deck: Pick<Deck, 'sections' | 'slides'>, section: number): number[] {
  const from = deck.sections[section]?.beforeSlide ?? deck.slides.length;
  const to = deck.sections[section + 1]?.beforeSlide ?? deck.slides.length;
  return range(from, Math.max(0, to - from));
}

/** Moves a section with its slides to the number `to` among the sections. The same slides stay selected. */
export async function moveSection(store: Store, section: number, to: number): Promise<void> {
  const { deck } = store;
  if (!deck || !store.editable || to === section || !deck.sections[section] || !deck.sections[to])
    return;
  const order = deck.sections.map((_, i) => i);
  order.splice(to, 0, ...order.splice(section, 1));
  const slides = [
    ...range(0, deck.sections[0]!.beforeSlide),
    ...order.flatMap((index) => slidesOf(deck, index)),
  ];
  await onSlides(
    store,
    'Move section',
    () => [{ op: 'moveSection', section, to }],
    Math.max(0, slides.indexOf(store.state.slide)),
    chosen(store).map((index) => slides.indexOf(index)),
  );
}

const onSlide = (store: Store, label: string, make: (slide: number) => SlideOperation[]) => {
  const { slide } = store.state;
  void perform(store, label, (context) => make(context.slide(slide)));
};

export function setTitle(store: Store, part: 'title' | 'subtitle', value: string): void {
  const text = value.trim() === '' ? null : typed(value);
  onSlide(store, part === 'title' ? 'Change slide title' : 'Change slide subtitle', (slide) => [
    { op: part === 'title' ? 'setTitle' : 'setSubtitle', slide, text },
  ]);
}

export function setSlideAlign(store: Store, align: 't' | 'c' | 'b'): void {
  const options = store.slide?.options ?? [];
  const off = (['t', 'c', 'b'] as const).filter((o) => o !== align && options.includes(o));
  const deckOptions = /\\documentclass\s*\[([^\]]*)\]/.exec(store.source)?.[1] ?? '';
  // In the middle is what Beamer does by itself, unless the whole deck starts at the top.
  const says = align !== 'c' || /(^|,)\s*t\s*(,|$)/.test(deckOptions);
  onSlide(store, 'Change slide layout', (slide) => [
    ...off.map((option) => ({ op: 'setSlideOption' as const, slide, option, on: false })),
    ...(says ? [{ op: 'setSlideOption' as const, slide, option: align, on: true }] : []),
  ]);
}

export const setSlideOption = (store: Store, option: string, on: boolean) =>
  onSlide(store, 'Change slide layout', (slide) => [{ op: 'setSlideOption', slide, option, on }]);

export const setTransition = (store: Store, transition: string | undefined) =>
  onSlide(store, 'Change transition', (slide) => [
    { op: 'setTransition', slide, transition: transition ?? null },
  ]);

export function setNotes(store: Store, value: string, index: number): void {
  const text = value.trim() === '' ? null : typed(value);
  void perform(store, 'Edit notes', (context) => [
    { op: 'setNotes', slide: context.slide(index), text },
  ]);
}

// Steps.

export function setSteps(store: Store, ids: readonly string[], steps: StepRange[]): void {
  void perform(store, 'Change steps', (context) =>
    ids.map((id) => ({ op: 'setSteps', element: context.id(id), steps })),
  );
}

export function setItemSteps(store: Store, id: string, item: number, steps: StepRange[]): void {
  void perform(store, 'Change steps', (context) => [
    { op: 'setSteps', element: context.id(id), item, steps },
  ]);
}

/** Whether the items appear one after the other and stay, however the steps are written. */
export function isOneByOne(source: string, element: SlideElement): boolean {
  const items = element.items ?? [];
  if (items.length < 2)
    return /^\\begin\s*\{\w+\}\s*\[\s*<\+-(\|[^>]*)?>\s*\]/.test(
      source.slice(element.innerRange.from, element.innerRange.from + 60),
    );
  const from = items.map(({ steps }) => {
    if (steps.length === 0) return 1;
    return steps.length === 1 && steps[0]!.to === undefined ? steps[0]!.from : NaN;
  });
  return from.every((step, i) => i === 0 || step === from[i - 1]! + 1);
}

export function setOneByOne(store: Store, id: string, on: boolean): void {
  void perform(store, on ? 'Show items one by one' : 'Show items together', (context) => {
    const element = context.id(id);
    const items = store.element(id)?.items ?? [];
    return [
      // Steps of single items would win over those of the list. `<1->` says nothing on its own, but keeps TeX from
      // counting the item.
      ...items.flatMap(({ range }, item): SlideOperation[] =>
        /^\\item\s*</.test(store.source.slice(range.from, range.to))
          ? [{ op: 'setSteps', element, item, steps: [] }]
          : [],
      ),
      { op: 'setOneByOne', element, on },
    ];
  });
}

// The deck.

export const setMetadata = (store: Store, field: MetadataField, value: string) =>
  void perform(store, `Change ${field}`, () => [{ op: 'setMetadata', field, text: typed(value) }]);

export const setTheme = (store: Store, change: ThemeChange) =>
  void perform(store, 'Change theme', () => [{ op: 'setTheme', ...change }]);

export const setAspect = (store: Store, ratio: string) =>
  void perform(store, 'Change slide size', () => [{ op: 'setAspectRatio', ratio }]);

export const aspectOf = (deck: Deck): string =>
  Object.entries(PAPER_SIZES).find(
    ([, [width, height]]) =>
      Math.abs(width - deck.widthCm) < 0.05 && Math.abs(height - deck.heightCm) < 0.05,
  )?.[0] ?? '';
