import { type AcadusWorkspace, BibSyncServiceKey, type Disposable } from '@acadus/core';
import type { ContextKeys } from '../workspaces/ContextKeys';

/** The context key behind the Palette entry of "Acadus: Zotero: Resolve Conflicts…" (`when` of `acadus.zotero.resolveConflicts`). */
export const BIB_CONFLICTS_KEY = 'acadus.bibConflicts';

/** The file that lists the references Acadus tracks (core's `BibSyncService`). */
const TRACKED_FILE = '.acadus/zotero-references.json';

/** Whether the workspace has a tracked reference whose `.bib` entry was edited or deleted outside Acadus. */
async function detectConflicts(workspace: AcadusWorkspace): Promise<boolean> {
  const bib = workspace.tryGet(BibSyncServiceKey);
  return bib !== undefined && (await bib.detectConflicts()).length > 0;
}

/**
 * Keeps `acadus.bibConflicts` true while a tracked folder has a `.bib` conflict. Core's `BibSyncService`
 * has no event for conflicts, so this asks `detectConflicts` once for each folder when it is attached and
 * again after a batch of file changes that touches a `.bib` file or the list of tracked references: that
 * covers a hand edit, an Overleaf pull, a teammate's commit, adding or removing a reference, and the
 * resolution of the conflicts, which writes the `.bib` file. The checks of one folder run one after
 * another, and a failed check leaves the value as it was.
 */
export class BibConflictContext implements Disposable {
  private readonly conflicted = new Map<string, boolean>();
  private readonly subscriptions = new Set<Disposable>();

  constructor(
    private readonly keys: Pick<ContextKeys, 'set'>,
    private readonly detect: (workspace: AcadusWorkspace) => Promise<boolean> = detectConflicts,
  ) {}

  /** Start following a folder. Resolves after the first check. Dispose to stop and to clear the folder's share. */
  attach(workspace: AcadusWorkspace): Disposable {
    let chain: Promise<void> = Promise.resolve();
    let stopped = false;
    const check = () => {
      chain = chain.then(async () => {
        if (stopped) return;
        try {
          this.conflicted.set(workspace.root, await this.detect(workspace));
        } catch (error) {
          workspace.platform.log.warn(
            `Looking for .bib conflicts failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          return;
        }
        if (!stopped) await this.publish();
      });
      return chain;
    };
    const events = workspace.platform.events.on('filesChanged', ({ paths }) => {
      if (paths.some((file) => file.endsWith('.bib') || file === TRACKED_FILE)) void check();
    });
    void check();
    const subscription: Disposable = {
      dispose: () => {
        if (stopped) return;
        stopped = true;
        events.dispose();
        this.subscriptions.delete(subscription);
        this.conflicted.delete(workspace.root);
        void this.publish();
      },
    };
    this.subscriptions.add(subscription);
    return subscription;
  }

  private publish(): Promise<void> {
    return this.keys.set(BIB_CONFLICTS_KEY, [...this.conflicted.values()].some(Boolean));
  }

  dispose(): void {
    for (const subscription of [...this.subscriptions]) subscription.dispose();
  }
}
