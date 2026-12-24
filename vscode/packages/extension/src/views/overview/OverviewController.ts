import {
  type AcadusWorkspace,
  loadSetupCatalogue,
  type Resources,
  SetupServiceKey,
  TexFilesKey,
} from '@acadus/core';
import type { OverviewProtocol } from '@acadus/webview-ui/views/overview/protocol';
import type { RequestHandlers, WithCommon } from '@acadus/webview-ui/protocol';
import { mcpService, onMcpServiceChange } from '../../mcp/runtime';
import type { ProjectHub } from '../ProjectHub';
import type { ControllerEnvironment } from '../ViewController';
import { ViewController } from '../ViewController';
import type { WebviewLike } from '../messaging';
import { buildOverviewState, buildStartState } from './state';

/** What the Overview needs about a window that has no Acadus project. */
export interface StartContext {
  /** The workspace of the folder to describe, also when it has no manifest. `undefined` without a folder. */
  workspace(): Promise<AcadusWorkspace | undefined>;
  /** The bundled files, for the list while no folder is open. */
  readonly resources: Resources;
  /** Fires when the folder may have changed: the window got focus or a folder came or went. */
  onDidChange(listener: () => void): { dispose(): void };
}

/**
 * The Overview. Without a project it asks what the person wants to do and lists what Acadus offers. In a project
 * it shows the state, the steps to the first tracked number, the features in use and the ones that are not. It
 * builds the whole state on the extension side (texts included), so the page only renders it.
 */
export class OverviewController extends ViewController<OverviewProtocol> {
  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    private readonly hub: ProjectHub,
    private readonly folder: StartContext,
  ) {
    super(webview, env);
  }

  override start(): this {
    super.start();
    this.track(this.hub.onDidChangeSnapshot(() => this.invalidate()));
    this.track(this.hub.onDidChangeProject(() => this.invalidate()));
    this.track(
      this.hub.watch(({ workspace }) => [
        workspace.platform.state.onDidChange(() => this.invalidate()),
        workspace.platform.settings.onDidChange(() => this.invalidate()),
        workspace.platform.mcp.onDidChange(() => this.invalidate()),
      ]),
    );
    this.track(onMcpServiceChange(() => this.invalidate()));
    this.track(this.folder.onDidChange(() => this.invalidate()));
    return this;
  }

  protected requests(): Omit<RequestHandlers<WithCommon<OverviewProtocol>>, 'command'> {
    return {
      hideGetStarted: async () => {
        const workspace = this.hub.workspace;
        if (!workspace) return;
        await workspace.platform.state.update('acadus.onboarding.dismissed', true);
        this.invalidate();
      },
    };
  }

  private async pushStart(): Promise<void> {
    const workspace = await this.folder.workspace();
    if (!workspace) {
      const catalogue = await loadSetupCatalogue(this.folder.resources);
      const features = catalogue.features.map((feature) => ({
        feature,
        state: { kind: 'ready' as const },
      }));
      await this.endpoint.emit('state', buildStartState({ catalogue, features }, false));
      return;
    }
    // Nothing watches the files of a folder without a manifest, so its list of .tex files may be old.
    workspace.tryGet(TexFilesKey)?.invalidate();
    const setup = await workspace.get(SetupServiceKey).status();
    await this.endpoint.emit('state', buildStartState(setup, true));
  }

  protected async push(): Promise<void> {
    const context = this.hub.context;
    if (!context) return await this.pushStart();
    const { workspace, model, ports } = context;
    const { settings, state, fs } = workspace.platform;
    const manifest = await fs.stat(workspace.resolve('.acadus', 'manifest.yaml'));
    await this.endpoint.emit(
      'state',
      buildOverviewState({
        snapshot: model.snapshot,
        hasManifest: manifest?.type === 'file',
        setup: await workspace.get(SetupServiceKey).status(),
        templateName: ports.facts.templateName(state.get('acadus.paperTemplate')),
        overleaf: {
          remoteUrl: settings.get('acadus.overleaf.remoteUrl'),
          lastSyncedCommit: state.get('acadus.overleaf.lastSyncedCommit'),
          autoPullMinutes: settings.get('acadus.overleaf.autoPullMinutes'),
        },
        mcpPort: mcpService()?.info()?.port,
        mcpAgents: mcpService()?.recentClients() ?? [],
        onboarding: {
          dismissed: state.get('acadus.onboarding.dismissed'),
          propagated: state.get('acadus.onboarding.propagated'),
          approved: state.get('acadus.onboarding.approved'),
          compiled: state.get('acadus.onboarding.compiled'),
        },
      }),
    );
  }
}
