import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { XCOLORS, colorHex, joinMix, rgbSpec, splitMix } from './colors';
import { formatNumber, toFieldUnit } from './units';

export function Row(props: {
  label: string;
  htmlFor?: string;
  children: ComponentChildren;
  note?: ComponentChildren;
  labelProps?: Record<string, unknown>;
}) {
  return (
    <div class="tikz-row">
      <label class="tikz-row__label" for={props.htmlFor} {...props.labelProps}>
        {props.label}
      </label>
      <div class="tikz-row__control">{props.children}</div>
      {props.note ? <div class="tikz-row__note">{props.note}</div> : null}
    </div>
  );
}

/**
 * A number with a unit. Enter or leaving the field commits, the arrow keys step (ten steps with Shift), and dragging
 * the label scrubs: `onPreview` follows the pointer and `onCommit` runs once at the end.
 */
export function NumberField(props: {
  label: string;
  value: number | '';
  mixed?: boolean;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  placeholder?: string;
  note?: ComponentChildren;
  onCommit: (value: number) => void;
  onPreview?: (value: number | null) => void;
}) {
  const id = useId();
  const unit = props.unit ?? '';
  const shown =
    props.mixed || props.value === ''
      ? ''
      : `${formatNumber(props.value)}${unit && unit !== 'deg' ? ` ${unit}` : ''}`;
  const [draft, setDraft] = useState<string>();
  useEffect(() => setDraft(undefined), [shown]);
  const scrub = useRef<{ x: number; start: number; last: number; moved: boolean } | undefined>(
    undefined,
  );
  const step = props.step ?? 1;
  const clamp = (value: number) =>
    Math.min(props.max ?? Infinity, Math.max(props.min ?? -Infinity, value));
  const current = () =>
    draft === undefined ? props.value : (toFieldUnit(draft, unit || 'pt') ?? props.value);

  const commit = () => {
    if (draft === undefined) return;
    const typed = toFieldUnit(draft, unit || 'pt');
    setDraft(undefined);
    if (typed === undefined) return;
    const value = clamp(typed);
    if (props.mixed || value !== props.value) props.onCommit(value);
  };

  const endScrub = (keep: boolean) => {
    const state = scrub.current;
    if (!state) return;
    scrub.current = undefined;
    if (!state.moved) return;
    props.onPreview?.(null);
    setDraft(undefined);
    if (keep && state.last !== state.start) props.onCommit(state.last);
  };

  return (
    <Row
      label={props.label}
      htmlFor={id}
      note={props.note}
      labelProps={{
        class: props.disabled ? 'tikz-row__label' : 'tikz-row__label tikz-row__label--scrub',
        onPointerDown: (event: PointerEvent) => {
          if (props.disabled || event.button !== 0 || props.mixed || props.value === '') return;
          event.preventDefault();
          (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
          scrub.current = { x: event.clientX, start: props.value, last: props.value, moved: false };
        },
        onPointerMove: (event: PointerEvent) => {
          const state = scrub.current;
          if (!state) return;
          const dx = event.clientX - state.x;
          if (!state.moved && Math.abs(dx) < 3) return;
          state.moved = true;
          const fine = event.altKey ? 0.1 : event.shiftKey ? 10 : 1;
          const value = clamp(Number((state.start + Math.round(dx / 4) * step * fine).toFixed(4)));
          if (value === state.last) return;
          state.last = value;
          setDraft(formatNumber(value));
          props.onPreview?.(value);
        },
        onPointerUp: () => endScrub(true),
        onPointerCancel: () => endScrub(false),
        onLostPointerCapture: () => endScrub(false),
      }}
    >
      <input
        id={id}
        type="text"
        inputMode="decimal"
        class="tikz-input"
        value={draft ?? shown}
        placeholder={props.mixed ? 'Mixed' : (props.placeholder ?? '')}
        disabled={props.disabled}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
          else if (event.key === 'Escape') {
            setDraft(undefined);
            endScrub(false);
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const base = current();
            const delta = (event.key === 'ArrowUp' ? step : -step) * (event.shiftKey ? 10 : 1);
            const value = clamp(Number(((base === '' ? 0 : base) + delta).toFixed(4)));
            setDraft(undefined);
            props.onCommit(value);
          }
        }}
      />
    </Row>
  );
}

export function Choice(props: {
  label: string;
  value: string;
  mixed?: boolean;
  options: readonly { value: string; label: string; disabled?: boolean }[];
  disabled?: boolean;
  note?: ComponentChildren;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const listed = props.options.some((option) => option.value === props.value);
  return (
    <Row label={props.label} htmlFor={id} note={props.note}>
      <select
        id={id}
        class="tikz-input"
        value={props.mixed ? '' : props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {props.mixed ? (
          <option value="" disabled>
            Mixed
          </option>
        ) : !listed ? (
          <option value={props.value} disabled>
            {props.value === 'custom' ? 'Custom' : props.value}
          </option>
        ) : null}
        {props.options
          .filter((option) => option.value !== 'custom')
          .map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
      </select>
    </Row>
  );
}

export function Check(props: {
  label: string;
  checked: boolean;
  mixed?: boolean;
  disabled?: boolean;
  note?: ComponentChildren;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = props.mixed ?? false;
  }, [props.mixed]);
  return (
    <Row label={props.label} htmlFor={id} note={props.note}>
      <input
        ref={ref}
        id={id}
        type="checkbox"
        checked={!props.mixed && props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
    </Row>
  );
}

function Swatch(props: { spec: string; colors: ReadonlyMap<string, string> }) {
  const hex = props.spec && props.spec !== 'none' ? colorHex(props.spec, props.colors) : undefined;
  return (
    <span
      class={hex ? 'tikz-swatch' : 'tikz-swatch tikz-swatch--none'}
      style={hex ? { background: hex } : undefined}
      aria-hidden="true"
    />
  );
}

/**
 * A color written as TikZ writes it. The button shows the author's own notation; opening it offers the colors of the
 * document, the xcolor names, a mix with white and a custom color.
 */
export function ColorField(props: {
  label: string;
  value: string;
  mixed?: boolean;
  /** What to say when no color is written. */
  emptyLabel?: string;
  documentColors: ReadonlyMap<string, string>;
  disabled?: boolean;
  note?: ComponentChildren;
  onCommit: (spec: string) => void;
  onPreview?: (spec: string | null) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const value = props.mixed ? '' : props.value;
  const mix = splitMix(value);
  const choose = (spec: string) => {
    props.onPreview?.(null);
    setOpen(false);
    if (spec && (props.mixed || spec !== props.value)) props.onCommit(spec);
  };
  const names = [...props.documentColors.keys()];
  // The swatches show what a click writes, which keeps the strength of the current mix.
  const swatch = (name: string) => {
    const spec = joinMix(name, mix?.percent ?? 100);
    return (
      <button
        key={name}
        type="button"
        class="tikz-color__choice"
        title={spec}
        aria-label={spec}
        aria-pressed={mix?.base === name}
        onClick={() => choose(spec)}
      >
        <Swatch spec={spec} colors={props.documentColors} />
      </button>
    );
  };
  return (
    <Row label={props.label} htmlFor={id} note={props.note}>
      <button
        id={id}
        type="button"
        class="tikz-input tikz-color__button"
        // The label names the field; without this a screen reader would not say which color it holds.
        aria-label={`${props.label}: ${props.mixed ? 'mixed' : value || 'none'}`}
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
      >
        {props.emptyLabel && (!value || value === 'none') ? null : (
          <Swatch spec={value} colors={props.documentColors} />
        )}
        <span class="tikz-color__name">
          {props.mixed
            ? 'Mixed'
            : props.emptyLabel && (!value || value === 'none')
              ? props.emptyLabel
              : value || 'none'}
        </span>
      </button>
      {open ? (
        <div
          class="tikz-color__panel"
          role="group"
          aria-label={`${props.label} choices`}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            props.onPreview?.(null);
            setOpen(false);
          }}
        >
          <input
            type="text"
            class="tikz-input"
            aria-label={`${props.label} in TikZ notation`}
            placeholder="blue!20"
            defaultValue={value}
            onKeyDown={(event) => {
              if (event.key === 'Enter') choose(event.currentTarget.value.trim());
            }}
          />
          {names.length > 0 ? (
            <>
              <div class="tikz-color__heading">In this document</div>
              <div class="tikz-color__grid">{names.map(swatch)}</div>
            </>
          ) : null}
          <div class="tikz-color__heading">Named colors</div>
          <div class="tikz-color__grid">{Object.keys(XCOLORS).map(swatch)}</div>
          {mix ? (
            <label class="tikz-color__mix">
              <span>Strength of {mix.base}</span>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={mix.percent}
                onInput={(event) =>
                  props.onPreview?.(joinMix(mix.base, Number(event.currentTarget.value)))
                }
                onChange={(event) => {
                  props.onPreview?.(null);
                  props.onCommit(joinMix(mix.base, Number(event.currentTarget.value)));
                }}
              />
              <span>{mix.percent}%</span>
            </label>
          ) : null}
          <div class="tikz-color__footer">
            <label>
              <span>Custom</span>
              <input
                type="color"
                value={colorHex(value, props.documentColors) ?? '#888888'}
                onInput={(event) => {
                  const spec = rgbSpec(event.currentTarget.value);
                  if (spec) props.onPreview?.(spec);
                }}
                onChange={(event) => choose(rgbSpec(event.currentTarget.value) ?? '')}
              />
            </label>
            <button type="button" class="tikz-button" onClick={() => choose('none')}>
              No color
            </button>
          </div>
        </div>
      ) : null}
    </Row>
  );
}
