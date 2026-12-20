import { useEffect, useRef } from 'preact/hooks';
import '@vscode-elements/elements/dist/vscode-textfield/index.js';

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
