import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  createWorkspace,
  createWorkspaceResolver,
  type Disposable,
  type ServiceRegistration,
  toDisposable,
  type WorkspaceResolver,
  MANIFEST_PATH,
} from '@acadus/core';
import {
  createFolderPlatform,
  type FolderPlatform,
  type SharedPlatform,
} from '../platform/createPlatform';
import { FocusRefresher } from '../platform/watchers/FocusRefresher';
import { ProjectFileListener } from '../platform/watchers/ProjectFileListener';
import { VsCodeFileEventSource } from '../platform/watchers/VsCodeFileEventSource';
import { watchGit } from '../platform/watchers/GitWatcher';
import { ignoredFolderNamesFromExcludes } from '../platform/watchers/ignore';
import type { ContextKeys, ContextValue } from './ContextKeys';
import { computeContextKeys, type FolderFacts } from './projectContext';

interface Entry {
  readonly folder: vscode.WorkspaceFolder;
  readonly workspace: AcadusWorkspace;
  readonly platform: FolderPlatform;
  hasAcadusDir: boolean;
  hasManifest: boolean;
  /** Watchers that exist only while the folder has a manifest. */
  tracking: Disposable | undefined;
  /** The two cheap watchers that notice `.acadus` and the manifest appearing. */
  sentinels: Disposable | undefined;
  focus: FocusRefresher | undefined;
}

export interface WorkspaceChange {
  readonly added: readonly AcadusWorkspace[];
  readonly removed: readonly AcadusWorkspace[];
}

/**
 * One {@link AcadusWorkspace} per workspace folder that has `.acadus/manifest.yaml`, created when the folder
 * is added or gets a manifest and disposed when it is removed (parity items XC-37, XC-47, XC-48).
 *
 * - A folder without a manifest has no container and no watcher beyond two cheap ones that notice `.acadus`
 *   and the manifest appearing. Nothing else runs there.
 * - `ensure` makes a container for a folder without a manifest on demand (Initialize Research Project needs
 *   one before the manifest exists). It stays out of `list()` until the manifest appears.
 * - A tracked folder gets the file listener (coalesced, ignores `node_modules`, virtual environments and
 *   Acadus's own files), and git changes arrive through the `vscode.git` extension when it is present.
 */
export class WorkspaceManager implements vscode.Disposable {
  private readonly entries = new Map<string, Entry>();
  private readonly changed = new vscode.EventEmitter<WorkspaceChange>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly focusFolderProviders: ((
    workspace: AcadusWorkspace,
  ) => Promise<readonly string[]> | readonly string[])[] = [];
  private gitWatch: Promise<Disposable> | undefined;
  private started: Promise<void> | undefined;

  /** Fires when a workspace gets tracked (manifest present) or is removed. */
  readonly onDidChange = this.changed.event;

  readonly resolver: WorkspaceResolver;

  constructor(
    private readonly shared: SharedPlatform,
    private readonly context: vscode.ExtensionContext,
    private readonly registrations: readonly ServiceRegistration[],
    private readonly keys: ContextKeys,
  ) {
    this.resolver = createWorkspaceResolver(
      () => this.list(),
      () => {
        const editor = vscode.window.activeTextEditor;
        return editor?.document.uri.scheme === 'file' ? editor.document.uri.fsPath : undefined;
      },
    );
  }

  /** The folder scan, resolved when every folder of the window has been checked once. */
  get ready(): Promise<void> {
    return this.started ?? Promise.resolve();
  }

  /** Scan the folders of the window and follow changes. Call once. */
  start(): Promise<void> {
    this.started ??= this.scanAll();
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders((event) => {
        for (const folder of event.removed) this.remove(folder);
        void Promise.all(event.added.map((folder) => this.add(folder)));
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('acadus')) void this.refreshKeys();
      }),
      vscode.window.onDidChangeWindowState((state) => void this.onWindowState(state.focused)),
      vscode.workspace.onDidGrantWorkspaceTrust(() => void this.refreshKeys()),
    );
    return this.started;
  }

  private async scanAll(): Promise<void> {
    await Promise.all((vscode.workspace.workspaceFolders ?? []).map((folder) => this.add(folder)));
    // The context keys follow a moment later; nothing waits for them.
    void this.refreshKeys();
  }

  /** The workspaces of folders that have a manifest. */
  list(): AcadusWorkspace[] {
    return [...this.entries.values()].filter((e) => e.hasManifest).map((e) => e.workspace);
  }

  /**
   * The workspaces of every folder of the window, with or without a manifest. For the MCP server, whose tools
   * also work before setup (decision L21).
   */
  listAll(): AcadusWorkspace[] {
    return [...this.entries.values()].map((e) => e.workspace);
  }

  /** The tracked workspace for a folder or any URI inside one (the innermost folder wins). */
  forUri(uri: vscode.Uri): AcadusWorkspace | undefined {
    if (uri.scheme !== 'file') return undefined;
    return this.list()
      .filter((workspace) => workspace.relativeOf(uri.fsPath) !== undefined)
      .sort((a, b) => b.root.length - a.root.length)[0];
  }

  /**
   * The workspace of a folder, created if needed, whether or not the folder has a manifest. For commands that
   * run before the manifest exists (Initialize). Rejects when `folder` is not a folder of this window.
   */
  async ensure(folder: vscode.WorkspaceFolder): Promise<AcadusWorkspace> {
    const entry = await this.add(folder);
    return entry.workspace;
  }

  /** Folder of the window that contains `uri`, for commands that take the folder from the active editor. */
  folderOf(uri: vscode.Uri): vscode.WorkspaceFolder | undefined {
    return vscode.workspace.getWorkspaceFolder(uri);
  }

  /** Add folders (relative to a workspace) that a focus refresh should read, for example the folders of declared inputs. */
  addFocusFolders(
    provider: (workspace: AcadusWorkspace) => Promise<readonly string[]> | readonly string[],
  ): vscode.Disposable {
    this.focusFolderProviders.push(provider);
    return new vscode.Disposable(() => {
      const index = this.focusFolderProviders.indexOf(provider);
      if (index >= 0) this.focusFolderProviders.splice(index, 1);
    });
  }

  private async add(folder: vscode.WorkspaceFolder): Promise<Entry> {
    const key = folder.uri.toString();
    let entry = this.entries.get(key);
    if (!entry) {
      entry = this.create(folder);
      this.entries.set(key, entry);
      await this.detect(entry);
    }
    return entry;
  }

  private create(folder: vscode.WorkspaceFolder): Entry {
    const platform = createFolderPlatform(this.shared, this.context, folder);
    const workspace = createWorkspace({
      root: folder.uri.fsPath,
      name: folder.name,
      platform: platform.services,
      registrations: this.registrations,
    });
    const entry: Entry = {
      folder,
      workspace,
      platform,
      hasAcadusDir: false,
      hasManifest: false,
      tracking: undefined,
      sentinels: undefined,
      focus: undefined,
    };
    platform.events.on('settingsChanged', () => void this.refreshKeys());
    return entry;
  }

  /** Look at the folder once and set up whatever its state calls for. */
  private async detect(entry: Entry): Promise<void> {
    // Through the node file system seam: the extension host runs where the files are, and a stat there is
    // a local call, where the editor's file system API is a round trip to the main process.
    const { fs } = this.shared;
    const [dir, manifest] = await Promise.all([
      fs.stat(entry.workspace.resolve('.acadus')),
      fs.stat(entry.workspace.resolve(MANIFEST_PATH)),
    ]);
    entry.hasAcadusDir = dir?.type === 'directory';
    this.setManifest(entry, manifest?.type === 'file');
    // Keep the sentinels for the whole life of the folder: they cost two inotify-style watches, and they are
    // how a folder without a manifest notices that Initialize created one.
    entry.sentinels ??= this.watchSentinels(entry);
  }

  private watchSentinels(entry: Entry): Disposable {
    const watchers = ['.acadus', MANIFEST_PATH].map((pattern) =>
      vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(entry.folder, pattern)),
    );
    const recheck = () => void this.recheck(entry);
    const subscriptions = watchers.flatMap((watcher) => [
      watcher.onDidCreate(recheck),
      watcher.onDidDelete(recheck),
      watcher,
    ]);
    return toDisposable(() => {
      for (const subscription of subscriptions) subscription.dispose();
    });
  }

  private async recheck(entry: Entry): Promise<void> {
    if (!this.entries.has(entry.folder.uri.toString())) return;
    await this.detect(entry);
    await this.refreshKeys();
  }

  private setManifest(entry: Entry, hasManifest: boolean): void {
    const was = entry.hasManifest;
    entry.hasManifest = hasManifest;
    if (hasManifest && !was) {
      this.track(entry);
      this.changed.fire({ added: [entry.workspace], removed: [] });
    }
    // A manifest that disappears keeps the folder tracked: the services read the missing file as "no
    // producers", and watching continues in case it comes back.
  }

  private track(entry: Entry): void {
    if (entry.tracking) return;
    const { workspace } = entry;
    const listener = new ProjectFileListener(
      workspace,
      new VsCodeFileEventSource(),
      this.shared.clock,
      () =>
        ignoredFolderNamesFromExcludes(
          vscode.workspace
            .getConfiguration('files', entry.folder.uri)
            .get<Record<string, boolean>>('watcherExclude'),
        ),
    );
    entry.focus = new FocusRefresher(
      this.shared.fs,
      workspace.root,
      async () => {
        const extra = await Promise.all(
          this.focusFolderProviders.map((p) => Promise.resolve(p(workspace))),
        );
        return ['', '.acadus', ...extra.flat()];
      },
      (root, relative) => path.join(root, ...relative.split('/')),
    );
    const eventSubscription = workspace.platform.events.on('manifestChanged', () => {
      void this.recheck(entry);
    });
    this.watchUserConfig();
    entry.tracking = toDisposable(() => {
      listener.dispose();
      eventSubscription.dispose();
      entry.focus = undefined;
    });
    void this.ensureGitWatch();
  }

  private userConfigWatcher: Disposable | undefined;

  /** One watcher for `~/.acadus/acadus.conf`, shared by all folders: raises `configChanged` for each tracked one. */
  private watchUserConfig(): void {
    if (this.userConfigWatcher) return;
    const dir = path.join(this.shared.environment.homeDir, '.acadus');
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(dir), 'acadus.conf'),
    );
    const notify = () => {
      for (const entry of this.entries.values()) {
        if (entry.hasManifest) entry.platform.events.emit('configChanged', { layer: 'user' });
      }
    };
    const subscriptions = [
      watcher.onDidCreate(notify),
      watcher.onDidChange(notify),
      watcher.onDidDelete(notify),
      watcher,
    ];
    this.userConfigWatcher = toDisposable(() => {
      for (const subscription of subscriptions) subscription.dispose();
    });
  }

  private ensureGitWatch(): Promise<Disposable> {
    this.gitWatch ??= watchGit(this.shared.clock, (repositoryRoot) => {
      for (const entry of this.entries.values()) {
        if (!entry.hasManifest) continue;
        // The repository holds the folder, or the folder holds the repository (a nested checkout).
        const inside = entry.workspace.relativeOf(repositoryRoot) !== undefined;
        const outside = path.relative(repositoryRoot, entry.workspace.root);
        if (inside || (!outside.startsWith('..') && !path.isAbsolute(outside))) {
          entry.platform.events.emit('gitChanged');
        }
      }
    });
    return this.gitWatch;
  }

  private remove(folder: vscode.WorkspaceFolder): void {
    const key = folder.uri.toString();
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    entry.tracking?.dispose();
    entry.sentinels?.dispose();
    entry.platform.settings.dispose();
    entry.platform.state.dispose();
    entry.platform.events.dispose();
    try {
      entry.workspace.dispose();
    } catch (error) {
      this.shared.log.error(error instanceof Error ? error : String(error));
    }
    if (entry.hasManifest) this.changed.fire({ added: [], removed: [entry.workspace] });
    void this.refreshKeys();
    if (this.list().length === 0) {
      this.userConfigWatcher?.dispose();
      this.userConfigWatcher = undefined;
    }
  }

  private async onWindowState(focused: boolean): Promise<void> {
    for (const entry of [...this.entries.values()]) {
      if (!entry.hasManifest || !entry.focus) continue;
      try {
        if (!focused) {
          await entry.focus.snapshot();
        } else {
          const paths = await entry.focus.changesSince();
          if (paths.length > 0) entry.platform.events.emit('filesChanged', { paths });
        }
      } catch (error) {
        this.shared.log.warn(`Focus refresh failed for ${entry.workspace.name}: ${String(error)}`);
      }
    }
  }

  private facts(entry: Entry): FolderFacts {
    const settings = entry.platform.settings;
    const kind = settings.get('acadus.runner.kind').trim();
    const runner =
      (kind || settings.get('acadus.runner.default')) === 'built-in' ? 'built-in' : 'acadus-exp';
    const manuscriptRoot = settings.get('acadus.manuscript.root').trim();
    return {
      root: entry.workspace.root,
      hasAcadusDir: entry.hasAcadusDir,
      hasManifest: entry.hasManifest,
      citationsMode: settings.get('acadus.citations.mode'),
      citationsClaudeExecutable: settings.get('acadus.citations.claudeExecutablePath'),
      citationsCheckoutPath: settings.get('acadus.citations.arsCheckoutPath'),
      overleafRemoteUrl: settings.get('acadus.overleaf.remoteUrl'),
      runner,
      manuscriptRoot: manuscriptRoot.length > 0 ? manuscriptRoot : 'paper/',
    };
  }

  /** Recompute the context keys that `when` clauses use. Cheap: settings reads and no file access. */
  async refreshKeys(): Promise<void> {
    const keys = computeContextKeys([...this.entries.values()].map((entry) => this.facts(entry)));
    const values = keys as unknown as Record<string, ContextValue>;
    await Promise.all(Object.entries(values).map(([key, value]) => this.keys.set(key, value)));
  }

  /** State for tests and for the "Show log" diagnostics. */
  describe(): {
    folders: { root: string; hasAcadusDir: boolean; hasManifest: boolean; tracked: boolean }[];
  } {
    return {
      folders: [...this.entries.values()].map((entry) => ({
        root: entry.workspace.root,
        hasAcadusDir: entry.hasAcadusDir,
        hasManifest: entry.hasManifest,
        tracked: entry.tracking !== undefined,
      })),
    };
  }

  dispose(): void {
    for (const folder of [...this.entries.values()].map((e) => e.folder)) this.remove(folder);
    for (const disposable of this.disposables.splice(0)) disposable.dispose();
    this.userConfigWatcher?.dispose();
    void this.gitWatch?.then((watch) => watch.dispose());
    this.changed.dispose();
  }
}
