import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { PageCanvas } from '../canvas/PageCanvas';
import * as commands from '../commands';
import { plainText } from '../engine';
import type { Store } from '../store';
import { DraftSlide } from '../canvas/Draft';
import { Glyph, ToolButton } from './icons';
import { Menu, type MenuEntry, MOD } from './Menu';

type Row =
  | { kind: 'section'; title: string; section: number; top: number; height: number }
  | { kind: 'slide'; index: number; top: number; height: number };

const SECTION = 26;
const GAP = 12;
const NUMBER = 26;
const PADDING = 10;

export function rowsOf(
  deck: {
    slides: readonly { section?: string }[];
    sections: readonly { title: string; beforeSlide: number }[];
  },
  thumbHeight: number,
): { rows: Row[]; height: number } {
  const rows: Row[] = [];
  let top = 8;
  for (let i = 0; i <= deck.slides.length; i++) {
    for (const [index, section] of deck.sections.entries()) {
      if (section.beforeSlide !== i) continue;
      rows.push({ kind: 'section', title: section.title, section: index, top, height: SECTION });
      top += SECTION;
    }
    if (i === deck.slides.length) break;
    rows.push({ kind: 'slide', index: i, top, height: thumbHeight + GAP });
    top += thumbHeight + GAP;
  }
  return { rows, height: top };
}

/** The slides with their thumbnails. Only those in view are in the page. */
export function SlideList(props: { store: Store; width: number }) {
  const { store } = props;
  const { text, slide, slides } = store.state;
  const root = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [viewport, setViewport] = useState(600);
  const [menu, setMenu] = useState<{ x: number; y: number; section?: number }>();
  const [drop, setDrop] = useState<number>();
  /** The section that is dragged, and the number of the section before which it would go. */
  const [moving, setMoving] = useState<{ section: number; before: number }>();
  const drag = useRef<{ from: number; x: number; y: number; active: boolean } | undefined>(
    undefined,
  );
  const sectionDrag = useRef<{ section: number; y: number; active: boolean } | undefined>(
    undefined,
  );
  const closeMenu = useRef(() => setMenu(undefined));

  const deck = text?.deck;
  const thumbWidth = props.width - NUMBER - PADDING;
  const ratio = deck ? deck.heightCm / deck.widthCm : 9 / 16;
  const thumbHeight = Math.round(thumbWidth * ratio);
  const { rows, height } = useMemo(
    () => (deck ? rowsOf(deck, thumbHeight) : { rows: [], height: 0 }),
    [deck, thumbHeight],
  );

  useEffect(() => {
    const element = root.current!;
    const observer = new ResizeObserver(() => setViewport(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The current slide stays in view, also when an edit or the source editor moved to another one.
  useLayoutEffect(() => {
    const element = root.current;
    const row = rows.find((r) => r.kind === 'slide' && r.index === slide);
    if (!element || !row) return;
    if (row.top < element.scrollTop + 4) element.scrollTop = Math.max(0, row.top - SECTION);
    else if (row.top + row.height > element.scrollTop + element.clientHeight)
      element.scrollTop = row.top + row.height - element.clientHeight + 8;
  }, [slide, rows]);

  if (!deck || !text) return null;
  const editable = store.editable;

  const pick = (index: number, event: MouseEvent | KeyboardEvent) => {
    if (event.shiftKey) {
      const [a, b] = [Math.min(index, slide), Math.max(index, slide)];
      store.setSlide(
        slide,
        Array.from({ length: b - a + 1 }, (_, i) => a + i),
      );
    } else if (event.metaKey || event.ctrlKey) {
      const next = slides.includes(index) ? slides.filter((s) => s !== index) : [...slides, index];
      if (next.length > 0) store.setSlide(next.includes(index) ? index : next[0]!, next);
    } else store.setSlide(index, [index]);
  };

  /** The slide before which something dropped at this height goes. */
  const targetAt = (clientY: number): number => {
    const y = clientY - root.current!.getBoundingClientRect().top + root.current!.scrollTop;
    for (const row of rows)
      if (row.kind === 'slide' && y < row.top + row.height / 2) return row.index;
    return deck.slides.length;
  };

  /** The section before which a dragged section goes at this height. They change places at their middles. */
  const sectionTargetAt = (clientY: number): number => {
    const y = clientY - root.current!.getBoundingClientRect().top + root.current!.scrollTop;
    const tops = rows.flatMap((row) => (row.kind === 'section' ? [row.top] : []));
    const at = tops.findIndex((top, i) => y < (top + (tops[i + 1] ?? height)) / 2);
    return at < 0 ? tops.length : at;
  };
  const scrollNear = (clientY: number) => {
    const box = root.current!.getBoundingClientRect();
    if (clientY < box.top + 24) root.current!.scrollTop -= 12;
    else if (clientY > box.bottom - 24) root.current!.scrollTop += 12;
  };
  const endSectionDrag = () => {
    sectionDrag.current = undefined;
    setMoving(undefined);
  };

  const inSection = commands.sectionAt(deck.sections, slide);
  const sectionMoves = (section: number): MenuEntry[] => [
    {
      label: 'Move section up',
      shortcut: 'Alt Shift Up',
      run: () => void commands.moveSection(store, section, section - 1),
      disabled: !editable || section < 1,
    },
    {
      label: 'Move section down',
      shortcut: 'Alt Shift Down',
      run: () => void commands.moveSection(store, section, section + 1),
      disabled: !editable || section < 0 || section === deck.sections.length - 1,
    },
  ];
  const sectionEntries = (section: number): MenuEntry[] => [
    {
      label: 'Rename or remove the section',
      run: () => commands.editSection(store, section),
      disabled: !editable,
    },
    ...sectionMoves(section),
    {
      label: 'Show in source',
      run: () => store.openSource(deck.sections[section]?.range),
    },
  ];

  /** The section that starts at the slide on the canvas. */
  const sectionHere = deck.sections.findIndex((section) => section.beforeSlide === slide);
  const entries = (): (MenuEntry | null)[] => [
    {
      label: 'New slide',
      shortcut: `${MOD} M`,
      run: () => commands.newSlide(store),
      disabled: !editable,
    },
    {
      label: 'New slide with a layout',
      run: () => store.setDialog({ kind: 'layout' }),
      disabled: !editable,
    },
    {
      label: 'Duplicate',
      shortcut: `${MOD} D`,
      run: () => commands.duplicateSlides(store),
      disabled: !editable,
    },
    {
      label: 'Delete',
      shortcut: 'Del',
      run: () => commands.deleteSlides(store),
      disabled: !editable,
    },
    null,
    {
      label: 'Move up',
      run: () => commands.shiftSlides(store, -1),
      disabled: !editable || slide === 0,
    },
    {
      label: 'Move down',
      run: () => commands.shiftSlides(store, 1),
      disabled: !editable || slide === deck.slides.length - 1,
    },
    null,
    sectionHere < 0
      ? {
          label: 'Start a section here',
          run: () => commands.newSection(store),
          disabled: !editable,
        }
      : {
          label: 'Rename or remove the section',
          run: () => commands.editSection(store, sectionHere),
          disabled: !editable,
        },
    ...(inSection < 0 ? [] : sectionMoves(inSection)),
    { label: 'Show in source', run: () => store.openSource(store.slide?.range) },
  ];

  const visible = rows.filter(
    (row) =>
      (row.top + row.height > scroll - 300 && row.top < scroll + viewport + 300) ||
      // What is dragged stays in the page, since it has the pointer.
      (row.kind === 'section' && row.section === moving?.section),
  );
  const dropRow =
    drop === undefined ? undefined : rows.find((r) => r.kind === 'slide' && r.index === drop);
  const sectionDrop =
    moving === undefined
      ? undefined
      : (rows.find((r) => r.kind === 'section' && r.section === moving.before)?.top ?? height);
  const moved = moving ? commands.slidesOf(deck, moving.section) : [];
  const values = new Map([...store.state.values].map(([id, info]) => [id, info.value]));

  return (
    <nav class="sl-list" style={{ width: `${props.width}px` }} aria-label="Slides">
      <div
        ref={root}
        class="sl-list__scroll"
        role="listbox"
        aria-multiselectable="true"
        aria-label="Slides"
        aria-activedescendant={`sl-slide-${slide}`}
        tabIndex={0}
        onScroll={(event) => setScroll(event.currentTarget.scrollTop)}
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu({ x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          const last = deck.slides.length - 1;
          const step = {
            ArrowDown: 1,
            ArrowUp: -1,
            PageDown: 5,
            PageUp: -5,
            Home: -slide,
            End: last - slide,
          }[event.key];
          if (step !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            if (event.altKey && event.shiftKey && Math.abs(step) === 1) {
              commands.shiftSection(store, step);
              return;
            }
            if (event.altKey && Math.abs(step) === 1) {
              commands.shiftSlides(store, step);
              return;
            }
            const next = Math.max(0, Math.min(last, slide + step));
            store.setSlide(next, event.shiftKey ? [...new Set([...slides, next])] : [next]);
          } else if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            event.stopPropagation();
            commands.deleteSlides(store);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            commands.newSlide(store);
          } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
            event.preventDefault();
            event.stopPropagation();
            store.setSlide(
              slide,
              deck.slides.map((s) => s.index),
            );
          }
        }}
      >
        <div style={{ height: `${height}px`, position: 'relative' }}>
          {visible.map((row) =>
            row.kind === 'section' ? (
              <div
                key={`s${row.section}`}
                class="sl-list__section"
                data-moving={moving?.section === row.section ? '' : undefined}
                role="presentation"
                style={{ top: `${row.top}px` }}
                title="Click to select its slides, drag to move them, double-click to rename"
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setMenu({ x: event.clientX, y: event.clientY, section: row.section });
                }}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  root.current!.focus({ preventScroll: true });
                  event.currentTarget.setPointerCapture(event.pointerId);
                  sectionDrag.current = { section: row.section, y: event.clientY, active: false };
                }}
                onPointerMove={(event) => {
                  const state = sectionDrag.current;
                  if (!state || !editable) return;
                  if (!state.active && Math.abs(event.clientY - state.y) < 5) return;
                  state.active = true;
                  scrollNear(event.clientY);
                  setMoving({ section: state.section, before: sectionTargetAt(event.clientY) });
                }}
                onPointerUp={(event) => {
                  const state = sectionDrag.current;
                  endSectionDrag();
                  if (!state) return;
                  if (state.active) {
                    const before = sectionTargetAt(event.clientY);
                    void commands.moveSection(
                      store,
                      state.section,
                      before > state.section ? before - 1 : before,
                    );
                    return;
                  }
                  const own = commands.slidesOf(deck, state.section);
                  if (own.length > 0) store.setSlide(own[0]!, own);
                }}
                onPointerCancel={endSectionDrag}
                onDblClick={() => commands.editSection(store, row.section)}
              >
                {plainText(row.title, values)}
              </div>
            ) : (
              <Thumb
                key={row.index}
                store={store}
                index={row.index}
                top={row.top}
                width={thumbWidth}
                height={thumbHeight}
                current={row.index === slide}
                selected={slides.includes(row.index)}
                moving={moved.includes(row.index)}
                title={plainText(deck.slides[row.index]!.title?.text ?? '', values)}
                onPointerDown={(event) => {
                  if (event.button !== 0) {
                    if (!slides.includes(row.index)) pick(row.index, event);
                    return;
                  }
                  if (
                    !slides.includes(row.index) ||
                    event.shiftKey ||
                    event.metaKey ||
                    event.ctrlKey
                  )
                    pick(row.index, event);
                  root.current!.focus({ preventScroll: true });
                  if (!editable) return;
                  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
                  drag.current = {
                    from: row.index,
                    x: event.clientX,
                    y: event.clientY,
                    active: false,
                  };
                }}
                onPointerMove={(event) => {
                  const state = drag.current;
                  if (!state) return;
                  if (!state.active && Math.abs(event.clientY - state.y) < 5) return;
                  state.active = true;
                  scrollNear(event.clientY);
                  setDrop(targetAt(event.clientY));
                }}
                onPointerUp={(event) => {
                  const state = drag.current;
                  drag.current = undefined;
                  setDrop(undefined);
                  if (state?.active) commands.moveSlides(store, targetAt(event.clientY));
                  else if (state && !event.shiftKey && !event.metaKey && !event.ctrlKey)
                    store.setSlide(row.index, [row.index]);
                }}
                onPointerCancel={() => {
                  drag.current = undefined;
                  setDrop(undefined);
                }}
              />
            ),
          )}
          {drop !== undefined ? (
            <div
              class="sl-list__drop"
              style={{ top: `${(dropRow?.top ?? height) - GAP / 2 - 1}px` }}
            />
          ) : null}
          {sectionDrop !== undefined ? (
            <div class="sl-list__drop" style={{ top: `${sectionDrop - GAP / 2 - 1}px` }} />
          ) : null}
        </div>
      </div>
      <div class="sl-list__foot">
        <ToolButton
          icon="new-slide"
          label="New slide"
          text="New slide"
          disabled={!editable}
          onClick={() => store.setDialog({ kind: 'layout' })}
        />
      </div>
      {menu ? (
        <Menu
          label={menu.section === undefined ? 'Slide' : 'Section'}
          at={menu}
          entries={menu.section === undefined ? entries() : sectionEntries(menu.section)}
          onClose={closeMenu.current}
        />
      ) : null}
    </nav>
  );
}

function Thumb(props: {
  store: Store;
  index: number;
  top: number;
  width: number;
  height: number;
  current: boolean;
  selected: boolean;
  moving: boolean;
  title: string;
  onPointerDown: (event: PointerEvent) => void;
  onPointerMove: (event: PointerEvent) => void;
  onPointerUp: (event: PointerEvent) => void;
  onPointerCancel: () => void;
}) {
  const { store, index } = props;
  const view = store.views.view(index);
  const page = view?.pages.at(-1);
  const steps = store.deck?.slides[index]?.stepCount ?? 1;
  return (
    <div
      id={`sl-slide-${index}`}
      class="sl-thumb"
      role="option"
      data-moving={props.moving ? '' : undefined}
      aria-selected={props.selected}
      aria-current={props.current ? 'true' : undefined}
      aria-label={`Slide ${index + 1}. ${props.title}${steps > 1 ? `. ${steps} steps` : ''}${view?.failed ? '. TeX reported an error' : ''}`}
      style={{ top: `${props.top}px` }}
      title={props.title}
      onPointerDown={props.onPointerDown}
      onPointerMove={props.onPointerMove}
      onPointerUp={props.onPointerUp}
      onPointerCancel={props.onPointerCancel}
    >
      <span class="sl-thumb__number">
        {index + 1}
        {view?.failed ? <Glyph name="warning" /> : null}
      </span>
      <span
        class="sl-thumb__page"
        style={{ width: `${props.width}px`, height: `${props.height}px` }}
      >
        {view && page ? (
          <PageCanvas
            bitmaps={store.bitmaps}
            pdf={view.pdf}
            page={page.page}
            width={props.width}
            priority={props.current ? 1 : 2}
          />
        ) : (
          <DraftSlide store={store} index={index} width={props.width} />
        )}
      </span>
    </div>
  );
}
