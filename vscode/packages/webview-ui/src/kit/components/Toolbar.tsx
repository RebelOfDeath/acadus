import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { cx } from '../classNames';

function buttonsOf(toolbar: HTMLElement): HTMLButtonElement[] {
  return [...toolbar.querySelectorAll<HTMLButtonElement>('button')].filter(
    (button) => !button.disabled,
  );
}

/**
 * A row of buttons that is one Tab stop. Left and Right move between the buttons, Home and End jump to the
 * ends (WAI-ARIA toolbar pattern). Put `ToolbarSpacer` between groups to push the rest to the right.
 */
export function Toolbar(props: { label: string; children: ComponentChildren; class?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLElement | null>(null);

  // Roving tabindex: only one button is in the Tab order. Re-applied after every render, since buttons come
  // and go and may become disabled.
  useEffect(() => {
    const toolbar = ref.current;
    if (!toolbar) return;
    const enabled = buttonsOf(toolbar);
    const keep =
      current.current && enabled.includes(current.current as HTMLButtonElement)
        ? current.current
        : enabled[0];
    for (const button of toolbar.querySelectorAll('button'))
      button.tabIndex = button === keep ? 0 : -1;
  });

  const onKeyDown = (event: KeyboardEvent) => {
    const toolbar = ref.current;
    if (!toolbar) return;
    const enabled = buttonsOf(toolbar);
    const index = enabled.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    let target: HTMLButtonElement | undefined;
    switch (event.key) {
      case 'ArrowRight':
        target = enabled[(index + 1) % enabled.length];
        break;
      case 'ArrowLeft':
        target = enabled[(index - 1 + enabled.length) % enabled.length];
        break;
      case 'Home':
        target = enabled[0];
        break;
      case 'End':
        target = enabled[enabled.length - 1];
        break;
      default:
        return;
    }
    event.preventDefault();
    if (target) {
      current.current = target;
      for (const button of toolbar.querySelectorAll('button'))
        button.tabIndex = button === target ? 0 : -1;
      target.focus();
    }
  };

  return (
    <div
      ref={ref}
      class={cx('acadus-toolbar', props.class)}
      role="toolbar"
      aria-label={props.label}
      onKeyDown={onKeyDown}
      onFocusIn={(event) => {
        if ((event.target as HTMLElement).tagName === 'BUTTON')
          current.current = event.target as HTMLElement;
      }}
    >
      {props.children}
    </div>
  );
}

export function ToolbarSpacer() {
  return <span class="acadus-toolbar__spacer" />;
}

export function ToolbarSeparator() {
  return <span class="acadus-toolbar__separator" role="separator" />;
}
