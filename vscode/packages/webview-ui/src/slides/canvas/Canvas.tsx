import type { Ref } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { openEditor } from '../commands';
import type { Box } from '../engine';
import { showsOn } from '../engine';
import type { Corner } from '../model/geometry';
import type { Store } from '../store';
import { TextEditor } from '../text/TextEditor';
import { pageOf } from '../views';
import type { CanvasController } from './controller';
import { keepsRatio } from './controller';
import { DraftSlide } from './Draft';
import { PageCanvas } from './PageCanvas';

/** CSS pixels per cm at 100 percent. */
export const PX_PER_CM = 96 / 2.54;
const EDGE = 28;

export interface Zoom {
  /** `undefined` fits the slide into the room there is. */
  percent: number | undefined;
}

const HANDLES: Record<Corner, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};
const CORNERS: Corner[] = ['nw', 'ne', 'se', 'sw', 'e', 'w'];
const SIDES: Corner[] = ['e', 'w'];

export function Canvas(props: {
  store: Store;
  canvas: CanvasController;
  zoom: Zoom;
  onScale: (percent: number) => void;
  onMenu: (at: { x: number; y: number }) => void;
}) {
  const { store, canvas, zoom } = props;
  const scroll = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [, redraw] = useState(0);
  const { text, slide: index, step, selection, editing } = store.state;
  const slide = store.slide;
  const deck = text?.deck;

  useEffect(() => canvas.subscribe(() => redraw((n) => n + 1)), [canvas]);
  useLayoutEffect(() => {
    const element = scroll.current!;
    canvas.root = element;
    canvas.page = page.current!;
    const read = () => setRoom({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(read);
    observer.observe(element);
    read();
    return () => observer.disconnect();
  }, [canvas]);
  const shown = useRef<{ index: number; bitmap: HTMLCanvasElement }>(undefined);
  useLayoutEffect(() => {
    canvas.forget();
    // A page that was kept is drawn before this runs.
    if (shown.current?.index === index)
      canvas.settled(shown.current.bitmap, store.views.isCurrent(index));
  }, [canvas, index]);

  const widthCm = deck?.widthCm ?? 16;
  const heightCm = deck?.heightCm ?? 9;
  const fit = Math.max(
    8,
    Math.min((room.width - 2 * EDGE) / widthCm, (room.height - 2 * EDGE) / heightCm),
  );
  const scale = zoom.percent === undefined ? fit : (zoom.percent / 100) * PX_PER_CM;
  canvas.scale = scale;
  const percent = Math.round((scale / PX_PER_CM) * 100);
  const { onScale } = props;
  useEffect(() => onScale(percent), [percent, onScale]);

  const width = widthCm * scale;
  const height = heightCm * scale;
  const scene = store.scene();
  const view = scene.view;
  const compiled = view && pageOf(view, step);
  const key = view && compiled ? `${view.pdf.id}/${compiled.page}` : '';
  const drawn = useRef('');
  // Undo may lead back to the page that is there already, so nothing is drawn again.
  useEffect(() => {
    if (scene.current && key && drawn.current === key && canvas.bitmap)
      canvas.settled(canvas.bitmap, true);
  }, [scene.current, key, canvas]);

  return (
    <div
      ref={scroll}
      class="sl-canvas"
      data-tool={canvas.tool ? 'draw' : undefined}
      tabIndex={0}
      role="application"
      aria-label="Slide canvas. Tab goes through the elements, arrow keys move them, Enter edits text."
      onPointerDown={(event) => {
        if (event.target instanceof Element && event.target.closest('.sl-field, .sl-popup')) return;
        scroll.current!.focus({ preventScroll: true });
        canvas.down(event);
      }}
      onPointerMove={(event) => canvas.move(event)}
      onPointerUp={(event) => canvas.up(event)}
      onPointerCancel={() => canvas.escape()}
      onPointerLeave={() => {
        canvas.hover = undefined;
        canvas.changed();
      }}
      onDblClick={(event) => {
        if (event.target instanceof Element && event.target.closest('.sl-field, .sl-popup')) return;
        const id = canvas.hit(canvas.at(event));
        if (id) openEditor(store, canvas, id, { x: event.clientX, y: event.clientY });
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        const id = canvas.hit(canvas.at(event));
        if (id && !selection.includes(id)) store.select([id]);
        else if (!id) store.select([]);
        props.onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div
        class="sl-canvas__room"
        style={{
          width: `${Math.max(room.width, width + 2 * EDGE)}px`,
          height: `${Math.max(room.height, height + 2 * EDGE)}px`,
        }}
      >
        <div ref={page} class="sl-page" style={{ width: `${width}px`, height: `${height}px` }}>
          {view && compiled ? (
            <PageCanvas
              key={index}
              bitmaps={store.bitmaps}
              pdf={view.pdf}
              page={compiled.page}
              width={width}
              priority={0}
              onDrawn={(bitmap) => {
                drawn.current = key;
                shown.current = { index, bitmap };
                canvas.settled(bitmap, store.views.isCurrent(index));
              }}
            />
          ) : slide ? (
            <DraftSlide store={store} index={index} width={width} />
          ) : null}
          {slide ? <Ghosts canvas={canvas} scale={scale} /> : null}
          {canvas.held && !editing ? <Held node={canvas.held} /> : null}
          {slide ? <Overlay store={store} canvas={canvas} width={width} height={height} /> : null}
          {editing && slide ? (
            <TextEditor
              key={editing.id}
              store={store}
              canvas={canvas}
              editing={editing}
              scale={scale}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Held(props: { node: HTMLElement }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => ref.current!.replaceChildren(props.node), [props.node]);
  return <div ref={ref} class="sl-held" aria-hidden="true" />;
}

function Ghosts(props: { canvas: CanvasController; scale: number }) {
  const { canvas, scale } = props;
  const place = (box: Box) => ({
    left: `${box.x * scale}px`,
    top: `${box.y * scale}px`,
    width: `${box.width * scale}px`,
    height: `${box.height * scale}px`,
  });
  return (
    <div class="sl-ghosts" aria-hidden="true">
      {canvas.ghosts.map((ghost, i) =>
        ghost.cutout?.color ? (
          <div key={i} style={{ ...place(ghost.hole), background: ghost.cutout.color }} />
        ) : null,
      )}
      {canvas.ghosts.map((ghost, i) =>
        ghost.cutout ? (
          <canvas
            key={i}
            ref={copyInto(ghost.cutout.canvas)}
            style={{ ...place(ghost.at), opacity: ghost.cutout.color ? 1 : 0.8 }}
          />
        ) : null,
      )}
    </div>
  );
}

const copies = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
const copyInto =
  (source: HTMLCanvasElement): Ref<HTMLCanvasElement> =>
  (element: HTMLCanvasElement | null) => {
    if (!element || copies.get(element) === source) return;
    copies.set(element, source);
    element.width = source.width;
    element.height = source.height;
    element.getContext('2d')?.drawImage(source, 0, 0);
  };

function Overlay(props: { store: Store; canvas: CanvasController; width: number; height: number }) {
  const { store, canvas } = props;
  const { selection, step, settings, editing } = store.state;
  const { scale, gesture } = canvas;
  const px = (cm: number) => Math.round(cm * scale * 2) / 2;
  const rect = (box: Box) => ({
    x: px(box.x),
    y: px(box.y),
    width: Math.max(1, px(box.width)),
    height: Math.max(1, px(box.height)),
  });
  const single = selection.length === 1 ? store.element(selection[0]) : undefined;
  const singleBox = single && canvas.boxOf(single.id);
  const label =
    gesture?.label &&
    (gesture.marquee ??
      [...gesture.boxes.values()].reduce<Box | undefined>(
        (a, b) => (a && a.y > b.y ? a : b),
        undefined,
      ));
  return (
    <svg class="sl-overlay" width={props.width} height={props.height} aria-hidden="true">
      {settings.grid ? (
        <>
          <defs>
            <pattern id="sl-grid" width={scale} height={scale} patternUnits="userSpaceOnUse">
              <path d={`M${scale} 0H0V${scale}`} class="sl-grid" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#sl-grid)" />
        </>
      ) : null}
      {canvas.hover && !selection.includes(canvas.hover) && !gesture
        ? [canvas.boxOf(canvas.hover)].map((box) => box && <rect class="sl-hover" {...rect(box)} />)
        : null}
      {selection.map((id) => {
        const box = canvas.boxOf(id);
        if (!box || editing?.id === id || (canvas.held && !gesture)) return null;
        const element = store.element(id);
        const hidden = element && !showsOn(element.steps, step);
        return (
          <rect key={id} class={hidden ? 'sl-frame sl-frame--hidden' : 'sl-frame'} {...rect(box)} />
        );
      })}
      {single && singleBox && store.editable && !editing && !canvas.held && gesture?.kind !== 'move'
        ? (keepsRatio(single) ? CORNERS : SIDES).map((corner) => {
            const [fx, fy] = HANDLES[corner];
            const x = px(singleBox.x + singleBox.width * fx);
            const y = px(singleBox.y + singleBox.height * fy);
            return (
              <g key={corner} onPointerDown={(event) => canvas.grab(corner, event)}>
                <rect
                  class="sl-grab"
                  x={x - 9}
                  y={y - 9}
                  width="18"
                  height="18"
                  style={{ cursor: `${corner}-resize` }}
                />
                <rect class="sl-handle" x={x - 3.5} y={y - 3.5} width="7" height="7" />
              </g>
            );
          })
        : null}
      {gesture?.guides.map((guide, i) =>
        guide.axis === 'x' ? (
          <line
            key={i}
            class="sl-guide"
            x1={px(guide.at)}
            x2={px(guide.at)}
            y1={px(guide.from)}
            y2={px(guide.to)}
          />
        ) : (
          <line
            key={i}
            class="sl-guide"
            y1={px(guide.at)}
            y2={px(guide.at)}
            x1={px(guide.from)}
            x2={px(guide.to)}
          />
        ),
      )}
      {gesture?.line ? (
        <line
          class="sl-frame"
          x1={px(gesture.line.from.x)}
          y1={px(gesture.line.from.y)}
          x2={px(gesture.line.to.x)}
          y2={px(gesture.line.to.y)}
        />
      ) : gesture?.marquee ? (
        <rect class="sl-marquee" {...rect(gesture.marquee)} />
      ) : null}
      {label && gesture.label ? (
        <g
          transform={`translate(${px(label.x + label.width / 2)} ${px(label.y + label.height) + 16})`}
        >
          <rect
            class="sl-tag"
            x={-gesture.label.length * 3.4 - 6}
            y="-10"
            width={gesture.label.length * 6.8 + 12}
            height="19"
            rx="3"
          />
          <text class="sl-tag__text" text-anchor="middle" y="4">
            {gesture.label}
          </text>
        </g>
      ) : null}
    </svg>
  );
}
