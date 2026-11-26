import type { ComponentChildren } from 'preact';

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
