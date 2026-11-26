import { useEffect, useRef } from 'preact/hooks';
import '@vscode-elements/elements/dist/vscode-option/index.js';
import '@vscode-elements/elements/dist/vscode-single-select/index.js';

type FormElement = HTMLElement & { value: string };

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
