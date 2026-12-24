import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { PageStateStore } from '../../kit/host';
import { CanvasController } from '../canvas/controller';
import { Icons, Inspector, Layers, Palette } from '../panels';
import type { Store } from '../store';
import { ContextMenu } from './ContextMenu';
import { Header, type ViewMode } from './Header';
import { installKeys } from './keys';
import { Notices } from './Notices';
import { Preview } from './Preview';
import { Rail } from './Rail';

type Tab = 'design' | 'layers' | 'blocks' | 'icons';
const TABS: [Tab, string][] = [
  ['design', 'Design'],
  ['layers', 'Layers'],
  ['blocks', 'Blocks'],
  ['icons', 'Icons'],
];

const HINTS: Record<string, string> = {
  select: '',
  pan: 'Drag to move the view.',
  rectangle: 'Drag to draw a box. Shift for a square.',
  ellipse: 'Drag to draw an ellipse. Shift for a circle.',
  text: 'Click to place text.',
  line: 'Drag to draw a line. Shift for 45 degree steps.',
  arrow: 'Drag to draw an arrow. It attaches to nodes.',
  connect: 'Drag from a node to a node. Ctrl or Cmd leaves the end free.',
  path: 'Click to add points, drag for curves. Enter ends, a click on the first point closes.',
  freehand: 'Drag to draw.',
};

function useStore(store: Store): void {
  const [, set] = useState(0);
  useEffect(() => {
    set((n) => n + 1);
    return store.subscribe(() => set((n) => n + 1));
  }, [store]);
}

function usePersisted<T>(page: PageStateStore, key: string, initial: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => (page.get()[key] as T | undefined) ?? initial);
  return [
    value,
    (next: T) => {
      setValue(next);
      page.set({ ...page.get(), [key]: next });
    },
  ];
}

export function App(props: { store: Store; page: PageStateStore }) {
  const { store, page } = props;
  useStore(store);
  const stage = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState<CanvasController>();
  const [scale, setScale] = useState(1);
  const [view, setView] = usePersisted<ViewMode>(page, 'view', 'canvas');
  // Not persisted: the blocks and colors live here, so each opened diagram starts with the panel shown.
  const [panel, setPanel] = useState(true);
  const [wantedTab, setTab] = usePersisted<Tab>(page, 'tab', 'design');
  const [paper, setPaper] = usePersisted(page, 'paper', '');
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const closeMenu = useCallback(() => setMenu(undefined), []);

  useEffect(() => {
    const controller = new CanvasController(stage.current!, store);
    controller.events = { contextMenu: setMenu, cameraChanged: (camera) => setScale(camera.scale) };
    setScale(controller.camera.scale);
    setCanvas(controller);
    const uninstall = installKeys(store, controller);
    const debug = window as { __tikzDebug?: boolean; __tikz?: unknown };
    if (debug.__tikzDebug) debug.__tikz = { store, canvas: controller };
    return () => {
      uninstall();
      controller.dispose();
    };
  }, [store]);

  const { open, snapshot, selection, tool, message, messageRange } = store.state;
  useEffect(() => store.setPreviewVisible(view !== 'canvas'), [store, view, open]);
  const width = open?.paperWidths.find((w) => w.label === paper);
  useEffect(() => {
    if (snapshot) canvas?.setPaperWidth(width?.widthPt, width?.label ?? '');
  }, [canvas, width?.widthPt, width?.label, snapshot === undefined]);

  const nothing = snapshot && snapshot.figures.length === 0 && store.source.trim() !== '';
  const broken =
    snapshot &&
    !nothing &&
    store.index?.items.size === 0 &&
    snapshot.diagnostics.some((d) => d.severity === 'error')
      ? snapshot.diagnostics.find((d) => d.severity === 'error')
      : undefined;
  const blank = snapshot && !nothing && !broken && store.index?.items.size === 0;
  const count = selection.length;
  const tabs = TABS.filter(([id]) => id !== 'icons' || open?.icons);
  const tab = tabs.some(([id]) => id === wantedTab) ? wantedTab : 'design';

  return (
    <div class="tz-app" data-view={view}>
      <Header
        store={store}
        canvas={canvas}
        scale={scale}
        view={view}
        onView={setView}
        panel={panel}
        onPanel={setPanel}
        paper={paper}
        onPaper={setPaper}
      />
      <div class="tz-body">
        <Rail store={store} />
        <main class="tz-main">
          <div class="tz-stage" hidden={view === 'tex'}>
            <div
              ref={stage}
              class="tz-canvas"
              tabIndex={0}
              role="application"
              aria-label="Diagram canvas. Arrow keys move the selection."
            />
            <Notices store={store} />
            {!snapshot ? (
              <div class="tz-cover">
                <p>Opening the picture.</p>
              </div>
            ) : nothing ? (
              <div class="tz-cover">
                <h2>No picture in this file</h2>
                <p>Add a tikzpicture environment to the source and it appears here.</p>
                <button type="button" class="tz-text-button" onClick={() => store.openSource()}>
                  Open the source
                </button>
              </div>
            ) : broken ? (
              <div class="tz-cover" role="alert">
                <h2>The source cannot be read yet</h2>
                <p>{broken.message}</p>
                <button
                  type="button"
                  class="tz-text-button"
                  onClick={() => store.openSource(broken.range)}
                >
                  Open the source
                </button>
              </div>
            ) : blank && open?.editable ? (
              <p class="tz-hint">The picture is empty. Draw a box with R, or drop an image here.</p>
            ) : null}
          </div>
          {view !== 'canvas' ? <Preview store={store} /> : null}
        </main>
        {panel ? (
          <aside class="tz-panel" aria-label="Side panel">
            <div class="tz-tabs" role="tablist">
              {tabs.map(([id, label]) => (
                <button
                  type="button"
                  role="tab"
                  id={`tz-tab-${id}`}
                  aria-selected={tab === id}
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)}
                  onKeyDown={(event) => {
                    const step =
                      event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                    if (!step) return;
                    event.preventDefault();
                    const next =
                      tabs[
                        (tabs.findIndex(([t]) => t === id) + step + tabs.length) % tabs.length
                      ]![0];
                    setTab(next);
                    document.getElementById(`tz-tab-${next}`)?.focus();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div class="tz-panel__body" role="tabpanel" aria-labelledby={`tz-tab-${tab}`}>
              {tab === 'design' ? <Inspector editor={store} /> : null}
              {tab === 'layers' ? <Layers editor={store} /> : null}
              {tab === 'blocks' ? <Palette editor={store} /> : null}
              {tab === 'icons' ? <Icons editor={store} /> : null}
            </div>
          </aside>
        ) : null}
      </div>
      <footer class="tz-status">
        <span role="status" aria-live="polite" class="tz-status__message">
          {message ?? HINTS[tool] ?? ''}
        </span>
        {message && messageRange ? (
          <button type="button" class="acadus-link" onClick={() => store.openSource(messageRange)}>
            Show in source
          </button>
        ) : null}
        <span>{count > 0 ? `${count} selected` : ''}</span>
        <span class="tz-status__note" title="The TeX preview shows the exact result.">
          Canvas is approximate
        </span>
      </footer>
      {menu && canvas ? (
        <ContextMenu store={store} canvas={canvas} at={menu} onClose={closeMenu} />
      ) : null}
    </div>
  );
}
