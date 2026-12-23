import type {
  EditAction,
  EditHandle,
  ResizeRole,
  SnapContext,
  SnapResult,
} from '@acadus/tikz-engine';
import { BLOCK_DRAG_TYPE, type Tool } from '../editor';
import { simplify, smooth, type Segment } from '../model/freehand';
import {
  type Bounds,
  boundsFromCorners,
  type Camera,
  constrainAngle,
  distance,
  fitCamera,
  gridStepPt,
  PT_PER_CM,
  PX_PER_PT,
  type Point,
  shiftBounds,
  toScreen,
  toWorld,
  unionBounds,
  zoomAt,
} from '../model/geometry';
import { remapId } from '../model/remap';
import type { SceneIndex } from '../model/scene';
import type { Gesture, Store } from '../store';
import { type Draft, type Handle, overlayMarkup } from './overlay';
import { SvgLayer } from './svgLayer';
import {
  addArrow,
  addPath,
  addShape,
  anchorsOf,
  type AnchorPoint,
  dropBlock,
  type End,
  wp,
} from './tools';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIT_PX = 5;
const HANDLE_PX = 8;
const ANCHOR_PX = 11;
const DRAG_PX = 3;
/** Above this a full render cannot keep up with the pointer: shift the drawing and render when it rests. */
const LIVE_RENDER_MS = 14;
const REST_MS = 90;
const NUDGE_COMMIT_MS = 450;

interface ResizeHandle extends Handle {
  role?: ResizeRole;
  edit?: EditHandle;
}

interface MoveState {
  kind: 'move';
  gesture: Gesture;
  ids: string[];
  bounds: Bounds;
  start: Point;
  delta: Point;
  /** The part of `delta` that the picture on screen already shows. */
  baked: Point;
  requested: Point | undefined;
  inFlight: boolean;
  snap: SnapContext | undefined;
  targets: SnapResult['targets'];
  keyboard: boolean;
}

interface EditDrag {
  kind: 'edit';
  what: 'resize' | 'rotate' | 'handle';
  gesture: Gesture;
  id: string;
  label: string;
  action: EditAction | undefined;
  role?: ResizeRole;
  handle?: EditHandle;
  bounds: Bounds;
  snap: SnapContext | undefined;
  startAngle: number;
  baseAngle: number;
}

type Drag =
  | { kind: 'pan'; screen: Point; camera: Camera }
  | {
      kind: 'press';
      screen: Point;
      world: Point;
      leaf: string | undefined;
      collapse: string | undefined;
    }
  | MoveState
  | EditDrag
  | { kind: 'marquee'; start: Point; now: Point; base: string[] }
  | {
      kind: 'shape';
      tool: 'rectangle' | 'ellipse' | 'text';
      start: Point;
      now: Point;
      screen: Point;
    }
  | { kind: 'line'; arrow: boolean; from: End; to: End; screen: Point }
  | { kind: 'freehand'; points: Point[] }
  | { kind: 'pen'; index: number };

interface PenPoint {
  at: Point;
  in?: Point;
  out?: Point;
}

export interface CanvasEvents {
  contextMenu(client: { x: number; y: number }): void;
  cameraChanged(camera: Camera): void;
}

export class CanvasController {
  camera: Camera = { scale: PX_PER_PT, tx: 0, ty: 0 };
  /** The group the person is working inside. */
  entered: string | undefined;
  paperWidthPt: number | undefined;
  paperLabel = '';
  spaceHeld = false;
  events: CanvasEvents = { contextMenu: () => undefined, cameraChanged: () => undefined };
  readonly root: HTMLElement;
  readonly #svg = document.createElementNS(SVG_NS, 'svg');
  readonly #overlay = document.createElementNS(SVG_NS, 'svg');
  readonly #layer: SvgLayer;
  #drag: Drag | undefined;
  #pen: PenPoint[] = [];
  #pointer: Point | undefined;
  #hover: string | undefined;
  #activeHandle: string | undefined;
  #activeAnchor: AnchorPoint | undefined;
  #anchorsOn: string | undefined;
  #guides: { from: Point; to: Point }[] = [];
  #handles: ResizeHandle[] = [];
  #fitted = false;
  #shownSnapshot: Store['state']['snapshot'];
  #frame = 0;
  #restTimer: ReturnType<typeof setTimeout> | undefined;
  #nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  /** The text box of a node. `id` is valid in `index`, and both move on with each new picture. */
  #editor:
    { box: HTMLTextAreaElement; index: SceneIndex; id: string; original: string } | undefined;
  #pendingEdit: string | undefined;
  #paperCenter = 0;
  readonly #cleanup: (() => void)[] = [];

  constructor(
    root: HTMLElement,
    readonly store: Store,
  ) {
    this.root = root;
    this.#svg.setAttribute('class', 'tz-scene');
    this.#svg.setAttribute('aria-hidden', 'true');
    this.#overlay.setAttribute('class', 'tz-overlay');
    this.#overlay.setAttribute('aria-hidden', 'true');
    root.append(this.#svg, this.#overlay);
    this.#layer = new SvgLayer(this.#svg);

    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      listener: (event: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => {
      root.addEventListener(type, listener, options);
      this.#cleanup.push(() => root.removeEventListener(type, listener, options));
    };
    on('pointerdown', (e) => this.#down(e));
    on('pointermove', (e) => this.#timed(() => this.#move(e)));
    on('pointerup', (e) => this.#up(e));
    on('pointercancel', () => this.cancel());
    on('pointerleave', () => {
      this.#pointer = undefined;
      if (!this.#drag) {
        this.#hover = undefined;
        this.#anchorsOn = undefined;
        this.schedule();
      }
    });
    on('dblclick', (e) => this.#doubleClick(e));
    on('wheel', (e) => this.#wheel(e), { passive: false });
    on('contextmenu', (e) => this.#contextMenu(e));
    on('dragover', (e) => this.#dragOver(e));
    on('drop', (e) => this.#drop(e));

    let size = { width: root.clientWidth, height: root.clientHeight };
    const resize = new ResizeObserver(() => {
      const next = { width: this.width, height: this.height };
      // Keep what is in the middle of the canvas there when a pane opens or closes.
      if (this.#fitted && next.width > 0 && size.width > 0) {
        const { tx, ty } = this.camera;
        this.#setCamera({
          ...this.camera,
          tx: tx + (next.width - size.width) / 2,
          ty: ty + (next.height - size.height) / 2,
        });
      }
      if (next.width > 0) size = next;
      if (!this.#fitted) this.#tryFit();
      this.schedule();
    });
    resize.observe(root);
    this.#cleanup.push(() => resize.disconnect());
    this.#cleanup.push(store.subscribe(() => this.#onStore()));
    store.viewCenter = () => toWorld(this.camera, { x: this.width / 2, y: this.height / 2 });
    store.flushPending = () => this.flush();
    this.#onStore();
  }

  dispose(): void {
    this.cancel();
    cancelAnimationFrame(this.#frame);
    for (const off of this.#cleanup) off();
    this.#svg.remove();
    this.#overlay.remove();
  }

  get width(): number {
    return this.root.clientWidth;
  }

  get height(): number {
    return this.root.clientHeight;
  }

  get #index(): SceneIndex | undefined {
    return this.store.index;
  }

  get editingText(): boolean {
    return this.#editor !== undefined;
  }

  get drawing(): boolean {
    return this.#pen.length > 0;
  }

  get busy(): boolean {
    return this.#drag !== undefined;
  }

  get activeHandle(): string | undefined {
    return this.#activeHandle;
  }

  // Store.

  #onStore(): void {
    const { snapshot, selection, tool } = this.store.state;
    const drag = this.#drag;
    if (drag && 'gesture' in drag && drag.gesture.cancelled) this.#endDrag();
    this.root.dataset.tool = tool;
    if (tool !== 'path' && this.#pen.length > 0) this.#finishPen(false);
    if (tool !== 'select' && tool !== 'connect') this.#hover = undefined;
    if (snapshot && snapshot !== this.#shownSnapshot) {
      // What appears in an empty picture, a starter figure above all, has to be seen whole.
      const wasEmpty = this.#shownSnapshot?.bounds.size === 0;
      this.#shownSnapshot = snapshot;
      if (this.#drag?.kind !== 'move') this.#layer.offset(undefined);
      this.#layer.update(snapshot.model);
      if (!this.#fitted) this.#tryFit();
      else if (wasEmpty && !this.#drag && !this.#inView()) this.fit();
      if (this.entered && !this.#index?.items.has(this.entered)) this.entered = undefined;
      if (!this.#drag) {
        this.#hover = undefined;
        this.#guides = [];
      }
      this.#followEditor();
    }
    if (
      this.#activeHandle &&
      !selection.some((id) => this.#activeHandle!.startsWith(`handle:${id}:`))
    )
      this.#activeHandle = undefined;
    if (
      this.#pendingEdit !== undefined &&
      selection.length === 1 &&
      selection[0] !== this.#pendingEdit
    ) {
      this.#pendingEdit = undefined;
    }
    this.schedule();
  }

  #tryFit(): void {
    if (!this.#index || this.width === 0) return;
    this.#fitted = true;
    this.fit();
  }

  // Camera.

  #inView(): boolean {
    const bounds = this.#index?.bounds;
    if (!bounds) return true;
    const low = toScreen(this.camera, { x: bounds.minX, y: bounds.maxY });
    const high = toScreen(this.camera, { x: bounds.maxX, y: bounds.minY });
    return low.x >= 0 && low.y >= 0 && high.x <= this.width && high.y <= this.height;
  }

  fit(selectionOnly = false): void {
    const index = this.#index;
    const bounds = selectionOnly ? index?.boundsOf(this.store.state.selection) : index?.bounds;
    this.#setCamera(fitCamera(bounds ?? null, this.width, this.height));
  }

  zoomBy(factor: number): void {
    this.#setCamera(zoomAt(this.camera, { x: this.width / 2, y: this.height / 2 }, factor));
  }

  zoomTo(percent: number): void {
    this.zoomBy(((percent / 100) * PX_PER_PT) / this.camera.scale);
  }

  setPaperWidth(widthPt: number | undefined, label: string): void {
    this.paperWidthPt = widthPt;
    this.paperLabel = label;
    const bounds = this.#index?.bounds;
    this.#paperCenter = bounds ? (bounds.minX + bounds.maxX) / 2 : 0;
    if (widthPt && bounds) {
      const wide = {
        ...bounds,
        minX: this.#paperCenter - widthPt / 2,
        maxX: this.#paperCenter + widthPt / 2,
      };
      this.#setCamera(fitCamera(unionBounds([bounds, wide]), this.width, this.height));
    }
    this.schedule();
  }

  #setCamera(camera: Camera): void {
    this.camera = camera;
    this.events.cameraChanged(camera);
    this.schedule();
  }

  // Coordinates.

  #screen(event: MouseEvent): Point {
    const box = this.root.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  #world(event: MouseEvent): Point {
    return toWorld(this.camera, this.#screen(event));
  }

  clientOf(world: Point): Point {
    const box = this.root.getBoundingClientRect();
    const p = toScreen(this.camera, world);
    return { x: p.x + box.left, y: p.y + box.top };
  }

  // Snapping.

  #snapContext(excluded: readonly string[]): SnapContext | undefined {
    const index = this.#index;
    const { settings } = this.store.state;
    if (!index || !settings.snap) return undefined;
    const { semantic } = index.snapshot;
    const min = toWorld(this.camera, { x: 0, y: this.height });
    const max = toWorld(this.camera, { x: this.width, y: 0 });
    return this.store.engine.buildSnapContext({
      sceneElements: semantic.scene.elements,
      selectedSourceIds: excluded,
      dependencies: semantic.dependencies,
      zoom: this.camera.scale,
      viewportWorld: { minX: min.x, minY: min.y, maxX: max.x, maxY: max.y } as never,
      settings: { grid: { enabled: settings.grid } },
    });
  }

  /** A pointer of a drawing tool, on the grid and on other elements. */
  #snapPoint(point: Point, event: MouseEvent, context = this.#snapContext([])): Point {
    if (!context) return point;
    const result = this.store.engine.snapToolPointer({
      context,
      pointer: wp(this.store, point),
      kind: 'line-end',
      modifiers: { ctrlOrMeta: event.ctrlKey || event.metaKey },
    });
    this.#guides = guideSegments(result);
    return result.snappedPoint ?? point;
  }

  // Anchors.

  #nodeAt(world: Point): string | undefined {
    const index = this.#index;
    if (!index) return undefined;
    // Arrows that end on a node lie over it, so only nodes count here.
    return index.hit(world, ANCHOR_PX / this.camera.scale, (item) => item.kind === 'node');
  }

  /** The end an arrow would get at this pointer: an anchor of a node, the node itself, or the snapped point. */
  #end(world: Point, event: MouseEvent, exclude?: string): End {
    const index = this.#index!;
    const bypass = event.ctrlKey || event.metaKey;
    this.#activeAnchor = undefined;
    this.#anchorsOn = undefined;
    if (!bypass) {
      const hit = this.#nodeAt(world);
      const node = hit === exclude ? undefined : hit;
      if (node) {
        const anchors = anchorsOf(index, node);
        const near = anchors
          .filter((a) => distance(a.at, world) * this.camera.scale <= ANCHOR_PX)
          .sort((a, b) => distance(a.at, world) - distance(b.at, world))[0];
        const chosen = near ?? anchors.find((a) => a.anchor === 'center');
        if (chosen) {
          this.#anchorsOn = node;
          this.#activeAnchor = chosen;
          this.#guides = [];
          return { at: chosen.at, node, anchor: chosen.anchor };
        }
      }
    }
    return { at: this.#snapPoint(world, event) };
  }

  // Pointer.

  #down(event: PointerEvent): void {
    if (event.button === 2) return;
    this.flush();
    this.#commitText();
    this.root.focus({ preventScroll: true });
    const screen = this.#screen(event);
    const world = toWorld(this.camera, screen);
    const { tool } = this.store.state;
    const capture = () => {
      try {
        this.root.setPointerCapture(event.pointerId);
      } catch {
        // A synthetic pointer cannot be captured; the drag works without it.
      }
    };
    if (event.button === 1 || this.spaceHeld || tool === 'pan') {
      event.preventDefault();
      this.#drag = { kind: 'pan', screen, camera: this.camera };
      this.root.dataset.panning = 'true';
      capture();
      return;
    }
    const index = this.#index;
    if (!index || event.button !== 0) return;
    capture();
    event.preventDefault();

    if (tool === 'select') this.#downSelect(event, index, screen, world);
    else if (!this.store.state.open?.editable) this.store.notify('This document cannot be edited.');
    else if (tool === 'rectangle' || tool === 'ellipse' || tool === 'text') {
      const start = this.#snapPoint(world, event);
      this.#drag = { kind: 'shape', tool, start, now: start, screen };
    } else if (tool === 'line' || tool === 'arrow' || tool === 'connect') {
      const from = this.#end(world, event);
      if (tool === 'connect' && !from.node) {
        this.store.notify('Start the connection on a node.');
        return;
      }
      this.#drag = { kind: 'line', arrow: tool !== 'line', from, to: from, screen };
    } else if (tool === 'freehand') this.#drag = { kind: 'freehand', points: [world] };
    else if (tool === 'path') {
      const at = this.#snapPoint(world, event);
      const first = this.#pen[0];
      if (
        first &&
        this.#pen.length > 1 &&
        distance(toScreen(this.camera, first.at), screen) <= HANDLE_PX
      ) {
        this.#finishPen(true);
        return;
      }
      const last = this.#pen.at(-1);
      // The second press of a double-click adds no point.
      if (!last || distance(toScreen(this.camera, last.at), screen) > DRAG_PX)
        this.#pen.push({ at });
      this.#drag = { kind: 'pen', index: this.#pen.length - 1 };
    }
    this.schedule();
  }

  #downSelect(event: PointerEvent, index: SceneIndex, screen: Point, world: Point): void {
    const additive = event.shiftKey;
    const selection = this.store.state.selection;
    const handle = this.#handleAt(screen);
    if (handle) {
      this.#startHandle(handle, world);
      return;
    }
    const leaf = index.hit(world, HIT_PX / this.camera.scale);
    if (this.entered && (!leaf || !index.ancestors(leaf).includes(this.entered)))
      this.entered = undefined;
    const target = leaf ? index.target(leaf, this.entered) : undefined;
    if (!target) {
      const group = selection.length > 1 ? index.boundsOf(selection) : null;
      const inside =
        group &&
        world.x >= group.minX &&
        world.x <= group.maxX &&
        world.y >= group.minY &&
        world.y <= group.maxY;
      if (inside && !additive) {
        this.#drag = { kind: 'press', screen, world, leaf: undefined, collapse: undefined };
        return;
      }
      if (!additive) this.store.select([]);
      this.#drag = {
        kind: 'marquee',
        start: world,
        now: world,
        base: additive ? [...selection] : [],
      };
      return;
    }
    this.#activeHandle = undefined;
    const selected = selection.includes(target);
    if (additive) {
      this.store.select([target], 'toggle');
      if (selected) return;
    } else if (!selected) this.store.select([target]);
    this.#drag = {
      kind: 'press',
      screen,
      world,
      leaf,
      // A click without a drag on one of several selected elements selects that one.
      collapse: selected && !additive && selection.length > 1 ? target : undefined,
    };
    this.schedule();
  }

  #move(event: PointerEvent): void {
    const screen = this.#screen(event);
    const world = toWorld(this.camera, screen);
    this.#pointer = screen;
    const drag = this.#drag;
    if (!drag) {
      this.#idle(event, screen, world);
      return;
    }
    if (drag.kind === 'pan') {
      this.#setCamera({
        ...drag.camera,
        tx: drag.camera.tx + screen.x - drag.screen.x,
        ty: drag.camera.ty + screen.y - drag.screen.y,
      });
    } else if (drag.kind === 'press') {
      if (distance(screen, drag.screen) > DRAG_PX) {
        this.#startMove(drag.world, false);
        if (this.#drag?.kind === 'move') this.#moveTo(world, event);
      }
    } else if (drag.kind === 'move') this.#moveTo(world, event);
    else if (drag.kind === 'edit') this.#editTo(drag, world, event);
    else if (drag.kind === 'marquee') {
      drag.now = world;
      const index = this.#index!;
      const inside = index.within(boundsFromCorners(drag.start, world), this.entered);
      this.store.select([...new Set([...drag.base, ...inside])]);
    } else if (drag.kind === 'shape') {
      let at = this.#snapPoint(world, event);
      if (event.shiftKey) {
        const side = Math.max(Math.abs(at.x - drag.start.x), Math.abs(at.y - drag.start.y));
        at = {
          x: drag.start.x + side * (Math.sign(at.x - drag.start.x) || 1),
          y: drag.start.y + side * (Math.sign(at.y - drag.start.y) || -1),
        };
      }
      drag.now = at;
    } else if (drag.kind === 'line') {
      drag.to = this.#end(world, event, drag.from.node);
      if (event.shiftKey && !drag.to.node) drag.to = { at: constrainAngle(drag.from.at, world) };
    } else if (drag.kind === 'freehand') drag.points.push(world);
    else {
      const point = this.#pen[drag.index];
      if (point && distance(toScreen(this.camera, point.at), screen) > DRAG_PX) {
        point.out = world;
        point.in = { x: 2 * point.at.x - world.x, y: 2 * point.at.y - world.y };
      }
    }
    this.schedule();
  }

  #idle(event: PointerEvent, screen: Point, world: Point): void {
    const index = this.#index;
    const { tool } = this.store.state;
    if (!index) return;
    let cursor = '';
    if (tool === 'select' && !this.spaceHeld) {
      const handle = this.#handleAt(screen);
      const leaf = handle ? undefined : index.hit(world, HIT_PX / this.camera.scale);
      this.#hover = leaf ? index.target(leaf, this.entered) : undefined;
      cursor = handle ? (handle.cursor ?? 'pointer') : leaf ? 'move' : '';
    } else if (tool === 'connect' || tool === 'arrow' || tool === 'line') {
      this.#end(world, event);
      this.#guides = [];
    }
    this.root.style.cursor = cursor;
    this.schedule();
  }

  #up(event: PointerEvent): void {
    const drag = this.#drag;
    if (!drag) return;
    const world = this.#world(event);
    const screen = this.#screen(event);
    delete this.root.dataset.panning;
    this.#guides = [];
    if (drag.kind === 'move') {
      this.#moveTo(world, event);
      this.#commitMove();
      return;
    }
    this.#drag = undefined;
    this.#activeAnchor = undefined;
    this.#anchorsOn = undefined;
    if (drag.kind === 'press') {
      if (drag.collapse) this.store.select([drag.collapse]);
    } else if (drag.kind === 'edit') this.#commitEdit(drag);
    else if (drag.kind === 'shape') {
      this.store.setTool('select');
      const dragged = distance(screen, drag.screen) > DRAG_PX * 2 && drag.tool !== 'text';
      let center = drag.start;
      let size: { width: number; height: number } | undefined;
      if (dragged) {
        const area = boundsFromCorners(drag.start, drag.now);
        const width = area.maxX - area.minX;
        const height = area.maxY - area.minY;
        if (event.altKey) size = { width: 2 * width, height: 2 * height };
        else {
          size = { width, height };
          center = { x: (area.minX + area.maxX) / 2, y: (area.minY + area.maxY) / 2 };
        }
      }
      void addShape(this.store, drag.tool, center, size).then((done) => {
        if (done && drag.tool === 'text') this.editText(this.store.state.selection[0], true);
      });
    } else if (drag.kind === 'line') {
      const to = drag.to;
      if (distance(screen, drag.screen) > DRAG_PX * 2 && to !== drag.from) {
        this.store.setTool('select');
        void addArrow(this.store, drag.from, to, drag.arrow);
      }
    } else if (drag.kind === 'freehand') {
      const points = simplify(drag.points, 1.5 / this.camera.scale);
      if (points.length > 1)
        void addPath(this.store, points[0]!, smooth(points), false, 'Draw freehand');
    }
    this.schedule();
  }

  cancel(): void {
    clearTimeout(this.#restTimer);
    clearTimeout(this.#nudgeTimer);
    const drag = this.#drag;
    this.#drag = undefined;
    this.#guides = [];
    this.#activeAnchor = undefined;
    this.#anchorsOn = undefined;
    delete this.root.dataset.panning;
    if (drag && 'gesture' in drag) {
      this.#layer.offset(undefined);
      drag.gesture.cancel();
    }
    this.schedule();
  }

  /** Escape: the innermost thing that is going on. */
  escape(): void {
    if (this.#drag) this.cancel();
    else if (this.#pen.length > 0) this.#finishPen(false);
    else if (this.store.state.tool !== 'select') this.store.setTool('select');
    else if (this.entered) {
      const group = this.entered;
      this.entered = this.#index?.items.get(group)?.parent;
      this.store.select([group]);
    } else this.store.select([]);
    this.schedule();
  }

  #endDrag(): void {
    clearTimeout(this.#restTimer);
    clearTimeout(this.#nudgeTimer);
    this.#drag = undefined;
    this.#guides = [];
    this.#layer.offset(undefined);
  }

  // Moving.

  #startMove(start: Point, keyboard: boolean): void {
    const index = this.#index;
    const ids = [...this.store.state.selection];
    const bounds = index?.boundsOf(ids);
    if (!index || !bounds || ids.length === 0) return;
    const gesture = this.store.beginGesture();
    if (!gesture) return;
    const probe = gesture.apply(this.#moveAction(ids, { x: 10, y: 10 }, keyboard, gesture.index));
    if (!probe.ok) {
      gesture.cancel();
      this.#drag = undefined;
      this.store.notify(probe.reason);
      return;
    }
    if (probe.note) this.store.notify(probe.note);
    this.#drag = {
      kind: 'move',
      gesture,
      ids,
      bounds,
      start,
      delta: { x: 0, y: 0 },
      baked: { x: 0, y: 0 },
      requested: undefined,
      inFlight: false,
      snap: keyboard ? undefined : this.#snapContext([...index.withDescendants(ids)]),
      targets: undefined,
      keyboard,
    };
  }

  /** A dragged label slides along its path. With the arrow keys it has to go exactly where asked. */
  #moveAction(ids: string[], delta: Point, keyboard: boolean, index: SceneIndex): EditAction {
    const attached = !keyboard && ids.length === 1 && index.items.get(ids[0]!)?.kind === 'attached';
    const handle = attached ? index.handles.get(ids[0]!)?.[0] : undefined;
    if (handle) {
      const to = { x: handle.world.x + delta.x, y: handle.world.y + delta.y };
      return { kind: 'moveHandle', handleId: handle.id, newWorld: wp(this.store, to) };
    }
    return { kind: 'moveElements', elementIds: ids, delta: wp(this.store, delta) };
  }

  #moveTo(world: Point, event: MouseEvent): void {
    const drag = this.#drag;
    if (drag?.kind !== 'move') return;
    let delta = { x: world.x - drag.start.x, y: world.y - drag.start.y };
    const axis = event.shiftKey ? (Math.abs(delta.x) > Math.abs(delta.y) ? 'x' : 'y') : null;
    if (axis === 'x') delta.y = 0;
    if (axis === 'y') delta.x = 0;
    this.#guides = [];
    if (drag.snap) {
      const b = drag.bounds;
      const corner = (x: number, y: number) => ({
        ...wp(this.store, { x, y }),
        role: 'corner' as const,
      });
      const result = this.store.engine.snapSelectionTranslation({
        context: drag.snap,
        ...(drag.targets ? { previousTargets: drag.targets } : {}),
        selection: {
          bounds: b as never,
          snapPoints: [
            corner(b.minX, b.minY),
            corner(b.minX, b.maxY),
            corner(b.maxX, b.minY),
            corner(b.maxX, b.maxY),
            {
              ...wp(this.store, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }),
              role: 'center',
            },
          ],
        },
        rawDelta: wp(this.store, delta),
        enabledAxis: axis,
        modifiers: { ctrlOrMeta: event.ctrlKey || event.metaKey },
      });
      delta = result.snappedDelta ?? delta;
      drag.targets = result.targets;
      this.#guides = guideSegments(result);
    }
    this.#setDelta(drag, delta);
  }

  #setDelta(drag: MoveState, delta: Point): void {
    drag.delta = delta;
    this.#shift(drag);
    clearTimeout(this.#restTimer);
    if (this.store.renderMs <= LIVE_RENDER_MS) this.#reflow(drag);
    else this.#restTimer = setTimeout(() => this.#reflow(drag), REST_MS);
    this.schedule();
  }

  #movingIds(drag: MoveState): Set<string> {
    const ids = drag.ids.flatMap((id) => drag.gesture.map(id) ?? []);
    return this.#index?.withDescendants(ids) ?? new Set(ids);
  }

  #shift(drag: MoveState): void {
    const dx = drag.delta.x - drag.baked.x;
    const dy = drag.delta.y - drag.baked.y;
    this.#layer.offset(dx || dy ? { ids: this.#movingIds(drag), dx, dy: -dy } : undefined);
  }

  /** Renders the picture as it would be, so that attached arrows follow. One render at a time. */
  #reflow(drag: MoveState): void {
    if (this.#drag !== drag || drag.inFlight) return;
    const delta = drag.delta;
    if (drag.requested && distance(drag.requested, delta) < 1e-6) return;
    const outcome = drag.gesture.apply(
      this.#moveAction(drag.ids, delta, drag.keyboard, drag.gesture.index),
      0.5 / this.camera.scale,
    );
    if (!outcome.ok) return;
    drag.requested = delta;
    drag.inFlight = true;
    drag.gesture.show(outcome.source, () => {
      drag.inFlight = false;
      if (this.#drag !== drag) return;
      drag.baked = delta;
      this.#shift(drag);
      if (this.store.renderMs <= LIVE_RENDER_MS) queueMicrotask(() => this.#reflow(drag));
    });
  }

  #commitMove(): void {
    const drag = this.#drag;
    if (drag?.kind !== 'move') return;
    clearTimeout(this.#restTimer);
    clearTimeout(this.#nudgeTimer);
    this.#drag = undefined;
    this.#guides = [];
    const { delta, ids, gesture } = drag;
    if (Math.hypot(delta.x, delta.y) < 1e-6) {
      this.#layer.offset(undefined);
      gesture.cancel();
      this.schedule();
      return;
    }
    const action = this.#moveAction(ids, delta, drag.keyboard, gesture.index);
    const tolerance = 0.5 / this.camera.scale;
    void gesture
      .commit('Move', (map) => this.store.applyMapped(action, map, tolerance))
      .then((done) => {
        if (!done) this.#layer.offset(undefined);
      });
    this.schedule();
  }

  /** Arrow keys: presses in quick succession become one undo step. */
  nudge(dx: number, dy: number): void {
    if (this.#drag && !(this.#drag.kind === 'move' && this.#drag.keyboard)) return;
    if (!this.#drag) this.#startMove({ x: 0, y: 0 }, true);
    const drag = this.#drag as Drag | undefined;
    if (drag?.kind !== 'move') return;
    this.#setDelta(drag, { x: drag.delta.x + dx, y: drag.delta.y + dy });
    clearTimeout(this.#nudgeTimer);
    this.#nudgeTimer = setTimeout(() => this.flush(), NUDGE_COMMIT_MS);
  }

  flush(): void {
    if (this.#drag?.kind === 'move' && this.#drag.keyboard) this.#commitMove();
  }

  // Resizing, rotating and dragging points.

  #handleAt(screen: Point): ResizeHandle | undefined {
    return [...this.#handles]
      .reverse()
      .find((h) => distance(toScreen(this.camera, h.at), screen) <= HANDLE_PX);
  }

  #computeHandles(): { handles: ResizeHandle[]; stems: [Point, Point][] } {
    const index = this.#index;
    const { selection, tool, open } = this.store.state;
    const none = { handles: [], stems: [] as [Point, Point][] };
    const id = selection[0];
    if (!index || selection.length !== 1 || !id || tool !== 'select' || !open?.editable)
      return none;
    const item = index.items.get(id);
    if (!item?.bounds) return none;
    const handles: ResizeHandle[] = [];
    const stems: [Point, Point][] = [];
    const shape = index.isShape(id);
    if (shape) {
      const b = item.bounds;
      const mx = (b.minX + b.maxX) / 2;
      const my = (b.minY + b.maxY) / 2;
      const roles: [ResizeRole, number, number, string][] = [
        ['top-left', b.minX, b.maxY, 'nwse-resize'],
        ['top', mx, b.maxY, 'ns-resize'],
        ['top-right', b.maxX, b.maxY, 'nesw-resize'],
        ['right', b.maxX, my, 'ew-resize'],
        ['bottom-right', b.maxX, b.minY, 'nwse-resize'],
        ['bottom', mx, b.minY, 'ns-resize'],
        ['bottom-left', b.minX, b.minY, 'nesw-resize'],
        ['left', b.minX, my, 'ew-resize'],
      ];
      const small =
        (b.maxX - b.minX) * this.camera.scale < 28 || (b.maxY - b.minY) * this.camera.scale < 28;
      for (const [role, x, y, cursor] of roles) {
        if (small && !role.includes('-')) continue;
        handles.push({ shape: 'box', at: { x, y }, role, cursor });
      }
      handles.push({
        shape: 'rotate',
        at: { x: mx, y: b.maxY + 22 / this.camera.scale },
        cursor: 'grab',
      });
      stems.push([
        { x: mx, y: b.maxY },
        { x: mx, y: b.maxY + 22 / this.camera.scale },
      ]);
    } else if (item.kind !== 'node' && item.kind !== 'scope') {
      const all = index.handles.get(id) ?? [];
      let previous: EditHandle | undefined;
      for (const edit of all) {
        if (edit.handleType === 'node-positioning') continue;
        const control = edit.kind === 'path-control' || edit.kind === 'path-bend';
        handles.push({
          shape: control ? 'control' : 'point',
          at: edit.world,
          edit,
          active: edit.id === this.#activeHandle,
        });
        if (control && previous && previous.kind === 'path-point')
          stems.push([previous.world, edit.world]);
        if (!control && previous?.kind === 'path-control') stems.push([previous.world, edit.world]);
        previous = edit;
      }
    }
    return { handles, stems };
  }

  #startHandle(handle: ResizeHandle, world: Point): void {
    const index = this.#index!;
    const id = this.store.state.selection[0]!;
    const bounds = index.items.get(id)?.bounds;
    const gesture = bounds ? this.store.beginGesture() : undefined;
    if (!bounds || !gesture) return;
    const center = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
    const what = handle.role ? 'resize' : handle.shape === 'rotate' ? 'rotate' : 'handle';
    this.#activeHandle = handle.edit?.id;
    this.#drag = {
      kind: 'edit',
      what,
      gesture,
      id,
      label: what === 'resize' ? 'Resize' : what === 'rotate' ? 'Rotate' : 'Move point',
      action: undefined,
      ...(handle.role ? { role: handle.role } : {}),
      ...(handle.edit ? { handle: handle.edit } : {}),
      bounds,
      snap: what === 'rotate' ? undefined : this.#snapContext([id]),
      startAngle: Math.atan2(world.y - center.y, world.x - center.x),
      baseAngle: index.rotation(id),
    };
    this.schedule();
  }

  #editTo(drag: EditDrag, world: Point, event: MouseEvent): void {
    const index = this.#index!;
    const bypass = event.ctrlKey || event.metaKey;
    this.#guides = [];
    this.#activeAnchor = undefined;
    this.#anchorsOn = undefined;
    let action: EditAction;
    if (drag.what === 'rotate') {
      const center = {
        x: (drag.bounds.minX + drag.bounds.maxX) / 2,
        y: (drag.bounds.minY + drag.bounds.maxY) / 2,
      };
      const turned = Math.atan2(world.y - center.y, world.x - center.x) - drag.startAngle;
      let angle = drag.baseAngle + (turned * 180) / Math.PI;
      if (event.shiftKey) angle = Math.round(angle / 15) * 15;
      else if (!bypass && Math.abs(angle - Math.round(angle / 90) * 90) < 4)
        angle = Math.round(angle / 90) * 90;
      angle = ((((Math.round(angle) + 180) % 360) + 360) % 360) - 180;
      const isNode = drag.gesture.index.items.get(drag.id)?.kind === 'node';
      action = {
        kind: 'rotateElement',
        elementId: drag.id,
        angleDeg: angle,
        mode: isNode ? 'property' : 'center-pivot',
      };
    } else {
      let to = world;
      if (drag.snap) {
        const result = this.store.engine.snapHandlePosition({
          context: drag.snap,
          point: { ...wp(this.store, world), role: 'corner' },
          sourceId: drag.id,
          modifiers: { ctrlOrMeta: bypass },
        });
        to = result.snappedPoint ?? world;
        this.#guides = guideSegments(result);
      }
      if (drag.what === 'resize') {
        action = {
          kind: 'resizeElement',
          elementId: drag.id,
          role: drag.role!,
          newWorld: wp(this.store, to),
          preserveAspect: event.shiftKey,
          referenceBounds: drag.bounds as never,
        };
      } else {
        const handle = drag.handle!;
        let anchor: AnchorPoint | undefined;
        if (handle.kind === 'path-point' && !bypass) {
          const node = this.#nodeAt(world);
          if (node && node !== drag.id && index.items.get(node)?.name) {
            const anchors = anchorsOf(index, node);
            anchor =
              anchors.find((a) => distance(a.at, world) * this.camera.scale <= ANCHOR_PX) ??
              anchors.find((a) => a.anchor === 'center');
            this.#anchorsOn = node;
            this.#activeAnchor = anchor;
          }
        }
        const nodeName = anchor && index.items.get(anchor.node)!.name!;
        action =
          anchor && nodeName
            ? { kind: 'connectHandle', handleId: handle.id, nodeName, anchor: anchor.anchor }
            : { kind: 'moveHandle', handleId: handle.id, newWorld: wp(this.store, to) };
      }
    }
    const outcome = drag.gesture.apply(action, 0.5 / this.camera.scale);
    if (outcome.ok) {
      drag.action = action;
      drag.gesture.show(outcome.source);
    } else this.store.notify(outcome.reason);
  }

  #commitEdit(drag: EditDrag): void {
    const action = drag.action;
    if (!action) {
      drag.gesture.cancel();
      return;
    }
    const tolerance = 0.5 / this.camera.scale;
    void drag.gesture.commit(drag.label, (map) => this.store.applyMapped(action, map, tolerance));
  }

  // The pen.

  #finishPen(closed: boolean): void {
    const points = this.#pen;
    this.#pen = [];
    this.#guides = [];
    if (points.length > 1) {
      const segments: Segment[] = [];
      const join = (from: PenPoint, to: PenPoint): Segment =>
        from.out || to.in
          ? { to: to.at, control1: from.out ?? from.at, control2: to.in ?? to.at }
          : { to: to.at };
      for (let i = 1; i < points.length; i++) segments.push(join(points[i - 1]!, points[i]!));
      const curvedClose = closed && (points.at(-1)!.out || points[0]!.in);
      if (curvedClose) segments.push(join(points.at(-1)!, points[0]!));
      if (this.store.state.tool === 'path') this.store.setTool('select');
      void addPath(this.store, points[0]!.at, segments, closed);
    }
    this.schedule();
  }

  finishPath(): boolean {
    if (this.#pen.length === 0) return false;
    this.#finishPen(false);
    return true;
  }

  // Text.

  editText(id: string | undefined, selectAll = false): void {
    const index = this.#index;
    const found = id && index?.nodeText(id);
    if (!index || !id || !found || !found.bounds || !this.store.state.open?.editable) return;
    this.#closeEditor();
    const box = document.createElement('textarea');
    box.className = 'tz-text-editor';
    box.value = found.text;
    box.spellcheck = false;
    box.setAttribute('aria-label', 'Text of the node, as TeX');
    box.rows = 1;
    this.root.append(box);
    this.#editor = { box, index, id, original: found.text };
    box.addEventListener('input', () => this.#placeEditor());
    box.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        this.#closeEditor();
        this.root.focus();
      } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.#commitText();
        this.root.focus();
      }
    });
    box.addEventListener('blur', () => this.#commitText());
    for (const type of ['pointerdown', 'pointerup', 'dblclick', 'contextmenu', 'wheel'] as const) {
      box.addEventListener(type, (event) => event.stopPropagation());
    }
    this.#placeEditor();
    box.focus();
    if (selectAll) box.select();
    else box.setSelectionRange(box.value.length, box.value.length);
  }

  /** Ids are positions: find the node of the text box again, or close the box when it is gone. */
  #followEditor(): void {
    const editor = this.#editor;
    const index = this.#index;
    if (!editor || !index) return;
    const id = remapId(editor.index, index, editor.id);
    if (id === undefined || index.nodeText(id)?.text !== editor.original) {
      this.#closeEditor();
      this.store.notify('The node changed in the source, so its text box was closed.');
      return;
    }
    editor.index = index;
    editor.id = id;
  }

  #placeEditor(): void {
    const editor = this.#editor;
    const bounds = editor && this.#index?.items.get(editor.id)?.bounds;
    if (!editor || !bounds) return;
    const { box } = editor;
    const lines = box.value.split('\n');
    const longest = Math.max(...lines.map((l) => l.length), 4);
    const width = Math.max(
      150,
      Math.min(420, longest * 8 + 24),
      (bounds.maxX - bounds.minX) * this.camera.scale,
    );
    const at = toScreen(this.camera, {
      x: (bounds.minX + bounds.maxX) / 2,
      y: (bounds.minY + bounds.maxY) / 2,
    });
    box.rows = lines.length;
    box.style.width = `${width}px`;
    box.style.left = `${Math.max(4, Math.min(this.width - width - 4, at.x - width / 2))}px`;
    box.style.top = `${at.y - (lines.length * 18 + 10) / 2}px`;
  }

  #commitText(): void {
    const editor = this.#editor;
    if (!editor) return;
    const text = editor.box.value;
    this.#closeEditor();
    if (text !== editor.original)
      void this.store.run({ kind: 'updateNodeText', elementId: editor.id, text }, 'Edit text');
  }

  #closeEditor(): void {
    const editor = this.#editor;
    if (!editor) return;
    this.#editor = undefined;
    editor.box.remove();
  }

  #doubleClick(event: MouseEvent): void {
    const index = this.#index;
    const { tool } = this.store.state;
    if (tool === 'path') {
      this.finishPath();
      return;
    }
    if (!index || tool !== 'select') return;
    const leaf = index.hit(this.#world(event), HIT_PX / this.camera.scale);
    if (!leaf) return;
    const target = index.target(leaf, this.entered);
    if (target !== leaf) {
      this.entered = target;
      this.store.select([index.target(leaf, target)]);
    } else this.editText(leaf);
  }

  // Wheel, menu, drop.

  #wheel(event: WheelEvent): void {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1;
    let dx = event.deltaX * unit;
    let dy = event.deltaY * unit;
    if (event.ctrlKey || event.metaKey) {
      const factor = Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.01);
      this.#setCamera(zoomAt(this.camera, this.#screen(event), factor));
    } else {
      if (event.shiftKey && dx === 0) [dx, dy] = [dy, 0];
      this.#setCamera({ ...this.camera, tx: this.camera.tx - dx, ty: this.camera.ty - dy });
    }
    this.#placeEditor();
  }

  #contextMenu(event: MouseEvent): void {
    event.preventDefault();
    this.flush();
    const index = this.#index;
    if (!index) return;
    if (this.#pen.length > 0) {
      this.#finishPen(false);
      return;
    }
    const leaf = index.hit(this.#world(event), HIT_PX / this.camera.scale);
    if (leaf) {
      const target = index.target(leaf, this.entered);
      if (!this.store.state.selection.includes(target)) this.store.select([target]);
    } else this.store.select([]);
    this.#pointer = this.#screen(event);
    this.events.contextMenu({ x: event.clientX, y: event.clientY });
  }

  /** Where the pointer is, in world coordinates. */
  get pointerWorld(): Point | undefined {
    return this.#pointer && toWorld(this.camera, this.#pointer);
  }

  #dragOver(event: DragEvent): void {
    const types = event.dataTransfer?.types ?? [];
    if (
      types.includes('Files') ||
      types.includes('text/uri-list') ||
      types.includes(BLOCK_DRAG_TYPE)
    ) {
      event.preventDefault();
      event.dataTransfer!.dropEffect = 'copy';
    }
  }

  #drop(event: DragEvent): void {
    const data = event.dataTransfer;
    if (!data) return;
    const at = wp(this.store, this.#world(event));
    const block = data.getData(BLOCK_DRAG_TYPE);
    if (block) {
      event.preventDefault();
      void dropBlock(this.store, block, at);
    } else if (data.files.length > 0) {
      event.preventDefault();
      void this.store.insertImages([...data.files], at);
    } else {
      // The editor's file list gives URIs and no file contents, so the host reads them.
      const uris = data
        .getData('text/uri-list')
        .split(/\r?\n/)
        .filter((line) => line && !line.startsWith('#'));
      if (uris.length === 0) return;
      event.preventDefault();
      void this.store.dropUris(uris, at);
    }
  }

  // Painting.

  schedule(): void {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      this.#timed(() => this.paint());
    });
  }

  /** Time spent per frame is recorded when the page has asked for it (the dev harness does). */
  #timed(work: () => void): void {
    const log = (window as { __tikzFrameLog?: number[] }).__tikzFrameLog;
    if (!log) return work();
    const start = performance.now();
    work();
    log.push(performance.now() - start);
  }

  paint(): void {
    const { camera } = this;
    const state = this.store.state;
    const snapshot = state.snapshot;
    this.#paintGrid();
    if (!snapshot) {
      this.#overlay.innerHTML = '';
      return;
    }
    // The engine's SVG has y down with its own origin: `svg y = 2 * viewBox.y + height - world y`.
    const flip = 2 * snapshot.model.viewBox.y + snapshot.model.viewBox.height;
    this.#layer.content.setAttribute(
      'transform',
      `translate(${camera.tx} ${camera.ty - flip * camera.scale}) scale(${camera.scale})`,
    );

    const index = this.#index!;
    const drag = this.#drag;
    const offset =
      drag?.kind === 'move'
        ? { x: drag.delta.x - drag.baked.x, y: drag.delta.y - drag.baked.y }
        : { x: 0, y: 0 };
    const selected = state.selection.flatMap((id) => {
      const bounds = index.items.get(id)?.bounds;
      return bounds ? [shiftBounds(bounds, offset)] : [];
    });
    const { handles, stems } =
      drag && drag.kind !== 'edit' && drag.kind !== 'press'
        ? { handles: [], stems: [] as [Point, Point][] }
        : this.#computeHandles();
    this.#handles = handles;
    const hover =
      !drag && this.#hover && !state.selection.includes(this.#hover)
        ? (index.items.get(this.#hover)?.bounds ?? undefined)
        : undefined;
    const anchorsOn = this.#anchorsOn;
    const anchors = anchorsOn
      ? anchorsOf(index, anchorsOn)
          .filter(
            (a) =>
              ['center', 'north', 'south', 'east', 'west'].includes(a.anchor) ||
              a.anchor === this.#activeAnchor?.anchor,
          )
          .map((a) => ({ at: a.at, active: a.anchor === this.#activeAnchor?.anchor }))
      : [];

    this.#overlay.innerHTML = overlayMarkup(
      {
        camera,
        selected,
        group: selected.length > 1 ? (unionBounds(selected) ?? undefined) : undefined,
        hover,
        handles,
        stems,
        anchors,
        guides: this.#guides,
        marquee: drag?.kind === 'marquee' ? boundsFromCorners(drag.start, drag.now) : undefined,
        draft: this.#draft(),
        paper: this.paperWidthPt
          ? {
              left: this.#paperCenter - this.paperWidthPt / 2,
              right: this.#paperCenter + this.paperWidthPt / 2,
              label: this.paperLabel,
            }
          : undefined,
        tag: this.#tag(),
      },
      this.width,
      this.height,
    );
    this.#placeEditor();
  }

  #draft(): Draft | undefined {
    const drag = this.#drag;
    if (drag?.kind === 'shape' && drag.tool !== 'text') {
      return {
        kind: drag.tool === 'ellipse' ? 'ellipse' : 'rect',
        area: boundsFromCorners(drag.start, drag.now),
      };
    }
    if (drag?.kind === 'line')
      return { kind: 'line', from: drag.from.at, to: drag.to.at, arrow: drag.arrow };
    if (drag?.kind === 'freehand') return { kind: 'polyline', points: drag.points };
    const first = this.#pen[0];
    if (!first) return undefined;
    const segments = this.#pen.slice(1).map((p, i) => {
      const from = this.#pen[i]!;
      return from.out || p.in
        ? { to: p.at, control1: from.out ?? from.at, control2: p.in ?? p.at }
        : { to: p.at };
    });
    if (!this.#drag && this.#pointer) {
      const last = this.#pen.at(-1)!;
      const to = toWorld(this.camera, this.#pointer);
      segments.push(last.out ? { to, control1: last.out, control2: to } : { to });
    }
    return { kind: 'path', start: first.at, segments, nodes: this.#pen.map((p) => p.at) };
  }

  #tag(): { at: Point; text: string } | undefined {
    const drag = this.#drag;
    const at = this.#pointer && toWorld(this.camera, this.#pointer);
    if (!drag || !at) return undefined;
    const cm = (v: number) => (v / PT_PER_CM).toFixed(2);
    if (drag.kind === 'move') return { at, text: `${cm(drag.delta.x)}, ${cm(drag.delta.y)} cm` };
    if (drag.kind === 'shape' && drag.tool !== 'text') {
      return {
        at,
        text: `${cm(Math.abs(drag.now.x - drag.start.x))} x ${cm(Math.abs(drag.now.y - drag.start.y))} cm`,
      };
    }
    if (drag.kind === 'edit' && drag.action?.kind === 'rotateElement')
      return { at, text: `${drag.action.angleDeg}°` };
    if (drag.kind === 'edit' && drag.what === 'resize') {
      const b = this.#index?.items.get(this.store.state.selection[0] ?? '')?.bounds;
      if (b) return { at, text: `${cm(b.maxX - b.minX)} x ${cm(b.maxY - b.minY)} cm` };
    }
    return undefined;
  }

  #paintGrid(): void {
    const { style } = this.root;
    if (!this.store.state.settings.grid) {
      style.backgroundImage = 'none';
      return;
    }
    const minor = gridStepPt(this.camera.scale) * this.camera.scale;
    const major = minor * 5;
    const line = (color: string, angle: number) =>
      `linear-gradient(${angle}deg, var(${color}) 1px, transparent 1px)`;
    style.backgroundImage = [
      line('--tz-grid-major', 90),
      line('--tz-grid-major', 180),
      line('--tz-grid-minor', 90),
      line('--tz-grid-minor', 180),
    ].join(',');
    const { tx, ty } = this.camera;
    style.backgroundSize = [major, major, minor, minor].map((s) => `${s}px ${s}px`).join(',');
    const at = `${tx - 0.5}px ${ty - 0.5}px`;
    style.backgroundPosition = [at, at, at, at].join(',');
  }

  get tool(): Tool {
    return this.store.state.tool;
  }
}

function guideSegments(result: SnapResult): { from: Point; to: Point }[] {
  const out: { from: Point; to: Point }[] = [];
  for (const line of result.lines) {
    if (line.type === 'points') {
      const first = line.points[0];
      const last = line.points.at(-1);
      if (first && last) out.push({ from: first, to: last });
    } else if (line.type === 'gap') {
      for (const [from, to] of line.segments) out.push({ from, to });
    } else out.push({ from: line.from, to: line.to });
  }
  return out;
}
