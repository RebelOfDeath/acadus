import {
  type AcadusWorkspace,
  type Disposable,
  type HostedKb,
  hostedKbProxyTarget,
  KB_INSTALL_COMMAND,
  KbReverseProxy,
  type KbWebServer,
  KnowledgeBaseServiceKey,
  localKbProxyTarget,
  toDisposable,
} from '@acadus/core';
import { isOpenableUrl } from '@acadus/webview-ui/kbtab/frameMessages';
import type { KbTabProtocol, KbTabState, KbTheme } from '@acadus/webview-ui/kbtab/protocol';
import type {
  NotificationHandlers,
  RequestHandlers,
  WithCommon,
} from '@acadus/webview-ui/protocol';
import { describeError } from './background';
import { toolbarArguments } from './arguments';
import { kbSettingsProblems } from './validate';
import { failureState, forwardedHost, frameUrl, tabTitle } from './tabModel';
import { ViewController, type ControllerEnvironment } from '../views/ViewController';
import type { WebviewLike } from '../views/messaging';

/** What the tab needs from the editor. The panel manager implements it over `vscode`; a test passes a fake. */
export interface KbTabPorts {
  /** `vscode.env.asExternalUri` of an address: the same one on a local machine, a forwarded one in a remote window. */
  asExternalUri(url: string): Promise<string>;
  openExternal(url: string): PromiseLike<unknown>;
  theme(): KbTheme;
  onDidChangeTheme(listener: () => void): Disposable;
  setTitle(title: string): void;
  /** Render the page with a content security policy that lets it frame `origin` (none while the tab is starting). */
  setFrameOrigin(origin: string | undefined): void;
  copyToClipboard(text: string): PromiseLike<void> | void;
  runCommand(id: string, ...args: unknown[]): PromiseLike<unknown>;
}

export interface KbTabOptions {
  readonly workspace: AcadusWorkspace;
  /** A subscribed or hosted knowledge base. Without it the tab shows the project's own, through its local web server. */
  readonly hosted: HostedKb | undefined;
  readonly route: string;
  readonly ports: KbTabPorts;
  /** Called when the tab is disposed, so the manager forgets it. */
  readonly onDisposed?: () => void;
}

/**
 * The extension side of one knowledge base tab (parity items KB-34 to KB-36). It starts the web server (local) or
 * checks the access (hosted), puts the reverse proxy of core in front of it, which adds the credentials the page
 * cannot, and tells the page where to load. The page is acadus-kb's own web UI in a frame; this controller passes
 * the theme and route changes, opens the links that leave the knowledge base in the system browser, and offers
 * Reload and the buttons of the failure screen.
 */
export class KbTabController extends ViewController<KbTabProtocol> {
  private state: KbTabState = { phase: 'starting', message: 'Starting the knowledge base…' };
  private route: string;
  private generation = 0;
  private proxy: KbReverseProxy | undefined;
  private server: KbWebServer | undefined;
  private name: string | undefined;
  private starting: Promise<void> | undefined;
  private gone = false;
  private framed = false;

  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    private readonly options: KbTabOptions,
  ) {
    // The buttons of the tab act on the knowledge base the tab shows, so a window with several folders does not
    // ask which one (parity item KB-36).
    super(webview, {
      ...env,
      execute: (id, args) => env.execute(id, toolbarArguments(id, args, options.workspace.root)),
    });
    this.route = options.route;
    this.name = options.hosted?.name;
    this.track(options.ports.onDidChangeTheme(() => this.sendTheme()));
    this.track(toDisposable(() => void this.releaseResources()));
  }

  /** The route the page shows, for tests and for the manager. */
  get currentRoute(): string {
    return this.route;
  }

  get tabState(): KbTabState {
    return this.state;
  }

  get isHosted(): boolean {
    return this.options.hosted !== undefined;
  }

  /** Where Open in Browser goes: the local login address, or the hosted knowledge base's page. */
  browserUrl(): string | undefined {
    const { hosted } = this.options;
    if (hosted !== undefined) return `${hosted.server.replace(/\/+$/, '')}/kb/${hosted.slug}/`;
    return this.server?.loginUrl();
  }

  protected requests(): Omit<RequestHandlers<WithCommon<KbTabProtocol>>, 'command'> {
    return {};
  }

  protected override notifications(): NotificationHandlers<WithCommon<KbTabProtocol>> {
    return {
      location: ({ hash }) => {
        if (typeof hash !== 'string') return;
        this.route = hash.replace(/^#\/?/, '');
      },
      openExternal: ({ url }) => {
        if (isOpenableUrl(url)) void this.options.ports.openExternal(url);
      },
      action: ({ id }) => void this.runAction(id),
      toolbar: ({ id }) => {
        if (id === 'reload') void this.reload();
        else if (id === 'openInBrowser') void this.openInBrowser();
      },
    };
  }

  protected async push(): Promise<void> {
    await this.endpoint.emit('state', this.state);
    await this.endpoint.emit('theme', { theme: this.options.ports.theme() });
  }

  private sendTheme(): void {
    void this.endpoint?.emit('theme', { theme: this.options.ports.theme() });
  }

  // --- Starting and reloading -------------------------------------------------------------------------

  /** Start the server or the access check and show the page. A second call while one runs waits for it. */
  override start(): this {
    super.start();
    void this.begin();
    return this;
  }

  private begin(): Promise<void> {
    this.starting ??= this.startUp().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private setState(state: KbTabState): void {
    this.state = state;
    this.invalidate();
  }

  private async startUp(): Promise<void> {
    const { workspace, hosted, ports } = this.options;
    const kb = workspace.get(KnowledgeBaseServiceKey);
    // The page is rendered once with no frame; only a tab that has shown one is rendered again to close it.
    if (this.framed) {
      this.framed = false;
      this.options.ports.setFrameOrigin(undefined);
    }
    this.setState({
      phase: 'starting',
      message: hosted ? 'Opening the hosted knowledge base…' : 'Starting the knowledge base…',
    });
    try {
      const target = await workspace.platform.prompts.withProgress(
        {
          title: hosted ? 'Opening the hosted knowledge base' : 'Starting the knowledge base',
          cancellable: false,
          location: 'window',
        },
        async (operation) => {
          if (hosted) {
            return hostedKbProxyTarget(hosted, await kb.hostedAccess(hosted));
          }
          const [settingsProblem] = kbSettingsProblems(workspace.platform.settings);
          if (settingsProblem !== undefined) throw new Error(settingsProblem);
          const tool = await kb.tool();
          const problem = tool.problem(await kb.needsServerFeatures());
          if (problem !== undefined) throw new ToolProblem(problem, tool.executable === undefined);
          const server = await kb.webServer(operation);
          if (this.gone) {
            await kb.releaseWebServer();
            throw new Error('The tab was closed.');
          }
          this.server = server;
          return localKbProxyTarget(server);
        },
      );
      if (this.gone) return;
      if (this.proxy) this.proxy.retarget(target);
      else this.proxy = await KbReverseProxy.start({ target, log: workspace.platform.log });
      if (this.gone) {
        await this.releaseResources();
        return;
      }
      this.name ??= hosted?.name ?? (await kb.status()).name;
      ports.setTitle(tabTitle(this.name));
      const proxy = this.proxy;
      const base = await ports.asExternalUri(proxy.origin);
      const host = forwardedHost(base);
      if (host !== undefined) proxy.allowHost(host);
      const src = frameUrl(base, proxy.url(this.route, { theme: ports.theme() }), proxy.origin);
      const origin = new URL(src).origin;
      ports.setFrameOrigin(origin);
      this.framed = true;
      this.generation += 1;
      this.setState({
        phase: 'ready',
        src,
        origin,
        generation: this.generation,
        name: this.name ?? 'Knowledge Base',
        hosted: hosted !== undefined,
      });
    } catch (error) {
      if (this.gone) return;
      const reason = describeError(error);
      this.env.log.warn(`The knowledge base tab did not start: ${reason}`);
      this.setState(
        failureState(reason, {
          hosted: hosted !== undefined,
          toolMissing: error instanceof ToolProblem && error.missing,
        }),
      );
    }
  }

  /**
   * Reload the page. When the local web server died, or the tab never loaded, the server (or the access check of a
   * hosted knowledge base) starts again first; otherwise the page loads again from the same server.
   */
  async reload(): Promise<void> {
    if (this.gone) return;
    const dead =
      this.state.phase !== 'ready' ||
      (this.options.hosted === undefined && (this.server === undefined || !this.server.isAlive));
    if (dead) {
      await this.begin();
      return;
    }
    if (this.state.phase !== 'ready') return;
    this.generation += 1;
    this.setState({ ...this.state, generation: this.generation });
  }

  /** Move the page to a route without loading it again (parity item KB-34). */
  navigate(route: string): void {
    this.route = route.trim().replace(/^#/, '').replace(/^\//, '');
    if (this.state.phase === 'ready') void this.endpoint?.emit('route', { route: this.route });
  }

  async openInBrowser(): Promise<void> {
    const url = this.browserUrl();
    if (url === undefined) {
      await this.reload();
      return;
    }
    await this.options.ports.openExternal(url);
  }

  private async runAction(id: string): Promise<void> {
    const { ports, workspace } = this.options;
    switch (id) {
      case 'retry':
        await this.begin();
        return;
      case 'signIn': {
        const signedIn = await ports.runCommand('acadus.knowledgeBase.signIn');
        if (signedIn === true) await this.begin();
        return;
      }
      case 'copyInstall':
        await ports.copyToClipboard(KB_INSTALL_COMMAND);
        await workspace.platform.prompts.notify({
          level: 'info',
          message: 'Literature Knowledge Base: The install command is on the clipboard.',
        });
        return;
      case 'openSettings':
        await ports.runCommand('acadus.openSettings', 'acadus.knowledgeBase');
        return;
    }
  }

  // --- Cleanup ----------------------------------------------------------------------------------------

  /** Stop the proxy and give up the lease on the web server of the project. A hosted tab holds no server. */
  private async releaseResources(): Promise<void> {
    this.gone = true;
    const proxy = this.proxy;
    this.proxy = undefined;
    this.server = undefined;
    await proxy?.dispose().catch(() => undefined);
    if (this.options.hosted === undefined) {
      await this.options.workspace
        .get(KnowledgeBaseServiceKey)
        .releaseWebServer()
        .catch(() => undefined);
    }
  }

  override dispose(): void {
    super.dispose();
    this.options.onDisposed?.();
  }
}

/** acadus-kb is missing or too old: the failure screen offers the install command when it is missing. */
class ToolProblem extends Error {
  constructor(
    message: string,
    readonly missing: boolean,
  ) {
    super(message);
  }
}
