import {
  type AcadusWorkspace,
  AgentEngineRegistryKey,
  type Disposable,
  type Event,
} from '@acadus/core';
import type { LanguageModelPort } from './LanguageModelPort';
import { VSCODE_LM_ENGINE_ID, type VsCodeLmEngine } from './VsCodeLmEngine';

/** Where the registrar finds the open workspaces and hears about changes. */
export interface WorkspaceSource {
  list(): readonly AcadusWorkspace[];
  readonly onDidChange: Event<unknown>;
}

/**
 * Keeps the `vscode-lm` engine in the engine registry of each workspace exactly while the editor offers at
 * least one language model. It refreshes when models change, when workspaces come and go, and when
 * `refresh()` is called (for example after the agents service registers late). A workspace whose registry is
 * not registered yet is skipped without a message, and an engine with the same id from elsewhere is left
 * alone.
 */
export class LmEngineRegistrar implements Disposable {
  private readonly registered = new Map<AcadusWorkspace, Disposable>();
  private readonly subscriptions: Disposable[] = [];
  private disposed = false;
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly port: LanguageModelPort,
    private readonly engine: VsCodeLmEngine,
    private readonly workspaces: WorkspaceSource,
  ) {
    this.subscriptions.push(
      port.onDidChangeModels(() => void this.refresh()),
      workspaces.onDidChange(() => void this.refresh()),
    );
  }

  /** Bring the registrations in line with the models and workspaces now. Calls queue up, so none overlaps. */
  refresh(): Promise<void> {
    this.pending = this.pending.then(() => this.apply());
    return this.pending;
  }

  private async apply(): Promise<void> {
    if (this.disposed) return;
    const hasModels = await this.port.list().then(
      (models) => models.length > 0,
      () => false,
    );
    if (this.disposed) return;
    const open = new Set(this.workspaces.list().filter((workspace) => !workspace.isDisposed));
    for (const [workspace, handle] of [...this.registered]) {
      if (!hasModels || !open.has(workspace)) {
        handle.dispose();
        this.registered.delete(workspace);
      }
    }
    if (!hasModels) return;
    for (const workspace of open) {
      if (this.registered.has(workspace)) continue;
      const registry = workspace.tryGet(AgentEngineRegistryKey);
      if (!registry || registry.find(VSCODE_LM_ENGINE_ID)) continue;
      try {
        this.registered.set(workspace, registry.register(this.engine));
      } catch {
        // Another registration won the race for the id; nothing to do.
      }
    }
  }

  /** Workspaces that currently have the engine registered, for tests. */
  get registeredCount(): number {
    return this.registered.size;
  }

  dispose(): void {
    this.disposed = true;
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    for (const handle of this.registered.values()) handle.dispose();
    this.registered.clear();
  }
}
