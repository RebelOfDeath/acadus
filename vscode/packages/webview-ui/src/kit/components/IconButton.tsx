import type { ComponentChildren } from 'preact';
import { cx } from '../classNames';
import { Icon } from './Icon';

/**
 * A button that shows a codicon, with an optional text next to it. `label` is both the tooltip and the
 * accessible name, so an icon-only button is never unnamed.
 */
export function IconButton(props: {
  icon: string;
  label: string;
  onClick?: (event: MouseEvent) => void;
  disabled?: boolean;
  /** Text next to the icon. */
  children?: ComponentChildren;
  /** For a toggle: whether it is on. */
  pressed?: boolean;
  /** Tooltip, when it should say more than `label`. */
  title?: string;
  class?: string;
}) {
  const labelled =
    props.children !== undefined && props.children !== null && props.children !== false;
  return (
    <button
      type="button"
      class={cx('acadus-icon-button', labelled && 'acadus-icon-button--labelled', props.class)}
      title={props.title ?? props.label}
      aria-label={labelled ? undefined : props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Icon name={props.icon} />
      {labelled ? <span>{props.children}</span> : null}
    </button>
  );
}
