import {
  type AcadusWorkspace,
  type Disposable,
  KbServerAccountsKey,
  KnowledgeBaseServiceKey,
  toDisposable,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';

/** The facts the `when` clauses of the knowledge base commands use. */
export interface KbFacts {
  /** A knowledge base is present in some folder. */
  readonly present: boolean;
  /** Some folder reaches a hosted knowledge base (a server connection). */
  readonly isServer: boolean;
  /** Some folder has a hosted knowledge base to open, its own or a subscription. */
  readonly hasHosted: boolean;
  /** Some folder subscribes to shared knowledge bases. */
  readonly hasUpstreams: boolean;
  /** A token of a knowledge base server is stored (signed in, or rejected and still to be replaced). */
  readonly signedIn: boolean;
}

/** The facts of every folder, combined: a key is on when any folder has it. */
export async function readKbFacts(workspaces: readonly AcadusWorkspace[]): Promise<KbFacts> {
  let present = false;
  let isServer = false;
  let hasHosted = false;
  let hasUpstreams = false;
  let signedIn = false;
  for (const workspace of workspaces) {
    try {
      const kb = workspace.get(KnowledgeBaseServiceKey);
      const status = await kb.status();
      present ||= status.present;
      isServer ||= status.connection.kind === 'server';
      hasUpstreams ||= status.upstreams.length > 0;
      hasHosted ||= (await kb.hostedKbs()).length > 0;
      signedIn ||= workspace.get(KbServerAccountsKey).all().length > 0;
    } catch {
      // A folder whose knowledge base cannot be read has none of these facts.
    }
  }
  return { present, isServer, hasHosted, hasUpstreams, signedIn };
}

/** Delay that merges a burst of changes into one read of the knowledge base facts. */
export const KEYS_DEBOUNCE_MS = 250;

/**
 * Keeps the context keys `acadus.kbPresent`, `acadus.kbIsServer`, `acadus.kbHasHosted` and `acadus.kbHasUpstreams`
 * in step with the knowledge bases of the window's folders, Acadus projects or not (parity items ACT-11 to ACT-17). It
 * reads on start, after the first scan of the folders, when a folder is tracked or removed, and when the knowledge
 * base is created or linked or its settings change. In a tracked folder it also follows changes to `acadus-kb.toml`
 * and `acadus.conf`.
 */
export class KbContextKeys implements Disposable {
  private readonly subscriptions: Disposable[] = [];
  private readonly watched = new Map<string, Disposable[]>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(
    private readonly shell: AcadusShell,
    /** Called with the folder whose knowledge base settings changed. */
    private readonly onSettingsChanged?: (workspace: AcadusWorkspace) => void,
  ) {}

  start(): this {
    const subscription = this.shell.workspaces.onDidChange(() => this.sync());
    this.subscriptions.push(toDisposable(() => void subscription.dispose()));
    this.sync();
    // A folder without a manifest raises no change event, so look again when the scan has found them all.
    void this.shell.workspaces.ready.then(() => {
      if (!this.disposed) this.sync();
    });
    return this;
  }

  /** Subscribe to the events of the folders that are known now, then read the facts. */
  private sync(): void {
    const roots = new Set<string>();
    for (const workspace of this.shell.workspaces.listAll()) {
      roots.add(workspace.root);
      if (this.watched.has(workspace.root)) continue;
      const bus = workspace.platform.events;
      this.watched.set(workspace.root, [
        bus.on('knowledgeBaseChanged', () => this.refreshSoon()),
        bus.on('settingsChanged', ({ keys }) => {
          if (!keys.some((key) => key.startsWith('acadus.knowledgeBase.'))) return;
          this.refreshSoon();
          this.onSettingsChanged?.(workspace);
        }),
        bus.on('configChanged', () => this.refreshSoon()),
        bus.on('filesChanged', ({ paths }) => {
          if (paths.some((path) => path.endsWith('acadus-kb.toml'))) this.refreshSoon();
        }),
      ]);
    }
    for (const [root, handles] of [...this.watched]) {
      if (roots.has(root)) continue;
      for (const handle of handles) handle.dispose();
      this.watched.delete(root);
    }
    this.refreshSoon();
  }

  private refreshSoon(): void {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), KEYS_DEBOUNCE_MS);
  }

  /** Read the facts and set the keys. */
  async refresh(): Promise<KbFacts> {
    const facts = await readKbFacts(this.shell.workspaces.listAll());
    if (!this.disposed) {
      const keys = this.shell.contextKeys;
      await Promise.all([
        keys.set('acadus.kbPresent', facts.present),
        keys.set('acadus.kbIsServer', facts.isServer),
        keys.set('acadus.kbHasHosted', facts.hasHosted),
        keys.set('acadus.kbHasUpstreams', facts.hasUpstreams),
        keys.set('acadus.kbSignedIn', facts.signedIn),
      ]);
    }
    return facts;
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    for (const handles of this.watched.values()) for (const handle of handles) handle.dispose();
    this.watched.clear();
  }
}
