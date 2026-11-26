import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import { ActiveProject } from './ActiveProject';
import { defaultPorts } from './defaultPorts';
import type { ViewsHost } from './host';
import { ProjectModel, type ProjectSnapshot } from './ProjectModel';
import type { ViewPorts } from './ports';

/** The project the sidebar shows now: its workspace, its model and its ports. */
export interface ProjectContext {
  readonly workspace: AcadusWorkspace;
  readonly model: ProjectModel;
  readonly ports: ViewPorts;
}

/**
 * Holds the {@link ProjectContext} of the active project and replaces it when the active project changes or its
 * workspace is removed. Views ask the hub for the current context and listen for a change of project (rebuild
 * everything) and for a change of snapshot (the data changed).
 */
export class ProjectHub implements vscode.Disposable {
  private current: ProjectContext | undefined;
  private modelSubscription: { dispose(): void } | undefined;
  private readonly projectEmitter = new vscode.EventEmitter<ProjectContext | undefined>();
  private readonly snapshotEmitter = new vscode.EventEmitter<ProjectSnapshot>();
  private readonly active: ActiveProject;
  private readonly subscriptions: vscode.Disposable[] = [];

  readonly onDidChangeProject = this.projectEmitter.event;
  readonly onDidChangeSnapshot = this.snapshotEmitter.event;

  constructor(private readonly host: ViewsHost) {
    this.active = new ActiveProject(host.workspaces);
    this.subscriptions.push(
      this.active,
      this.active.onDidChange(() => this.rebuild()),
    );
    // A workspace that was disposed (its folder removed) leaves the list; the active project follows.
    this.rebuild();
  }

  get context(): ProjectContext | undefined {
    return this.current;
  }

  /** The workspace for a command that acts on the project shown. */
  get workspace(): AcadusWorkspace | undefined {
    return this.current?.workspace;
  }

  /**
   * Run `subscribe` for the project shown now and again each time the project changes, disposing what the
   * previous run returned. For listeners on one workspace's event bus, state or settings.
   */
  watch(subscribe: (context: ProjectContext) => readonly { dispose(): void }[]): vscode.Disposable {
    let held: readonly { dispose(): void }[] = [];
    const apply = (context: ProjectContext | undefined) => {
      for (const item of held) item.dispose();
      held = context ? subscribe(context) : [];
    };
    apply(this.current);
    const change = this.onDidChangeProject(apply);
    return {
      dispose: () => {
        change.dispose();
        for (const item of held) item.dispose();
        held = [];
      },
    };
  }

  private rebuild(): void {
    const workspace = this.active.workspace;
    if (workspace === this.current?.workspace) return;
    this.modelSubscription?.dispose();
    this.current?.model.dispose();
    if (!workspace) {
      this.current = undefined;
      this.projectEmitter.fire(undefined);
      return;
    }
    const ports: ViewPorts = {
      ...defaultPorts(workspace),
      ...(this.host.ports?.(workspace) ?? {}),
    };
    const model = new ProjectModel(workspace, ports.facts, this.host.log);
    this.current = { workspace, model, ports };
    this.modelSubscription = model.onDidChange((snapshot) => this.snapshotEmitter.fire(snapshot));
    this.projectEmitter.fire(this.current);
    // The first live computation, after the views have shown the last known state.
    model.schedule();
  }

  dispose(): void {
    this.modelSubscription?.dispose();
    this.current?.model.dispose();
    for (const subscription of this.subscriptions) subscription.dispose();
    this.projectEmitter.dispose();
    this.snapshotEmitter.dispose();
  }
}
