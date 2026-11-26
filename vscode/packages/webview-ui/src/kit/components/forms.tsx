import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-checkbox/index.js';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import '@vscode-elements/elements/dist/vscode-single-select/index.js';
import '@vscode-elements/elements/dist/vscode-textfield/index.js';

/**
 * The form controls are the editor's own look, from `@vscode-elements`. Each wrapper is a small Preact
 * component with typed props and the events of the web component turned into callbacks.
 */

/** A text button. `secondary` is the quieter style of the editor's secondary action. */
export function Button(props: {
  children: ComponentChildren;
  onClick?: () => void;
  secondary?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <vscode-button
      secondary={props.secondary ? true : undefined}
      disabled={props.disabled ? true : undefined}
      title={props.title}
      onClick={() => {
        if (!props.disabled) props.onClick?.();
      }}
    >
      {props.children}
    </vscode-button>
  );
}

type FormElement = HTMLElement & { value: string };

/** A one-line text field. `onSubmit` runs on Enter and `onCancel` on Escape. */
export function TextField(props: {
  label: string;
  value: string;
  onInput: (value: string) => void;
  onSubmit?: (value: string) => void;
  onCancel?: () => void;
  placeholder?: string;
  disabled?: boolean;
  /** An id so a command can move focus here. */
  id?: string;
}) {
  const ref = useRef<FormElement>(null);
  // The web component keeps its own value, so it is set only when the prop differs.
  useEffect(() => {
    const element = ref.current;
    if (element && element.value !== props.value) element.value = props.value;
  }, [props.value]);
  return (
    <vscode-textfield
      ref={ref}
      id={props.id}
      aria-label={props.label}
      placeholder={props.placeholder}
      disabled={props.disabled ? true : undefined}
      value={props.value}
      onInput={(event: Event) => props.onInput((event.currentTarget as FormElement).value)}
      onKeyDown={(event: KeyboardEvent) => {
        const value = (event.currentTarget as FormElement).value;
        if (event.key === 'Enter') props.onSubmit?.(value);
        else if (event.key === 'Escape') props.onCancel?.();
      }}
    />
  );
}

/** A checkbox with its label. */
export function Checkbox(props: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLElement & { checked: boolean }>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const handler = () => props.onChange(element.checked);
    element.addEventListener('vsc-change', handler);
    return () => element.removeEventListener('vsc-change', handler);
  });
  return (
    <vscode-checkbox
      ref={ref}
      label={props.label}
      checked={props.checked}
      disabled={props.disabled ? true : undefined}
    />
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

/** A drop-down list of one choice. */
export function Select(props: {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const ref = useRef<FormElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const handler = () => props.onChange(element.value);
    element.addEventListener('vsc-change', handler);
    return () => element.removeEventListener('vsc-change', handler);
  });
  return (
    <vscode-single-select
      ref={ref}
      aria-label={props.label}
      value={props.value}
      disabled={props.disabled ? true : undefined}
    >
      {props.options.map((option) => (
        <vscode-option
          key={option.value}
          value={option.value}
          selected={option.value === props.value ? true : undefined}
        >
          {option.label}
        </vscode-option>
      ))}
    </vscode-single-select>
  );
}

/** A link that runs `onClick`. A real button, so it works with the keyboard and is announced as a button. */
export function LinkButton(props: {
  children: ComponentChildren;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button type="button" class="acadus-link" title={props.title} onClick={props.onClick}>
      {props.children}
    </button>
  );
}
