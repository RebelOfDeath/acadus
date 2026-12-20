import type { ComponentChildren } from 'preact';

/** A title row for a pane that does not fold: the title, a muted detail such as a count, and action buttons. */
export function PaneHeader(props: {
  title: ComponentChildren;
  detail?: ComponentChildren;
  actions?: ComponentChildren;
  id?: string;
}) {
  return (
    <div class="acadus-section__bar acadus-pane-header">
      <h2 class="acadus-section__header acadus-pane-header__title" id={props.id}>
        <span class="acadus-section__title">{props.title}</span>
        {props.detail ? <span class="acadus-section__count">{props.detail}</span> : null}
      </h2>
      {props.actions}
    </div>
  );
}
