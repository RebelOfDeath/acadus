import type { ComponentChildren } from 'preact';
import { CountBadge } from './Badge';

export interface TabSpec {
  readonly id: string;
  readonly label: string;
  readonly count?: number;
}

/**
 * Tabs with the keyboard of the WAI-ARIA tabs pattern: Left and Right move and select, Home and End jump.
 * Render the panel with `TabPanel` using the same id.
 */
export function Tabs(props: {
  id: string;
  label: string;
  tabs: readonly TabSpec[];
  selected: string;
  onSelect(id: string): void;
}) {
  const base = props.id;
  const onKeyDown = (event: KeyboardEvent) => {
    const index = props.tabs.findIndex((tab) => tab.id === props.selected);
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % props.tabs.length;
        break;
      case 'ArrowLeft':
        next = (index - 1 + props.tabs.length) % props.tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = props.tabs.length - 1;
        break;
      default:
        return;
    }
    const tab = props.tabs[next];
    if (!tab) return;
    event.preventDefault();
    props.onSelect(tab.id);
    queueMicrotask(() => document.getElementById(`${base}-tab-${tab.id}`)?.focus());
  };
  return (
    <div class="acadus-tabs" role="tablist" aria-label={props.label} onKeyDown={onKeyDown}>
      {props.tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          class="acadus-tab"
          id={`${base}-tab-${tab.id}`}
          aria-selected={tab.id === props.selected}
          aria-controls={`${base}-panel-${tab.id}`}
          tabIndex={tab.id === props.selected ? 0 : -1}
          onClick={() => props.onSelect(tab.id)}
        >
          {tab.label} {tab.count !== undefined ? <CountBadge count={tab.count} /> : null}
        </button>
      ))}
    </div>
  );
}

/** The panel of a tab. Only the selected panel renders its children. */
export function TabPanel(props: {
  tabsId: string;
  id: string;
  selected: string;
  children: ComponentChildren;
}) {
  if (props.id !== props.selected) return null;
  return (
    <div
      role="tabpanel"
      class="acadus-split__pane acadus-split__pane--fill"
      id={`${props.tabsId}-panel-${props.id}`}
      aria-labelledby={`${props.tabsId}-tab-${props.id}`}
    >
      {props.children}
    </div>
  );
}
