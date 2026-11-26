import type { Disposable } from '@acadus/core';
import type { RequestHandlers, WithCommon } from '@acadus/webview-ui/protocol';
import type { ZoteroProtocol } from '@acadus/webview-ui/views/zotero/protocol';
import { RequestError, type WebviewLike } from '../messaging';
import type { ProjectHub } from '../ProjectHub';
import { REFRESH_DELAY_MS } from '../ProjectModel';
import { ViewController, type ControllerEnvironment } from '../ViewController';
import { toZItem, trackedRows } from './model';

export interface ZoteroDependencies {
  readonly hub: ProjectHub;
  /** The refresh commands of the view (`acadus.zotero.refresh`, `acadus.searchZoteroLibrary`) call these. */
  readonly onReload: (listener: (scope: 'all' | 'tracked') => void) => Disposable;
  /** Called when `acadus.searchZoteroLibrary` asks for the search box. */
  readonly onFocusSearch: (listener: () => void) => Disposable;
}

/**
 * The Zotero view. Every request of the page is answered from the Zotero and bibliography ports; the page keeps
 * the selection and drops answers that arrive for a selection it has left (parity items REF-24 and REF-25). The
 * host tells it to reload when the user presses refresh and when a refresh of the project happens (the plugin
 * reloaded the tracked references with every tool window refresh).
 */
export class ZoteroController extends ViewController<ZoteroProtocol> {
  private timer: Disposable | undefined;

  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    private readonly deps: ZoteroDependencies,
  ) {
    super(webview, env);
  }

  override start(): this {
    super.start();
    const { hub } = this.deps;
    this.track(hub.onDidChangeProject(() => void this.endpoint.emit('reload', { scope: 'all' })));
    this.track(hub.onDidChangeSnapshot(() => this.schedule('tracked')));
    this.track(
      this.deps.onReload((scope) => {
        void this.endpoint.emit('reload', { scope });
      }),
    );
    this.track(
      this.deps.onFocusSearch(() => void this.endpoint.emit('focus', { target: 'search' })),
    );
    this.track({ dispose: () => this.timer?.dispose() });
    return this;
  }

  private schedule(scope: 'all' | 'tracked'): void {
    const clock = this.deps.hub.workspace?.platform.clock;
    if (!clock) return;
    this.timer?.dispose();
    this.timer = clock.setTimer(() => {
      this.timer = undefined;
      // Hidden views are not told; the page loads everything when it starts.
      if (this.isVisible()) void this.endpoint.emit('reload', { scope });
    }, REFRESH_DELAY_MS);
  }

  private ports() {
    const context = this.deps.hub.context;
    if (!context) throw new RequestError('No project is open.', 'no-project');
    return context.ports;
  }

  protected requests(): Omit<RequestHandlers<WithCommon<ZoteroProtocol>>, 'command'> {
    return {
      loadLibraries: async () => {
        const { zotero } = this.ports();
        const connection = await zotero.testConnection();
        if (!connection.connected) return { ...connection, libraries: [] };
        return { ...connection, libraries: await zotero.libraries() };
      },
      loadCollections: async ({ library }) => {
        const { zotero } = this.ports();
        return (await zotero.collections(library)).map((c) => ({
          key: c.key,
          name: c.name,
          parentKey: c.parentKey,
          libraryId: c.library.id,
        }));
      },
      loadItems: async ({ library, collection }) => {
        const { zotero } = this.ports();
        const result = await zotero.collectionItems(library, {
          key: collection.key,
          name: collection.name,
          parentKey: collection.parentKey,
          library,
        });
        return {
          items: result.items.map(toZItem),
          truncated: result.truncated === true,
          ...(result.error ? { error: result.error } : {}),
        };
      },
      search: async ({ library, query }) => {
        const { zotero } = this.ports();
        const result = await zotero.search(library, query);
        return {
          items: result.items.map(toZItem),
          truncated: false,
          ...(result.error ? { error: result.error } : {}),
        };
      },
      loadTracked: async () => {
        const { bibliography } = this.ports();
        const [tracked, conflicts, name] = await Promise.all([
          bibliography.tracked(),
          bibliography.conflicts(),
          bibliography.bibName(),
        ]);
        return {
          bibName: name ?? 'the .bib file',
          entries: trackedRows(tracked, conflicts),
          conflictCount: conflicts.length,
        };
      },
    };
  }

  protected push(): void {
    // The page asks for its data itself after `ready`.
  }
}
