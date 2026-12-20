import type { AcadusWorkspace, Clock, Disposable } from '@acadus/core';
import { ChangeBatcher } from './ChangeBatcher';

/** A source of file system events for one folder: absolute native paths of created, changed and deleted files. */
export interface FileEventSource {
  watch(root: string, onEvent: (absolutePath: string) => void): Disposable;
}

/** Folder names to skip in addition to the built-in list (from `files.watcherExclude`). */
export type ExtraIgnores = () => ReadonlySet<string>;

/**
 * Turns raw file events of one workspace folder into `filesChanged`, `manifestChanged` and `configChanged`
 * on the workspace's event bus, coalescing bursts in one {@link ChangeBatcher}. Paths outside the folder are
 * dropped; renames arrive as a delete and a create (a deliberate difference from the Kotlin listener,
 * which ignores moves).
 */
export class ProjectFileListener implements Disposable {
  private readonly batcher: ChangeBatcher;
  private readonly subscription: Disposable;

  constructor(
    private readonly workspace: AcadusWorkspace,
    source: FileEventSource,
    clock: Clock,
    extraIgnores?: ExtraIgnores,
  ) {
    this.batcher = new ChangeBatcher(
      clock,
      (batch) => {
        const events = workspace.platform.events;
        events.emit('filesChanged', { paths: batch.paths });
        if (batch.manifestChanged) events.emit('manifestChanged');
        if (batch.projectConfigChanged) events.emit('configChanged', { layer: 'project' });
      },
      extraIgnores ? { extraIgnoredFolders: extraIgnores } : {},
    );
    this.subscription = source.watch(workspace.root, (absolute) => {
      const relative = workspace.relativeOf(absolute);
      if (relative !== undefined) this.batcher.add(relative);
    });
  }

  /** Deliver pending changes now (used before shutdown and by tests). */
  flush(): void {
    this.batcher.flush();
  }

  dispose(): void {
    this.subscription.dispose();
    this.batcher.dispose();
  }
}
