import * as commands from '../commands';
import type { Box, SlideElement } from '../engine';
import {
  type Corner,
  contains,
  fromPoints,
  type Guide,
  intersects,
  moved,
  type Point,
  resized,
  round,
  snap,
  union,
} from '../model/geometry';
import type { Store } from '../store';
import type { TextField } from '../text/RichText';
import { type Cutout, cutOut } from './cutout';

/** A piece of the page drawn elsewhere than where the page has it, until TeX has drawn the slide again. */
export interface Ghost {
  id: string;
  cutout: Cutout | undefined;
  hole: Box;
  at: Box;
}

export interface GestureView {
  kind: 'move' | 'resize' | 'marquee' | 'draw';
  marquee?: Box;
  /** A line that is drawn. */
  line?: { from: Point; to: Point };
  guides: Guide[];
  /** Where the dragged elements are now. */
  boxes: ReadonlyMap<string, Box>;
  label?: string;
}

/** Something that is drawn by dragging on the canvas. */
export interface DrawTool {
  label: string;
  /** Lines keep the direction they were drawn in. */
  line?: boolean;
  place(box: Box, from: Point, to: Point): void;
}

interface DragHandler {
  move(at: Point, event: PointerEvent): void;
  end(at: Point, event: PointerEvent): void;
  click?(event: PointerEvent): void;
}

interface Drag extends DragHandler {
  pointer: number;
  start: Point;
  client: Point;
  active: boolean;
}

const NUDGE_MS = 500;
const CLOSE = 0.02;

const sameBox = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) < CLOSE &&
  Math.abs(a.y - b.y) < CLOSE &&
  Math.abs(a.width - b.width) < 0.1 &&
  Math.abs(a.height - b.height) < 0.1;

/** Elements that a click can pick: what is in columns, but blocks as a whole. The topmost first. */
export function pickable(elements: readonly SlideElement[]): SlideElement[] {
  const list: SlideElement[] = [];
  const walk = (all: readonly SlideElement[]) => {
    for (const element of all) {
      if ((element.kind === 'columns' || element.kind === 'column') && element.children)
        walk(element.children);
      else list.push(element);
    }
  };
  walk(elements);
  // Placed elements lie over those that TeX arranges.
  return [...list.filter((e) => !e.placement), ...list.filter((e) => e.placement)].reverse();
}

/** Proportions are kept for things that are pictures. */
export const keepsRatio = (element: SlideElement): boolean =>
  element.kind === 'image' || element.kind === 'tikz';

export class CanvasController {
  root!: HTMLElement;
  /** The element that shows the slide. */
  page!: HTMLElement;
  /** CSS pixels per cm. */
  scale = 1;
  /** The drawn page of TeX, to cut pieces from. */
  bitmap: HTMLCanvasElement | undefined;
  gesture: GestureView | undefined;
  ghosts: Ghost[] = [];
  hover: string | undefined;
  tool: DrawTool | undefined;
  /** The text field that is open, for the toolbar. */
  field: TextField | undefined;
  fieldLists = false;
  /** A picture of the text that was just written, until TeX has drawn it. */
  held: HTMLElement | undefined;
  readonly #listeners = new Set<() => void>();
  #drag: Drag | undefined;
  #nudge:
    | { boxes: Map<string, Box>; dx: number; dy: number; timer: ReturnType<typeof setTimeout> }
    | undefined;
  readonly #flushNudge = () => this.commitNudge();

  constructor(readonly store: Store) {}

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  get busy(): boolean {
    return !!this.#drag || !!this.#nudge;
  }

  get size(): { width: number; height: number } {
    const deck = this.store.deck;
    return { width: deck?.widthCm ?? 16, height: deck?.heightCm ?? 9 };
  }

  /** A place of the window on the slide, in cm. */
  at(event: { clientX: number; clientY: number }): Point {
    const box = this.page.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / this.scale,
      y: (event.clientY - box.top) / this.scale,
    };
  }

  clientOf(p: Point): Point {
    const box = this.page.getBoundingClientRect();
    return { x: box.left + p.x * this.scale, y: box.top + p.y * this.scale };
  }

  /** Where an element is, also while it is dragged. */
  boxOf(id: string): Box | undefined {
    return (
      this.gesture?.boxes.get(id) ?? this.#nudge?.boxes.get(id) ?? this.store.scene().boxes.get(id)
    );
  }

  hit(p: Point): string | undefined {
    const slide = this.store.slide;
    if (!slide) return undefined;
    const slack = 3 / this.scale;
    const within = (box: Box | undefined) =>
      !!box &&
      contains(
        {
          x: box.x - slack,
          y: box.y - slack,
          width: box.width + 2 * slack,
          height: box.height + 2 * slack,
        },
        p,
      );
    const found = pickable(slide.elements).find((element) => within(this.boxOf(element.id)));
    if (found) return found.id;
    for (const part of ['title', 'subtitle'] as const)
      if (slide[part] && within(this.boxOf(`${slide.index}/${part}`)))
        return `${slide.index}/${part}`;
    return undefined;
  }

  // Drawing pieces of the page elsewhere.

  /** TeX has drawn the slide as it is now. */
  settled(bitmap: HTMLCanvasElement, current: boolean): void {
    this.bitmap = bitmap;
    if (current && !this.#drag && !this.#nudge) {
      this.ghosts = [];
      this.held = undefined;
    }
    this.changed();
  }

  hold(copy: HTMLElement | undefined): void {
    this.held = copy;
    this.changed();
  }

  forget(): void {
    this.commitNudge();
    this.#drag = undefined;
    this.gesture = undefined;
    this.ghosts = [];
    this.held = undefined;
    this.bitmap = undefined;
    this.hover = undefined;
    this.changed();
  }

  /** Puts the pieces back when the change was not made, or when no page of TeX will replace them. */
  #after(change: Promise<boolean>): void {
    void change.then((done) => {
      if (this.#drag || this.#nudge || (done && this.store.scene().view)) return;
      this.ghosts = [];
      this.changed();
    });
  }

  #lift(ids: readonly string[], boxes: ReadonlyMap<string, Box>): void {
    for (const id of ids) {
      const box = boxes.get(id)!;
      const known = this.ghosts.find((ghost) => sameBox(ghost.at, box));
      if (known) {
        known.id = id;
        continue;
      }
      const cutout =
        this.bitmap && this.store.scene().view
          ? cutOut(this.bitmap, box, this.size.width)
          : undefined;
      this.ghosts = [...this.ghosts, { id, cutout, hole: box, at: box }];
    }
  }

  #carry(boxes: ReadonlyMap<string, Box>): void {
    this.ghosts = this.ghosts.map((ghost) => {
      const at = boxes.get(ghost.id);
      return at ? { ...ghost, at } : ghost;
    });
  }

  // The pointer.

  down(event: PointerEvent): void {
    if (event.button !== 0 || this.#drag) return;
    this.commitNudge();
    const start = this.at(event);
    const begin = (drag: DragHandler) => {
      this.root.setPointerCapture(event.pointerId);
      this.#drag = {
        pointer: event.pointerId,
        start,
        client: { x: event.clientX, y: event.clientY },
        active: false,
        ...drag,
      };
    };
    if (this.tool) return begin(this.#drawing(start, this.tool));
    const toggle = event.shiftKey || event.metaKey || event.ctrlKey;
    const id = this.hit(start);
    if (!id) {
      if (!toggle) this.store.select([]);
      return begin(this.#marquee(start, toggle ? [...this.store.state.selection] : []));
    }
    const selected = this.store.state.selection.includes(id);
    if (toggle) this.store.select([id], 'toggle');
    else if (!selected) this.store.select([id]);
    if (!this.store.editable) return;
    const drag = this.#moving();
    if (drag)
      begin({
        ...drag,
        // A click on one of several selects it alone.
        click: () => selected && !toggle && this.store.select([id]),
      });
  }

  grab(corner: Corner, event: PointerEvent): void {
    if (event.button !== 0 || this.#drag || !this.store.editable) return;
    event.stopPropagation();
    this.commitNudge();
    const element = this.store.selected[0];
    const box = element && this.boxOf(element.id);
    if (!element || !box) return;
    const ratio = keepsRatio(element) ? box.width / box.height : undefined;
    let result = box;
    this.root.setPointerCapture(event.pointerId);
    this.#drag = {
      pointer: event.pointerId,
      start: this.at(event),
      client: { x: event.clientX, y: event.clientY },
      active: false,
      move: (at, pointer) => {
        const start = this.#drag!.start;
        const free = pointer.shiftKey ? undefined : ratio;
        result = resized(box, corner, at.x - start.x, at.y - start.y, free);
        const only: { x?: 'start' | 'end'; y?: 'start' | 'end' } = {
          ...(corner.includes('e')
            ? { x: 'end' as const }
            : corner.includes('w')
              ? { x: 'start' as const }
              : {}),
          ...(corner.startsWith('s')
            ? { y: 'end' as const }
            : corner.startsWith('n')
              ? { y: 'start' as const }
              : {}),
        };
        let guides: Guide[] = [];
        if (this.#snaps(pointer)) {
          const edges = free ? { ...(only.x ? { x: only.x } : { y: only.y! }) } : only;
          const found = snap(result, this.#others([element.id]), this.size, this.#tolerance, edges);
          if (found.guides.length > 0) {
            result = resized(result, corner, found.dx, found.dy, free);
            guides = found.guides;
          }
        }
        this.gesture = {
          kind: 'resize',
          guides,
          boxes: new Map([[element.id, result]]),
          label: `${round(result.width, 1)} x ${round(result.height, 1)} cm`,
        };
        if (ratio) {
          if (!this.ghosts.some((g) => g.id === element.id && sameBox(g.at, box)))
            this.#lift([element.id], new Map([[element.id, box]]));
          this.#carry(this.gesture.boxes);
        }
      },
      end: () => {
        const kept = keepsRatio(element);
        this.#after(
          commands.resizeElement(this.store, element.id, result, box, kept || corner.length === 2),
        );
      },
    };
  }

  move(event: PointerEvent): void {
    const drag = this.#drag;
    if (!drag) {
      const hover = this.tool ? undefined : this.hit(this.at(event));
      if (hover !== this.hover) {
        this.hover = hover;
        this.changed();
      }
      return;
    }
    if (event.pointerId !== drag.pointer) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.client.x, event.clientY - drag.client.y) < 4) return;
      drag.active = true;
    }
    drag.move(this.at(event), event);
    this.changed();
  }

  up(event: PointerEvent): void {
    const drag = this.#drag;
    if (!drag || event.pointerId !== drag.pointer) return;
    this.#drag = undefined;
    if (drag.active) drag.end(this.at(event), event);
    else drag.click?.(event);
    this.gesture = undefined;
    this.changed();
  }

  /** Stops a drag and puts everything back. Returns whether there was one. */
  escape(): boolean {
    const had = !!this.#drag || !!this.tool;
    const moving = this.#drag?.active ? this.gesture : undefined;
    this.#drag = undefined;
    this.tool = undefined;
    if (moving) this.ghosts = this.ghosts.filter((ghost) => !moving.boxes.has(ghost.id));
    this.gesture = undefined;
    this.changed();
    return had;
  }

  setTool(tool: DrawTool | undefined): void {
    this.tool = tool;
    if (tool) this.store.select([]);
    this.store.notify(tool ? `Drag on the slide to draw: ${tool.label}. Escape stops.` : undefined);
    this.changed();
  }

  get #tolerance(): number {
    return 6 / this.scale;
  }

  #snaps = (event: PointerEvent) => this.store.state.settings.snap && !event.altKey;

  #others(ids: readonly string[]): Box[] {
    const slide = this.store.slide;
    if (!slide) return [];
    return [...pickable(slide.elements).map((e) => e.id), `${slide.index}/title`].flatMap((id) => {
      const box = ids.includes(id) ? undefined : this.boxOf(id);
      return box ? [box] : [];
    });
  }

  /** The selected elements that can be moved, with their boxes. Titles stay where the theme has them. */
  #movable(): Map<string, Box> {
    const boxes = new Map<string, Box>();
    for (const element of this.store.selected) {
      const box = this.boxOf(element.id);
      if (box) boxes.set(element.id, box);
    }
    return boxes;
  }

  #moving() {
    const from = this.#movable();
    if (from.size === 0) return undefined;
    const frame = union([...from.values()])!;
    const ids = [...from.keys()];
    let to = from;
    return {
      move: (at: Point, event: PointerEvent) => {
        const { start, client } = this.#drag!;
        let dx = at.x - start.x;
        let dy = at.y - start.y;
        if (event.shiftKey) {
          // Along one axis only.
          if (Math.abs(event.clientX - client.x) > Math.abs(event.clientY - client.y)) dy = 0;
          else dx = 0;
        }
        let guides: Guide[] = [];
        if (this.#snaps(event)) {
          const found = snap(moved(frame, dx, dy), this.#others(ids), this.size, this.#tolerance);
          if (!event.shiftKey || dx !== 0) dx += found.dx;
          if (!event.shiftKey || dy !== 0) dy += found.dy;
          guides = found.guides;
        }
        if (this.gesture === undefined) this.#lift(ids, from);
        to = new Map([...from].map(([id, box]) => [id, moved(box, dx, dy)]));
        this.#carry(to);
        this.gesture = {
          kind: 'move',
          guides,
          boxes: to,
          label: `${round(frame.x + dx, 1)}, ${round(frame.y + dy, 1)} cm`,
        };
      },
      end: () => this.#after(commands.moveElements(this.store, to)),
    };
  }

  #marquee(start: Point, keep: readonly string[]) {
    return {
      move: (at: Point) => {
        const marquee = fromPoints(start, at);
        const slide = this.store.slide;
        const hits = slide
          ? pickable(slide.elements)
              .filter((e) => {
                const box = this.boxOf(e.id);
                return box && intersects(marquee, box);
              })
              .map((e) => e.id)
          : [];
        this.store.select([...keep, ...hits]);
        this.gesture = { kind: 'marquee', marquee, guides: [], boxes: new Map() };
      },
      end: () => undefined,
    };
  }

  #drawing(start: Point, tool: DrawTool) {
    let to = start;
    const finish = (from: Point, end: Point) => {
      this.tool = undefined;
      this.store.notify(undefined);
      tool.place(fromPoints(from, end), from, end);
    };
    return {
      move: (at: Point, event: PointerEvent) => {
        to = at;
        if (event.shiftKey) {
          const dx = at.x - start.x;
          const dy = at.y - start.y;
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          to = tool.line
            ? Math.abs(dx) > Math.abs(dy)
              ? { x: at.x, y: start.y }
              : { x: start.x, y: at.y }
            : { x: start.x + Math.sign(dx) * side, y: start.y + Math.sign(dy) * side };
        }
        const box = fromPoints(start, to);
        this.gesture = {
          kind: 'draw',
          marquee: box,
          ...(tool.line ? { line: { from: start, to } } : {}),
          guides: [],
          boxes: new Map(),
          label: `${round(box.width, 1)} x ${round(box.height, 1)} cm`,
        };
      },
      end: () => finish(start, to),
      // A click makes one of a common size.
      click: () => finish(start, { x: start.x + 3, y: start.y + (tool.line ? 0 : 1.6) }),
    };
  }

  // The keyboard.

  /** Moves the selection. Moves in a row become one change. */
  nudge(dx: number, dy: number): void {
    if (!this.store.editable || this.#drag) return;
    if (!this.#nudge) {
      const boxes = this.#movable();
      if (boxes.size === 0) return;
      this.#lift([...boxes.keys()], boxes);
      this.#nudge = { boxes, dx: 0, dy: 0, timer: setTimeout(() => undefined, 0) };
      this.store.pending.add(this.#flushNudge);
    }
    const state = this.#nudge;
    clearTimeout(state.timer);
    state.boxes = new Map([...state.boxes].map(([id, box]) => [id, moved(box, dx, dy)]));
    this.#carry(state.boxes);
    state.timer = setTimeout(this.#flushNudge, NUDGE_MS);
    this.changed();
  }

  commitNudge(): void {
    const state = this.#nudge;
    if (!state) return;
    clearTimeout(state.timer);
    this.#nudge = undefined;
    this.store.pending.delete(this.#flushNudge);
    this.#after(commands.moveElements(this.store, state.boxes));
  }
}
