import type { OverviewProtocol } from '@acadus/webview-ui/views/overview/protocol';
import type { RequestHandlers, WithCommon } from '@acadus/webview-ui/protocol';
import { mcpService, onMcpServiceChange } from '../../mcp/runtime';
import type { ProjectHub } from '../ProjectHub';
import type { ControllerEnvironment } from '../ViewController';
import { ViewController } from '../ViewController';
import type { WebviewLike } from '../messaging';
import { buildOverviewState } from './state';

/**
 * The Overview: the project's state, the Get Started checklist and a block for each area of Acadus. It builds
 * the whole state on the extension side (texts included), so the page only renders it.
 */
export class OverviewController extends ViewController<OverviewProtocol> {
  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    private readonly hub: ProjectHub,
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

  protected async push(): Promise<void> {
    const context = this.hub.context;
    if (!context) {
      await this.endpoint.emit('state', { kind: 'notSetUp' });
      return;
    }
    const { workspace, model, ports } = context;
    const { settings, state, mcp, fs } = workspace.platform;
    const manifest = await fs.stat(workspace.resolve('.acadus', 'manifest.yaml'));
    await this.endpoint.emit(
      'state',
      buildOverviewState({
        snapshot: model.snapshot,
        hasManifest: manifest?.type === 'file',
        templateName: ports.facts.templateName(state.get('acadus.paperTemplate')),
        overleaf: {
          remoteUrl: settings.get('acadus.overleaf.remoteUrl'),
          lastSyncedCommit: state.get('acadus.overleaf.lastSyncedCommit'),
          autoPullMinutes: settings.get('acadus.overleaf.autoPullMinutes'),
        },
        mcpRunning: mcp.current() !== undefined,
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
