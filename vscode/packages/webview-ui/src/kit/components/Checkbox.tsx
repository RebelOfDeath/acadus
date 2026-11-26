import { useEffect, useRef } from 'preact/hooks';
import '@vscode-elements/elements/dist/vscode-checkbox/index.js';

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
