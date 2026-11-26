import type { ComponentChildren } from 'preact';
import '@vscode-elements/elements/dist/vscode-button/index.js';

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
