import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import { usePersistedState } from '../host';
import { Icon } from './Icon';

/**
 * A collapsible block with a header like the editor's own panes. The open state is kept while the view is
 * hidden. The header is one button, so Enter and Space fold it.
 */
export function Section(props: {
  id: string;
  title: string;
  count?: number | string;
  defaultOpen?: boolean;
  actions?: ComponentChildren;
  children: ComponentChildren;
  class?: string;
}) {
  const [open, setOpen] = usePersistedState(`section:${props.id}`, props.defaultOpen ?? true);
  const bodyId = useId();
  return (
    <section class={`acadus-section ${props.class ?? ''}`.trim()}>
      <div class="acadus-section__bar">
        <button
          type="button"
          class="acadus-section__header"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? 'chevron-down' : 'chevron-right'} />
          <span class="acadus-section__title">{props.title}</span>
          {props.count !== undefined ? (
            <span class="acadus-section__count">{props.count}</span>
          ) : null}
        </button>
        {props.actions}
      </div>
      {open ? (
        <div class="acadus-section__body" id={bodyId}>
          {props.children}
        </div>
      ) : null}
    </section>
  );
}
