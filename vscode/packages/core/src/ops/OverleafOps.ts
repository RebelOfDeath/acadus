import path from 'node:path';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { OverleafSyncResult } from '../model/overleaf';
import {
  OverleafSyncServiceKey,
  overleafPushBlockedMessage,
} from '../overleaf/OverleafSyncService';
import type { OverleafConnection } from '../overleaf/OverleafSyncService';
import type { McpSession } from './McpSession';
import { rebuildGraphIfRegistered } from './rebuildSafely';
import { toolError } from './support';

export type { OverleafConnection };

/** Kotlin: `OverleafConflictInfo`. */
export interface OverleafConflictInfo {
  path: string;
  existsLocally: boolean;
  existsOnOverleaf: boolean;
}

/** Kotlin: `OverleafSyncReport`. */
export interface OverleafSyncReport {
  success: boolean;
  error: string | null;
  changedFiles: string[];
  conflicts: OverleafConflictInfo[];
  syncRoot: string | null;
  note: string | null;
}

/** Kotlin: `OverleafConflictContent`. */
export interface OverleafConflictContent {
  path: string;
  localContent: string | null;
  overleafContent: string | null;
}

/** Kotlin: `ConflictResolution`. */
export interface ConflictResolution {
  path: string;
  /** keep_local, take_overleaf, delete, or custom (with content). */
  action: string;
  content?: string | null;
}

/** Kotlin: `ResolutionReport`. */
export interface ResolutionReport {
  applied: string[];
  remainingConflicts: string[];
  note: string;
}

const UNKNOWN_CONFLICT = (path: string) =>
  `No outstanding Overleaf conflict for '${path}'. Conflicts come from the latest acadus_overleaf_pull or acadus_overleaf_push.`;

/**
 * Overleaf git sync for agents. The conflicts the review editor shows are kept in the {@link McpSession} so
 * the agent can inspect and resolve them in later calls. Kotlin: `OverleafOps` in `mcp/OverleafToolset.kt`.
 */
export class OverleafOps {
  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly session: McpSession,
  ) {}

  private get sync() {
    return this.workspace.get(OverleafSyncServiceKey);
  }

  async connect(remoteUrl: string, token: string | null): Promise<OverleafConnection> {
    // The service applies the Kotlin fallbacks: explicit token, the one in the URL, one stored for the
    // remote, the account default.
    return await this.sync.connect(remoteUrl, token);
  }

  async pull(operation: Operation = NO_OPERATION): Promise<OverleafSyncReport> {
    return await this.report(await this.sync.pull(operation), false);
  }

  async push(operation: Operation = NO_OPERATION): Promise<OverleafSyncReport> {
    return await this.report(await this.sync.push(operation), true);
  }

  /** The sync root relative to the project with `/`, or the absolute path when it lies outside. */
  private async syncRootText(): Promise<string> {
    const root = await this.sync.syncRootDir();
    const relative = path.relative(this.workspace.root, root);
    if (relative.startsWith('..') || path.isAbsolute(relative)) return root;
    return relative.split(path.sep).join('/');
  }

  private async report(result: OverleafSyncResult, pushed: boolean): Promise<OverleafSyncReport> {
    if (result.success) {
      this.session.setOverleafConflicts(result.conflicts);
      await rebuildGraphIfRegistered(this.workspace);
    }
    let note: string | null = null;
    if (result.success) {
      if (result.conflicts.length > 0 && pushed)
        note = overleafPushBlockedMessage(result.conflicts);
      else if (result.conflicts.length > 0) {
        note =
          'Conflicting files were left untouched locally. Inspect them with acadus_overleaf_show_conflict and resolve with acadus_overleaf_resolve_conflicts.';
      } else if (pushed) note = 'Pushed to Overleaf.';
    }
    return {
      success: result.success,
      error: result.error ?? null,
      changedFiles: result.changedFiles,
      conflicts: result.conflicts.map((c) => ({
        path: c.path,
        existsLocally: c.localContent !== null,
        existsOnOverleaf: c.remoteContent !== null,
      })),
      syncRoot: await this.syncRootText(),
      note,
    };
  }

  showConflict(path: string): OverleafConflictContent {
    const conflict =
      this.session.overleafConflicts().get(path) ?? toolError(UNKNOWN_CONFLICT(path));
    return { path, localContent: conflict.localContent, overleafContent: conflict.remoteContent };
  }

  async resolve(resolutions: readonly ConflictResolution[]): Promise<ResolutionReport> {
    const conflicts = this.session.overleafConflicts();
    const results = new Map<string, string | null>();
    for (const resolution of resolutions) {
      const conflict =
        conflicts.get(resolution.path) ?? toolError(UNKNOWN_CONFLICT(resolution.path));
      switch (resolution.action.toLowerCase()) {
        case 'keep_local':
          results.set(resolution.path, conflict.localContent);
          break;
        case 'take_overleaf':
          results.set(resolution.path, conflict.remoteContent);
          break;
        case 'delete':
          results.set(resolution.path, null);
          break;
        case 'custom':
          results.set(
            resolution.path,
            resolution.content ??
              toolError(`Resolution 'custom' for '${resolution.path}' needs content.`),
          );
          break;
        default:
          toolError(
            `Unknown action '${resolution.action}'. Use keep_local, take_overleaf, delete or custom.`,
          );
      }
    }
    const rejected = await this.sync.applyConflictResolutions(results);
    if (rejected.length > 0)
      toolError(`Refused paths outside the sync root: ${rejected.join(', ')}`);
    for (const key of results.keys()) this.session.removeOverleafConflict(key);
    await rebuildGraphIfRegistered(this.workspace);
    return {
      applied: [...results.keys()],
      remainingConflicts: [...this.session.overleafConflicts().keys()],
      note: 'Resolved files are written locally; acadus_overleaf_push sends them to Overleaf.',
    };
  }
}
