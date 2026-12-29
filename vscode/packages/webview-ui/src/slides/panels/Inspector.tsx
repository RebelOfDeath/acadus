import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import type { CanvasController } from '../canvas/controller';
import type { Store } from '../store';
import { AnimationTab } from './AnimationTab';
import { DeckTab } from './DeckTab';
import { DesignTab } from './DesignTab';

export type Tab = 'design' | 'animation' | 'deck';
const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'design', label: 'Design' },
  { id: 'animation', label: 'Animation' },
  { id: 'deck', label: 'Deck' },
];

export function Inspector(props: {
  store: Store;
  canvas: CanvasController;
  tab: Tab;
  onTab: (tab: Tab) => void;
}) {
  const { store, canvas, tab, onTab } = props;
  const id = useId();
  return (
    <aside class="tz-panel sl-panel" aria-label="Properties" data-keeps-text>
      <div
        class="tz-tabs"
        role="tablist"
        aria-label="Properties"
        onKeyDown={(event) => {
          const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
          if (!step) return;
          event.stopPropagation();
          const next =
            TABS[(TABS.findIndex((t) => t.id === tab) + step + TABS.length) % TABS.length]!;
          onTab(next.id);
          document.getElementById(`${id}-${next.id}`)?.focus();
        }}
      >
        {TABS.map((entry) => (
          <button
            key={entry.id}
            id={`${id}-${entry.id}`}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            aria-controls={`${id}-body`}
            tabIndex={tab === entry.id ? 0 : -1}
            onClick={() => onTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div id={`${id}-body`} class="tz-panel__body" role="tabpanel" aria-label={tab}>
        <fieldset class="tikz-fields sl-inspector" disabled={!store.editable}>
          {tab === 'design' ? (
            <DesignTab store={store} canvas={canvas} />
          ) : tab === 'animation' ? (
            <AnimationTab store={store} />
          ) : (
            <DeckTab store={store} />
          )}
        </fieldset>
      </div>
    </aside>
  );
}

export function Section(props: { title: string; children: ComponentChildren }) {
  return (
    <section class="sl-section">
      <h3 class="tikz-heading">{props.title}</h3>
      {props.children}
    </section>
  );
}
