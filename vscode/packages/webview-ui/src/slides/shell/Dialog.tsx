import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ToolButton } from './icons';

/** A dialog over the page. The browser keeps the focus in it and gives it back when it closes. */
export function DialogBox(props: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  footer?: ComponentChildren;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.querySelector<HTMLElement>('[data-first]')?.focus();
    return () => dialog.close?.();
  }, []);
  return (
    <dialog
      ref={ref}
      class={props.wide ? 'sl-dialog sl-dialog--wide' : 'sl-dialog'}
      aria-label={props.title}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header class="sl-dialog__head">
        <h2>{props.title}</h2>
        <ToolButton icon="close" label="Close" onClick={props.onClose} />
      </header>
      <div class="sl-dialog__body">{props.children}</div>
      {props.footer ? <footer class="sl-dialog__foot">{props.footer}</footer> : null}
    </dialog>
  );
}
