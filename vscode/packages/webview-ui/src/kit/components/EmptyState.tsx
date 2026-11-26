import type { ComponentChildren } from 'preact';
import { Icon } from './Icon';

/** The text shown where a list or view has nothing to show: what is missing, why, and what to do next. */
export function EmptyState(props: {
  title: string;
  icon?: string;
  children?: ComponentChildren;
  actions?: ComponentChildren;
}) {
  return (
    <div class="acadus-empty">
      {props.icon ? <Icon name={props.icon} /> : null}
      <div class="acadus-empty__title">{props.title}</div>
      {props.children ? <div class="acadus-muted">{props.children}</div> : null}
      {props.actions ? <div class="acadus-empty__actions">{props.actions}</div> : null}
    </div>
  );
}
