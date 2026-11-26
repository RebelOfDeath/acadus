import { useEffect, useRef } from 'preact/hooks';
import { useClient, usePersistedState } from '../kit';
import { PdfController } from './controller';
import type { PdfProtocol, ViewState } from './protocol';
import { Banners, FindBar, Overlay, ViewerToolbar } from './ui/Chrome';
import { initialState, Store, type AppState } from './ui/store';

const store = new Store<AppState>(initialState);

/**
 * The viewer page: the kit's toolbar, find bar and banners around the page column, which pdf.js renders into by
 * hand (`PdfViewer`). The `PdfController` connects the host's events to both.
 */
export function PdfApp() {
  const client = useClient<PdfProtocol>();
  const [saved, setSaved] = usePersistedState<ViewState | undefined>('view', undefined);
  const controller = useRef<PdfController | undefined>(undefined);
  // The saved view is read once, when the page starts: a webview that was destroyed while hidden restores it.
  controller.current ??= new PdfController({ client, store, saved, save: setSaved });
  const mainRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const c = controller.current;
    const main = mainRef.current;
    if (!c || !main) return;
    // The page column is made and managed by hand, so it is attached here and Preact never touches it.
    main.prepend(c.viewerElement);
    c.start();
    return () => c.dispose();
  }, []);

  const actions = controller.current.actions;
  return (
    <>
      <div class="pdf-chrome">
        <ViewerToolbar store={store} actions={actions} />
        <FindBar store={store} actions={actions} />
        <Banners store={store} actions={actions} />
      </div>
      <div class="pdf-main" ref={mainRef}>
        <div class="pdf-overlay">
          <Overlay store={store} actions={actions} />
        </div>
      </div>
    </>
  );
}
