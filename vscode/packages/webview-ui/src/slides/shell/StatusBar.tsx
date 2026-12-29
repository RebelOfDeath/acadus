import type { Store } from '../store';

export type Drawer = 'notes' | 'source' | undefined;

export function StatusBar(props: {
  store: Store;
  drawer: Drawer;
  onDrawer: (drawer: Drawer) => void;
}) {
  const { store, drawer, onDrawer } = props;
  const { slide, slides, views, message, messageRange } = store.state;
  const count = store.deck?.slides.length ?? 0;
  const work = views.running.slide
    ? 'Drawing the slide'
    : views.running.deck
      ? 'Drawing the deck'
      : '';
  const toggle = (which: 'notes' | 'source', label: string) => (
    <button
      type="button"
      class="sl-status__toggle"
      aria-pressed={drawer === which}
      onClick={() => onDrawer(drawer === which ? undefined : which)}
    >
      {label}
    </button>
  );
  return (
    <footer class="tz-status">
      <span>
        {count === 0
          ? 'No slides'
          : slides.length > 1
            ? `${slides.length} of ${count} slides selected`
            : `Slide ${slide + 1} of ${count}`}
      </span>
      <span class="tz-status__message" role="status">
        {message ?? ''}
        {message && messageRange ? (
          <button type="button" class="acadus-link" onClick={() => store.openSource(messageRange)}>
            Show in source
          </button>
        ) : null}
      </span>
      <span class="tz-status__note">{work}</span>
      {toggle('notes', 'Notes')}
      {toggle('source', 'Source')}
    </footer>
  );
}
