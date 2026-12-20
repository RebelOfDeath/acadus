import path from 'node:path';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { OverleafSyncResult } from '../model/overleaf';
import {
  type ConflictDecision,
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
  /** Present (true) only for a binary file. Resolve it with keep_local or take_overleaf; there is no text to merge. */
  binary?: boolean;
  /** Binary files only: where the Overleaf bytes were saved next to the local file. */
  overleafCopy?: string;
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
  /** Present (true) only for a binary file: both contents are then null and only the sizes are known. */
  binary?: boolean;
  localSize?: number | null;
  overleafSize?: number | null;
  overleafCopy?: string;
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
        existsLocally: c.binary === true ? (c.localSize ?? null) !== null : c.localContent !== null,
        existsOnOverleaf:
          c.binary === true ? (c.remoteSize ?? null) !== null : c.remoteContent !== null,
        ...(c.binary === true ? { binary: true } : {}),
        ...(c.remoteCopy === undefined ? {} : { overleafCopy: c.remoteCopy }),
      })),
      syncRoot: await this.syncRootText(),
      note,
    };
  }

  showConflict(path: string): OverleafConflictContent {
    const conflict =
      this.session.overleafConflicts().get(path) ?? toolError(UNKNOWN_CONFLICT(path));
    if (conflict.binary === true) {
      return {
        path,
        localContent: null,
        overleafContent: null,
        binary: true,
        localSize: conflict.localSize ?? null,
        overleafSize: conflict.remoteSize ?? null,
        ...(conflict.remoteCopy === undefined ? {} : { overleafCopy: conflict.remoteCopy }),
      };
    }
    return { path, localContent: conflict.localContent, overleafContent: conflict.remoteContent };
  }

  async resolve(resolutions: readonly ConflictResolution[]): Promise<ResolutionReport> {
    const conflicts = this.session.overleafConflicts();
    const results = new Map<string, ConflictDecision>();
    for (const resolution of resolutions) {
      const conflict =
        conflicts.get(resolution.path) ?? toolError(UNKNOWN_CONFLICT(resolution.path));
      switch (resolution.action.toLowerCase()) {
        case 'keep_local':
          results.set(
            resolution.path,
            conflict.binary === true ? { choose: 'local' } : conflict.localContent,
          );
          break;
        case 'take_overleaf':
          results.set(
            resolution.path,
            conflict.binary === true ? { choose: 'remote' } : conflict.remoteContent,
          );
          break;
        case 'delete':
          results.set(resolution.path, null);
          break;
        case 'custom':
          if (conflict.binary === true)
            toolError(
              `'${resolution.path}' is a binary file. Use keep_local or take_overleaf, not custom.`,
            );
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
