import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { cx } from '../classNames';
import { usePersistedState } from '../host';

/** Keep `value` between `min` and `max`. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Two panes with a draggable divider. `orientation` names the direction the panes are stacked: `vertical`
 * puts `first` above `second`. The divider is a focusable separator (WAI-ARIA window splitter): arrows move
 * it by 16 pixels, Home and End go to the limits. The position is a fraction of the available size, kept
 * while the view is hidden.
 */
export function SplitPane(props: {
  id: string;
  orientation: 'vertical' | 'horizontal';
  first: ComponentChildren;
  second: ComponentChildren;
  /** The share of the first pane at the start, between 0 and 1 (default 0.5). */
  initial?: number;
  /** The least size of either pane in pixels (default 80). */
  minSize?: number;
  label?: string;
}) {
  const vertical = props.orientation === 'vertical';
  const minSize = props.minSize ?? 80;
  const container = useRef<HTMLDivElement>(null);
  const [fraction, setFraction] = usePersistedState(`split:${props.id}`, props.initial ?? 0.5);
  const [dragging, setDragging] = useState(false);

  const size = () => {
    const box = container.current?.getBoundingClientRect();
    return box ? (vertical ? box.height : box.width) : 0;
  };
  const limits = () => {
    const total = size();
    if (total <= 0) return { min: 0.1, max: 0.9 };
    const lower = Math.min(0.5, minSize / total);
    return { min: lower, max: 1 - lower };
  };
  const set = (next: number) => {
    const { min, max } = limits();
    setFraction(clamp(next, min, max));
  };

  const onPointerMove = (event: PointerEvent) => {
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    const total = vertical ? box.height : box.width;
    if (total <= 0) return;
    set(((vertical ? event.clientY - box.top : event.clientX - box.left) || 0) / total);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const total = size();
    if (total <= 0) return;
    const step = 16 / total;
    const grow = vertical ? 'ArrowDown' : 'ArrowRight';
    const shrink = vertical ? 'ArrowUp' : 'ArrowLeft';
    if (event.key === grow) set(fraction + step);
    else if (event.key === shrink) set(fraction - step);
    else if (event.key === 'Home') set(0);
    else if (event.key === 'End') set(1);
    else return;
    event.preventDefault();
  };

  const percent = Math.round(fraction * 100);
  return (
    <div
      ref={container}
      class={cx('acadus-split', vertical ? 'acadus-split--vertical' : 'acadus-split--horizontal')}
    >
      <div class="acadus-split__pane" style={{ flex: `0 0 ${fraction * 100}%` }}>
        {props.first}
      </div>
      <div
        class={cx('acadus-split__separator', dragging && 'acadus-split__separator--dragging')}
        role="separator"
        aria-label={props.label ?? 'Resize panes'}
        aria-orientation={vertical ? 'horizontal' : 'vertical'}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
          setDragging(true);
        }}
        onPointerMove={(event) => dragging && onPointerMove(event)}
        onPointerUp={(event) => {
          (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
          setDragging(false);
        }}
      />
      <div class="acadus-split__pane acadus-split__pane--fill">{props.second}</div>
    </div>
  );
}
