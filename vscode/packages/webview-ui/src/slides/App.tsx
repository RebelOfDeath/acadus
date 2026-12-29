import { useEffect, useRef, useState } from 'preact/hooks';
import type { PageStateStore } from '../kit/host';
import { Canvas, type Zoom } from './canvas/Canvas';
import { CanvasController } from './canvas/controller';
import * as commands from './commands';
import { Dialogs } from './dialogs/Dialogs';
import { Inspector, type Tab } from './panels/Inspector';
import { DrawerContent } from './shell/DrawerPanel';
import { Header } from './shell/Header';
import { installKeys } from './shell/keys';
import { Menu } from './shell/Menu';
import { Notices } from './shell/Notices';
import { SlideList } from './shell/SlideList';
import { type Drawer, StatusBar } from './shell/StatusBar';
import { StepBar } from './shell/StepBar';
import type { Store } from './store';

const NARROW = 720;

export function App(props: { store: Store; page: PageStateStore }) {
  const { store, page } = props;
  const [, redraw] = useState(0);
  const [canvas] = useState(() => new CanvasController(store));
  const saved = page.get() as { panel?: boolean; tab?: Tab; source?: boolean };
  const [zoom, setZoom] = useState<Zoom>({ percent: undefined });
  const [percent, setPercent] = useState(100);
  const [tab, setTab] = useState<Tab>(saved.tab ?? 'design');
  const [width, setWidth] = useState(window.innerWidth);
  const [panel, setPanel] = useState(saved.panel ?? window.innerWidth >= NARROW);
  const [source, setSource] = useState(saved.source ?? false);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [dropping, setDropping] = useState(false);
  const closeMenu = useRef(() => setMenu(undefined));
  const zoomNow = useRef(percent);
  zoomNow.current = percent;

  useEffect(() => store.subscribe(() => redraw((n) => n + 1)), [store]);
  useEffect(() => canvas.subscribe(() => redraw((n) => n + 1)), [canvas]);
  useEffect(() => {
    const debug = window as { __slidesDebug?: boolean; __slides?: unknown };
    if (debug.__slidesDebug) debug.__slides = { store, canvas };
    return installKeys(store, canvas, { get: () => zoomNow.current, set: setZoom });
  }, [store, canvas]);
  useEffect(() => page.set({ panel, tab, source }), [page, panel, tab, source]);
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    const hide = () => store.flush();
    window.addEventListener('resize', resize);
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('pagehide', hide);
    };
  }, [store]);

  const { open, text, settings } = store.state;
  if (!open || !text) return <div class="tz-app sl-app" aria-busy="true" />;
  const drawer: Drawer = source ? 'source' : settings.notes ? 'notes' : undefined;
  const setDrawer = (next: Drawer) => {
    setSource(next === 'source');
    if (next !== 'source' && (next === 'notes') !== settings.notes)
      store.setSettings({ notes: next === 'notes' });
  };
  const listWidth = width < 560 ? 0 : width < 900 ? 132 : 196;
  const empty = text.deck.slides.length === 0;

  return (
    <div
      class="tz-app sl-app"
      onDragOver={(event) => {
        if (!store.editable || !event.dataTransfer) return;
        const { types } = event.dataTransfer;
        if (
          !types.includes('Files') &&
          !types.includes('text/uri-list') &&
          !types.includes('application/vnd.code.uri-list')
        )
          return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.relatedTarget) setDropping(false);
      }}
      onDrop={(event) => {
        setDropping(false);
        if (!event.dataTransfer || event.defaultPrevented) return;
        event.preventDefault();
        void commands.drop(store, canvas, event.dataTransfer, event);
      }}
    >
      <Header
        store={store}
        canvas={canvas}
        width={width}
        zoom={zoom}
        percent={percent}
        onZoom={setZoom}
        panel={panel}
        onPanel={setPanel}
      />
      <div class="tz-body">
        {listWidth > 0 ? <SlideList store={store} width={listWidth} /> : null}
        <main class="sl-main">
          <StepBar store={store} />
          <div class="sl-stage" data-dropping={dropping ? '' : undefined}>
            <Canvas
              store={store}
              canvas={canvas}
              zoom={zoom}
              onScale={setPercent}
              onMenu={setMenu}
            />
            <Notices store={store} />
            {empty ? (
              <div class="sl-cover">
                <h2>
                  {text.deck.isBeamer
                    ? 'This deck has no slides yet'
                    : 'This file is not a Beamer deck'}
                </h2>
                <p>
                  {text.deck.isBeamer
                    ? 'Add the first one, or choose a template for the look.'
                    : 'The slide editor needs a LaTeX file with the document class beamer.'}
                </p>
                {text.deck.isBeamer ? (
                  <button
                    type="button"
                    class="tz-text-button sl-primary"
                    disabled={!store.editable}
                    onClick={() => store.setDialog({ kind: 'layout' })}
                  >
                    Add a slide
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          {drawer && !empty ? <DrawerContent store={store} drawer={drawer} /> : null}
        </main>
        {panel ? <Inspector store={store} canvas={canvas} tab={tab} onTab={setTab} /> : null}
      </div>
      <StatusBar store={store} drawer={drawer} onDrawer={setDrawer} />
      {menu ? (
        <Menu
          label="Element"
          at={menu}
          entries={commands.contextMenu(store, canvas)}
          onClose={closeMenu.current}
        />
      ) : null}
      <Dialogs store={store} canvas={canvas} />
    </div>
  );
}
