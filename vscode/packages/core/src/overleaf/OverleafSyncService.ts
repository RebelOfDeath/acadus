import path from 'node:path';
import {
  type AcadusWorkspace,
  CancelledError,
  isCancellation,
  NO_OPERATION,
  type Operation,
  type ProcessResult,
  ProvenanceGraphServiceKey,
  type ReviewRequest,
  resolveSettings,
  serviceKey,
  ToolError,
} from '../contracts';
import { snapshotDir } from '../migration/DirDiff';
import type { OverleafSyncConflict, OverleafSyncResult } from '../model/overleaf';
import { sha256Hex } from '../node/hash';
import { ensureGitignoreEntry } from '../scaffold/gitignore';
import { OverleafCredentialsKey } from './OverleafCredentials';
import {
  effectiveOverleafUrl,
  embeddedOverleafToken,
  normalizeOverleafUrl,
  redactUserInfo,
} from './OverleafUrlNormalizer';

/** Environment variable that carries the token to git's credential helper. */
export const OVERLEAF_TOKEN_ENV = 'ACADUS_OVERLEAF_TOKEN';
const GIT_TIMEOUT_MS = 60_000;
const MAX_PUSH_ATTEMPTS = 3;
const SHADOW_DIR = '.acadus/overleaf-shadow';
const SHADOW_IGNORE_ENTRY = '.acadus/overleaf-shadow/';

/**
 * An inline credential helper that answers git's `get` request with the token from
 * {@link OVERLEAF_TOKEN_ENV} in the child's environment. The empty `credential.helper=` first clears any
 * helper the user configured, so a stale keychain entry for git.overleaf.com cannot shadow the token.
 * Byte for byte the Kotlin `credentialHelperArgs`.
 */
export function credentialHelperArgs(): string[] {
  return [
    '-c',
    'credential.helper=',
    '-c',
    `credential.helper=!f() { test "$1" = get && printf 'username=git\\npassword=%s\\n' "$${OVERLEAF_TOKEN_ENV}"; }; f`,
  ];
}

class OverleafSyncError extends Error {}

/** The command that pulls and opens the conflict review again (the Pull command of the Overleaf section). */
export const OVERLEAF_RESOLVE_COMMAND = 'Acadus: Pull from Overleaf';

/**
 * Why a push sent nothing, for the caller to show. A push stops at unresolved conflicts so it cannot overwrite
 * the Overleaf edit (OVL-11); the text names the files and the action that reopens the review.
 */
export function overleafPushBlockedMessage(conflicts: readonly { path: string }[]): string {
  const n = conflicts.length;
  const shown = conflicts
    .slice(0, 5)
    .map((c) => c.path)
    .join(', ');
  const more = n > 5 ? `, and ${n - 5} more` : '';
  return (
    `Nothing was pushed: ${n} file${n === 1 ? '' : 's'} changed both here and on Overleaf (${shown}${more}). ` +
    `Run "${OVERLEAF_RESOLVE_COMMAND}" to review and resolve the conflict${n === 1 ? '' : 's'}, then push again. ` +
    `Agents resolve them with acadus_overleaf_resolve_conflicts.`
  );
}

/** What `connect` did. Kotlin: `OverleafConnection` in `mcp/OverleafToolset.kt`. */
export interface OverleafConnection {
  remoteUrl: string;
  tokenStored: boolean;
  /** The sync root relative to the project, with `/`; the project root is the empty string. */
  syncRoot: string;
}

interface SyncContext {
  remoteUrl: string;
  manuscriptDir: string;
  extras: string[];
  syncRoot: string;
  shadowDir: string;
}

interface MergeOutcome {
  changedFiles: string[];
  conflicts: OverleafSyncConflict[];
}

/** Conflicts of the last merge that the user has not resolved yet. */
interface PendingConflicts {
  /** The remote tip the conflicts were found against. It becomes the base once all are resolved. */
  commit: string;
  paths: Set<string>;
  /** The remote file's hash per path at the time (`null` when the remote has no such file). */
  remoteHashes: Map<string, string | null>;
}

// LaTeX compiler byproducts. Overleaf recompiles the manuscript itself, so shipping these only bloats
// commits and can conflict with Overleaf's own copy. A `.pdf` counts as a byproduct only when a
// same-named `.tex` sits next to it; an embedded figure PDF without one stays.
const BUILD_ARTIFACT_SUFFIXES = [
  '.aux',
  '.log',
  '.fls',
  '.fdb_latexmk',
  '.out',
  '.toc',
  '.lof',
  '.lot',
  '.bbl',
  '.blg',
  '.bcf',
  '.run.xml',
  '.nav',
  '.snm',
  '.vrb',
  '.synctex.gz',
];

function toPosix(relative: string): string {
  return relative.split(path.sep).join('/');
}

/**
 * Keeps the manuscript folder in step with an Overleaf project's git remote. Overleaf's remote root is a
 * flat project while the manuscript is a subfolder of the user's repository, so this never adds Overleaf as
 * a remote of that repository. It drives a hidden shadow clone under `.acadus/overleaf-shadow/` (plain `git`
 * through the process runner) and syncs by comparing and copying files between that clone and the manuscript
 * root, not by merging histories. Kotlin: `OverleafSyncAdapter`.
 *
 * The three-way rule per file (base is the last synced commit, remote the clone after fetch, local the
 * sync set): equal sides are skipped, a change on both sides is a conflict, a remote-only change is copied in,
 * a local-only change waits for the next push.
 *
 * Differences from the Kotlin adapter, each recorded in PORT_NOTES.md: the last synced commit does not
 * advance past unresolved conflicts (OVL-11, decision L1), and it is recovered from the shadow clone's
 * HEAD when VS Code has none stored (decision L2). Calls are serialized: a second pull or push waits for the
 * first, and {@link isBusy} lets a timer skip a tick.
 */
export class OverleafSyncService {
  private chain: Promise<unknown> = Promise.resolve();
  private running = 0;
  private pending: PendingConflicts | undefined;
  /** Remote versions the user already decided about while other conflicts stay open: path to remote hash. */
  private readonly acknowledged = new Map<string, string | null>();

  constructor(private readonly workspace: AcadusWorkspace) {}

  private get platform() {
    return this.workspace.platform;
  }

  private config(): { remoteUrl: string; manuscriptRoot: string; valuesPath: string } {
    const settings = resolveSettings((key) => this.platform.settings.get(key));
    return {
      remoteUrl: effectiveOverleafUrl(this.platform.settings.get('acadus.overleaf.remoteUrl')),
      manuscriptRoot: settings.manuscriptRoot,
      valuesPath: settings.generatedValuesPath,
    };
  }

  /** The remote URL in use: the setting, normalized when it is an Overleaf form. Empty when not connected. */
  remoteUrl(): string {
    return this.config().remoteUrl;
  }

  isConfigured(): boolean {
    return this.config().remoteUrl !== '';
  }

  /** True while a pull, push or resolution runs. */
  isBusy(): boolean {
    return this.running > 0;
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    this.running += 1;
    const run = this.chain.then(work);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      this.running -= 1;
    });
  }

  // ---------------------------------------------------------------------------------------- connect

  /**
   * Link the project to an Overleaf remote: accepts a project id, a git URL or a URL with the token inside.
   * The token comes from, in order, the explicit one, the one in the URL, one stored for that remote and the
   * account default. The normalized URL goes to the workspace setting and the token to the secret store, then
   * the shadow clone is added to `.gitignore`. Kotlin: `OverleafOps.connect` in `mcp/OverleafToolset.kt`.
   */
  async connect(input: string, token?: string | null): Promise<OverleafConnection> {
    if (input.trim() === '') {
      throw new ToolError("Pass the Overleaf project's git URL or id (Overleaf menu > Git).");
    }
    const credentials = this.workspace.get(OverleafCredentialsKey);
    const normalized = normalizeOverleafUrl(input.trim());
    const explicit =
      token !== undefined && token !== null && token.trim() !== '' ? token : undefined;
    const resolved =
      explicit ??
      embeddedOverleafToken(input.trim()) ??
      (await credentials.resolveToken(normalized)) ??
      (await credentials.resolveDefaultToken());
    await this.platform.settings.update('acadus.overleaf.remoteUrl', normalized, 'workspace');
    await credentials.storeToken(normalized, resolved);
    await this.ensureShadowIgnored();
    return {
      remoteUrl: normalized,
      tokenStored: resolved !== undefined && resolved.trim() !== '',
      syncRoot: toPosix(path.relative(this.workspace.root, await this.syncRootDir())),
    };
  }

  /** Append the shadow clone to `.gitignore` so it never lands in the user's repository. Kotlin: `ensureShadowIgnored`. */
  async ensureShadowIgnored(): Promise<void> {
    await ensureGitignoreEntry(
      this.platform.fs,
      this.workspace.resolve('.gitignore'),
      SHADOW_IGNORE_ENTRY,
    );
  }

  // ------------------------------------------------------------------------------------ sync paths

  private async context(): Promise<SyncContext> {
    const cfg = this.config();
    const manuscriptDir = path.resolve(this.workspace.root, cfg.manuscriptRoot);
    const extras = await this.extraDependencyFiles(manuscriptDir, cfg.valuesPath);
    return {
      remoteUrl: cfg.remoteUrl,
      manuscriptDir,
      extras,
      syncRoot: widenToSyncRoot(manuscriptDir, extras),
      shadowDir: this.workspace.resolve(SHADOW_DIR),
    };
  }

  /**
   * The directory that mirrors the Overleaf project's root. The manuscript folder, widened to the closest
   * common ancestor of itself and the folders of the generated values file and the figure artifacts that
   * live outside it, so `../` references still resolve on Overleaf. Conflict resolution maps paths with it.
   * Kotlin: `syncRootDir`.
   */
  async syncRootDir(): Promise<string> {
    const cfg = this.config();
    const manuscriptDir = path.resolve(this.workspace.root, cfg.manuscriptRoot);
    return widenToSyncRoot(
      manuscriptDir,
      await this.extraDependencyFiles(manuscriptDir, cfg.valuesPath),
    );
  }

  /**
   * The generated values file and the figure artifacts the manuscript depends on, as absolute paths:
   * those that exist on disk and are not inside `manuscriptDir`.
   */
  private async extraDependencyFiles(manuscriptDir: string, valuesPath: string): Promise<string[]> {
    const fs = this.platform.fs;
    const root = this.workspace.root;
    const files: string[] = [];
    const add = async (candidate: string): Promise<void> => {
      if ((await fs.stat(candidate))?.type === 'file') files.push(path.resolve(candidate));
    };
    await add(path.join(root, valuesPath));
    const graph = this.workspace.tryGet(ProvenanceGraphServiceKey)?.graph();
    for (const producer of graph?.producers ?? []) {
      for (const artifact of producer.artifacts) {
        if (artifact.kind === 'figure') await add(path.join(root, artifact.path));
      }
    }
    return [...new Set(files)].filter((file) => !isAncestorOrSelf(manuscriptDir, file));
  }

  /** The manuscript's own files (build artifacts left out) plus `extras`, as absolute paths. */
  private async localSyncEntries(manuscriptDir: string, extras: string[]): Promise<string[]> {
    const fs = this.platform.fs;
    const found: string[] = [];
    if ((await fs.stat(manuscriptDir))?.type === 'directory') {
      const visit = async (dir: string): Promise<void> => {
        for (const entry of await fs.readDir(dir)) {
          const full = path.join(dir, entry.name);
          let type = entry.type;
          // A link to a file counts as that file; a link to a folder is not entered (no loops).
          if (type === 'symlink') type = (await fs.stat(full))?.type === 'file' ? 'file' : 'other';
          if (type === 'directory') {
            if (entry.name !== '.git') await visit(full);
          } else if (type === 'file' && !(await this.isBuildArtifact(full))) {
            found.push(full);
          }
        }
      };
      await visit(manuscriptDir);
    }
    found.sort();
    return [...new Set([...found, ...extras])];
  }

  private async isBuildArtifact(file: string): Promise<boolean> {
    const name = path.basename(file);
    const lower = name.toLowerCase();
    if (BUILD_ARTIFACT_SUFFIXES.some((suffix) => lower.endsWith(suffix))) return true;
    if (lower.endsWith('.pdf')) {
      const dot = name.lastIndexOf('.');
      const base = dot > 0 ? name.slice(0, dot) : name;
      return (
        (await this.platform.fs.stat(path.join(path.dirname(file), `${base}.tex`))) !== undefined
      );
    }
    return false;
  }

  // ------------------------------------------------------------------------------------------ pull

  /**
   * Fetch the remote and apply its changes to files that did not change locally. Files changed on both
   * sides come back as conflicts and are left untouched. Kotlin: `OverleafSyncAdapter.pull`.
   */
  pull(operation: Operation = NO_OPERATION): Promise<OverleafSyncResult> {
    return this.exclusive(async () => {
      if (this.config().remoteUrl === '') return failure('Overleaf is not connected');
      try {
        operation.progress.report({ message: 'Pulling from Overleaf...' });
        const ctx = await this.context();
        const entries = await this.localSyncEntries(ctx.manuscriptDir, ctx.extras);
        const merge = await this.mergeRemoteIntoLocal(ctx, entries, operation);
        return { success: true, changedFiles: merge.changedFiles, conflicts: merge.conflicts };
      } catch (error) {
        return this.failed('Overleaf pull failed', error);
      }
    });
  }

  // ------------------------------------------------------------------------------------------ push

  /**
   * Merge the remote's changes, then send the local sync set as one commit. With conflicts it pushes nothing
   * and returns them. A push that loses a race with a collaborator is retried, at most three attempts in all.
   * Kotlin: `OverleafSyncAdapter.push`.
   */
  push(operation: Operation = NO_OPERATION): Promise<OverleafSyncResult> {
    return this.exclusive(async () => {
      if (this.config().remoteUrl === '') return failure('Overleaf is not connected');
      for (let attempt = 0; attempt < MAX_PUSH_ATTEMPTS; attempt += 1) {
        try {
          operation.progress.report({
            message:
              attempt === 0
                ? 'Pushing to Overleaf...'
                : 'Retrying push (a collaborator pushed first)...',
          });
          const ctx = await this.context();
          // Bring in pure remote-side changes first: pushing blind could clobber a collaborator's
          // Overleaf-only edit that was never pulled.
          const merge = await this.mergeRemoteIntoLocal(
            ctx,
            await this.localSyncEntries(ctx.manuscriptDir, ctx.extras),
            operation,
          );
          if (merge.conflicts.length > 0) {
            this.platform.log.info(overleafPushBlockedMessage(merge.conflicts));
            return { success: true, changedFiles: merge.changedFiles, conflicts: merge.conflicts };
          }

          // Re-scan: the merge may have written remote-only changes to disk, so mirror the state after it.
          const cfg = this.config();
          const extras = await this.extraDependencyFiles(ctx.manuscriptDir, cfg.valuesPath);
          await this.copyEntriesToShadow(
            ctx.syncRoot,
            await this.localSyncEntries(ctx.manuscriptDir, extras),
            ctx.shadowDir,
          );
          await this.git(ctx.shadowDir, ['add', '-A'], operation);
          const status = (await this.git(ctx.shadowDir, ['status', '--porcelain'], operation))
            .stdout;
          if (status.trim() === '') {
            return { success: true, changedFiles: merge.changedFiles, conflicts: [] };
          }
          const changedByPush = status
            .split(/\r\n|\n|\r/)
            .filter((line) => line.trim() !== '')
            .map((line) => {
              const trimmed = line.trim();
              const space = trimmed.indexOf(' ');
              return (space < 0 ? trimmed : trimmed.slice(space + 1)).trim();
            });
          await this.git(
            ctx.shadowDir,
            [
              '-c',
              'user.email=acadus@local',
              '-c',
              'user.name=Acadus',
              'commit',
              '-m',
              'Acadus sync',
            ],
            operation,
          );
          await this.git(ctx.shadowDir, ['push', ctx.remoteUrl, 'HEAD:main'], operation, true);
          const head = (
            await this.git(ctx.shadowDir, ['rev-parse', 'HEAD'], operation)
          ).stdout.trim();
          await this.advanceBase(head);
          return {
            success: true,
            changedFiles: [...new Set([...merge.changedFiles, ...changedByPush])],
            conflicts: [],
          };
        } catch (error) {
          if (error instanceof OverleafSyncError) {
            // Someone else's push landed between our fetch and our push, so the tip of our clone is
            // stale. Running again from the top re-fetches and re-merges against the new tip.
            if (isRejectedNonFastForwardPush(error) && attempt < MAX_PUSH_ATTEMPTS - 1) {
              this.platform.log.info(
                `Overleaf push rejected (non-fast-forward), retrying: ${error.message}`,
              );
              continue;
            }
            this.platform.log.warn(`Overleaf push failed: ${error.message}`);
            return failure(
              isRejectedNonFastForwardPush(error)
                ? "A collaborator pushed to Overleaf while this push was in progress, and retrying didn't resolve it. Please try Push again."
                : error.message,
            );
          }
          return this.failed('Overleaf push failed', error);
        }
      }
      return failure(
        'A collaborator kept pushing to Overleaf while this push was retrying. Please try Push again.',
      );
    });
  }

  // ------------------------------------------------------------------------- conflict resolution

  /**
   * Write reviewed resolutions under the sync root: a path with content is written, a path with `null` is
   * deleted. A path that would leave the sync root (a `..` segment or a symbolic link) is skipped and
   * returned. A resolved conflict is also recorded: once every conflict of the last merge is resolved, the
   * remote tip it was found against becomes the base (OVL-11, decision L1). Kotlin:
   * `applyConflictResolutions`.
   */
  applyConflictResolutions(
    results: ReadonlyMap<string, string | null> | Readonly<Record<string, string | null>>,
  ): Promise<string[]> {
    const entries: [string, string | null][] =
      results instanceof Map
        ? Array.from((results as ReadonlyMap<string, string | null>).entries())
        : Object.entries(results as Record<string, string | null>);
    return this.exclusive(async () => {
      const fs = this.platform.fs;
      const syncRoot = await this.syncRootDir();
      const rootReal = await canonicalize(fs, syncRoot);
      const rejected: string[] = [];
      const applied: string[] = [];
      for (const [relative, content] of entries) {
        const target = path.join(syncRoot, relative);
        const targetReal = await canonicalize(fs, target);
        const inside = path.relative(rootReal, targetReal);
        if (inside === '' || isOutside(inside)) {
          rejected.push(relative);
          continue;
        }
        if (content === null) {
          try {
            await fs.remove(target, { force: true });
          } catch {
            // A folder with content is not deleted, as in the Kotlin code.
          }
        } else {
          await fs.writeFile(target, content);
        }
        applied.push(relative);
      }
      await this.noteResolved(applied);
      return rejected;
    });
  }

  /**
   * The review for conflicts: each file has the local text as `current` and the Overleaf text as `incoming`.
   * Kotlin: `OverleafConflictFlow.resolveConflicts` builds `DiffCandidate`s the same way.
   */
  static conflictReview(conflicts: readonly OverleafSyncConflict[]): ReviewRequest {
    return {
      title: 'Overleaf conflicts',
      summary:
        'These files changed here and on Overleaf. Accept the Overleaf changes you want to keep. ' +
        'Push stays blocked until every conflict is resolved.',
      files: conflicts.map((c) => ({
        path: c.path,
        current: c.localContent,
        incoming: c.remoteContent,
      })),
      applyLabel: 'Apply Selected Changes',
      discardLabel: 'Discard',
    };
  }

  /**
   * Show the conflicts in the review and write what the user decided. Returns the paths that were refused
   * (outside the sync root), or `undefined` when the user discarded the review (nothing is written and the
   * conflicts stay open).
   */
  async reviewConflicts(conflicts: readonly OverleafSyncConflict[]): Promise<string[] | undefined> {
    if (conflicts.length === 0) return [];
    const result = await this.platform.prompts.review(
      OverleafSyncService.conflictReview(conflicts),
    );
    if (result === undefined) return undefined;
    return await this.applyConflictResolutions(
      new Map(result.files.map((file) => [file.path, file.content])),
    );
  }

  private async noteResolved(applied: readonly string[]): Promise<void> {
    const pending = this.pending;
    if (!pending) return;
    for (const rel of applied) {
      if (pending.paths.delete(rel))
        this.acknowledged.set(rel, pending.remoteHashes.get(rel) ?? null);
    }
    if (pending.paths.size === 0) await this.advanceBase(pending.commit);
  }

  // --------------------------------------------------------------------------------------- merge

  /** Fetch the remote and apply non-conflicting remote-side changes onto the sync root. */
  private async mergeRemoteIntoLocal(
    ctx: SyncContext,
    localEntries: string[],
    operation: Operation,
  ): Promise<MergeOutcome> {
    const fs = this.platform.fs;
    await this.ensureShadowRepo(ctx.shadowDir, operation);
    await this.git(
      ctx.shadowDir,
      ['fetch', ctx.remoteUrl, 'main:refs/remotes/origin/main', '--force'],
      operation,
      true,
    );

    const lastSynced = await this.baseCommit(ctx.shadowDir, operation);
    let baseSnapshot = new Map<string, string>();
    if (lastSynced !== undefined) {
      try {
        baseSnapshot = await this.snapshotAtCommit(ctx.shadowDir, lastSynced, operation);
      } catch (error) {
        if (isCancellation(error)) throw error;
        baseSnapshot = new Map();
      }
    }

    await this.git(ctx.shadowDir, ['checkout', '-B', 'main', 'origin/main'], operation);

    const remoteSnapshot = await snapshotDir(fs, ctx.shadowDir);
    const localSnapshot = await this.snapshotOfEntries(ctx.syncRoot, localEntries);

    const changedFiles: string[] = [];
    const conflicts: OverleafSyncConflict[] = [];
    const remoteHashes = new Map<string, string | null>();

    for (const rel of new Set([...remoteSnapshot.keys(), ...localSnapshot.keys()])) {
      const baseHash = baseSnapshot.get(rel);
      const localHash = localSnapshot.get(rel);
      const remoteHash = remoteSnapshot.get(rel);
      if (remoteHash === localHash) continue; // already in sync

      const localChanged = localHash !== baseHash;
      // A remote version the user already decided about does not count as a new remote change.
      const acknowledged =
        this.acknowledged.has(rel) && this.acknowledged.get(rel) === (remoteHash ?? null);
      const remoteChanged = remoteHash !== baseHash && !acknowledged;

      if (localChanged && remoteChanged) {
        conflicts.push({
          path: rel,
          localContent: await readTextOrNull(fs, path.join(ctx.syncRoot, ...rel.split('/'))),
          remoteContent: await readTextOrNull(fs, path.join(ctx.shadowDir, ...rel.split('/'))),
        });
        remoteHashes.set(rel, remoteHash ?? null);
      } else if (remoteChanged) {
        await this.applyRemoteFile(ctx.syncRoot, ctx.shadowDir, rel);
        changedFiles.push(rel);
      }
      // A local-only change needs nothing here: it goes out on the next push.
    }

    const head = (await this.git(ctx.shadowDir, ['rev-parse', 'HEAD'], operation)).stdout.trim();
    if (conflicts.length === 0) {
      // Every difference is settled, so the remote tip is the new base.
      await this.advanceBase(head);
    } else {
      // The Kotlin adapter advanced the base here, so a later push saw the conflicting file as a local-only
      // change and overwrote the Overleaf edit (OVL-11). The base stays until the conflicts are resolved.
      this.pending = { commit: head, paths: new Set(conflicts.map((c) => c.path)), remoteHashes };
      // The checkout above moved the shadow clone's HEAD to a remote tip nobody reviewed. Mark that, so the
      // HEAD is never taken for a synced base (decision L2) while these conflicts are open, not even after a
      // restart. Without the mark the next push would see the Overleaf edit as the base and overwrite it.
      await this.platform.fs.writeFile(this.conflictMarker(ctx.shadowDir), '');
    }
    return { changedFiles, conflicts };
  }

  /** The base of the three-way comparison: the stored commit, else the shadow clone's HEAD (decision L2). */
  private async baseCommit(shadowDir: string, operation: Operation): Promise<string | undefined> {
    const stored = this.platform.state.get('acadus.overleaf.lastSyncedCommit').trim();
    if (stored !== '') return stored;
    // Open conflicts from an earlier merge: the HEAD is an unreviewed remote tip, not a synced state.
    if ((await this.platform.fs.lstat(this.conflictMarker(shadowDir))) !== undefined)
      return undefined;
    try {
      const head = (await this.git(shadowDir, ['rev-parse', 'HEAD'], operation)).stdout.trim();
      if (head !== '') {
        this.platform.log.info(
          `No last synced Overleaf commit is stored for this workspace. Using the shadow clone's HEAD ${head} as the base.`,
        );
        return head;
      }
    } catch (error) {
      if (isCancellation(error)) throw error;
      // A shadow clone that was just created has no commit yet: there is no base.
    }
    return undefined;
  }

  private async advanceBase(commit: string): Promise<void> {
    this.pending = undefined;
    this.acknowledged.clear();
    await this.platform.state.update('acadus.overleaf.lastSyncedCommit', commit);
    await this.platform.fs.remove(this.conflictMarker(this.workspace.resolve(SHADOW_DIR)), {
      force: true,
    });
  }

  /** A file inside the shadow clone's `.git` folder that says conflicts are open. */
  private conflictMarker(shadowDir: string): string {
    return path.join(shadowDir, '.git', 'acadus-conflicts-open');
  }

  private async ensureShadowRepo(shadowDir: string, operation: Operation): Promise<void> {
    const fs = this.platform.fs;
    if ((await fs.lstat(path.join(shadowDir, '.git'))) !== undefined) return;
    await fs.mkdir(shadowDir);
    await this.git(shadowDir, ['init'], operation);
  }

  private async applyRemoteFile(syncRoot: string, shadowDir: string, rel: string): Promise<void> {
    const fs = this.platform.fs;
    const src = path.join(shadowDir, ...rel.split('/'));
    const dst = path.join(syncRoot, ...rel.split('/'));
    if ((await fs.stat(src))?.type === 'file') {
      await fs.writeFile(dst, await fs.readFile(src));
    } else {
      await fs.remove(dst, { force: true });
    }
  }

  private async snapshotOfEntries(
    syncRoot: string,
    entries: string[],
  ): Promise<Map<string, string>> {
    const fs = this.platform.fs;
    const snapshot = new Map<string, string>();
    for (const file of entries) {
      snapshot.set(toPosix(path.relative(syncRoot, file)), sha256Hex(await fs.readFile(file)));
    }
    return snapshot;
  }

  /** Mirror `entries` into `shadowDir`, deleting every other file there outside `.git`. */
  private async copyEntriesToShadow(
    syncRoot: string,
    entries: string[],
    shadowDir: string,
  ): Promise<void> {
    const fs = this.platform.fs;
    await fs.mkdir(shadowDir);
    const wanted = new Set(entries.map((file) => toPosix(path.relative(syncRoot, file))));
    for (const existing of (await snapshotDir(fs, shadowDir)).keys()) {
      if (!wanted.has(existing))
        await fs.remove(path.join(shadowDir, ...existing.split('/')), { force: true });
    }
    for (const file of entries) {
      const dst = path.join(shadowDir, path.relative(syncRoot, file));
      await fs.writeFile(dst, await fs.readFile(file));
    }
  }

  /**
   * The files of `commit` with the SHA-256 of their text as `git show` prints it. Decoding as text may
   * not round-trip binary bytes, which at worst gives a spurious update or conflict for a binary file, never
   * data loss: file transfer always copies the real bytes (OVL-07).
   */
  private async snapshotAtCommit(
    shadowDir: string,
    commit: string,
    operation: Operation,
  ): Promise<Map<string, string>> {
    const listing = (await this.git(shadowDir, ['ls-tree', '-r', '--name-only', commit], operation))
      .stdout;
    const snapshot = new Map<string, string>();
    for (const file of listing.split(/\r\n|\n|\r/).filter((line) => line.trim() !== '')) {
      const shown = (await this.git(shadowDir, ['show', `${commit}:${file}`], operation)).stdout;
      snapshot.set(file, sha256Hex(shown));
    }
    return snapshot;
  }

  // ------------------------------------------------------------------------------------------ git

  /**
   * Run `git <args>` in `cwd`. A token authenticates a fetch or push; it never goes into the URL or argv
   * (where it would show in a process listing and in the error text below) but only into the child's
   * environment, read by an inline credential helper.
   */
  private async git(
    cwd: string,
    args: string[],
    operation: Operation,
    withToken = false,
  ): Promise<ProcessResult> {
    const token = withToken ? await this.remoteToken() : undefined;
    const authArgs = token !== undefined ? credentialHelperArgs() : [];
    const result = await this.platform.process.run({
      argv: ['git', ...authArgs, ...args],
      cwd,
      env: {
        GIT_TERMINAL_PROMPT: '0',
        ...(token !== undefined ? { [OVERLEAF_TOKEN_ENV]: token } : {}),
      },
      timeoutMs: GIT_TIMEOUT_MS,
      token: operation.token,
    });
    if (result.cancelled) throw new CancelledError();
    const failedToRun = result.startError !== undefined || result.timedOut || result.exitCode !== 0;
    if (failedToRun) {
      const detail =
        result.stderr.trim() !== ''
          ? result.stderr
          : result.stdout.trim() !== ''
            ? result.stdout
            : result.timedOut
              ? `timed out after ${GIT_TIMEOUT_MS / 1000} seconds`
              : (result.startError?.message ?? '');
      let message = redactUserInfo(`git ${args.join(' ')} failed: ${detail}`);
      if (token !== undefined) message = message.split(token).join('***');
      throw new OverleafSyncError(message);
    }
    return result;
  }

  private async remoteToken(): Promise<string | undefined> {
    const url = this.config().remoteUrl;
    if (!url.startsWith('https://')) return undefined;
    return await this.workspace.get(OverleafCredentialsKey).resolveToken(url);
  }

  private failed(what: string, error: unknown): OverleafSyncResult {
    if (isCancellation(error)) {
      return failure('The Overleaf sync was cancelled.');
    }
    const message = error instanceof Error ? error.message : String(error);
    this.platform.log.warn(`${what}: ${message}`);
    return failure(message);
  }
}

export const OverleafSyncServiceKey = serviceKey<OverleafSyncService>('acadus.overleaf.sync');

function failure(error: string): OverleafSyncResult {
  return { success: false, changedFiles: [], conflicts: [], error };
}

function isRejectedNonFastForwardPush(error: OverleafSyncError): boolean {
  const message = error.message;
  if (!message.startsWith('git push')) return false;
  return (
    message.includes('non-fast-forward') ||
    message.includes('[rejected]') ||
    message.includes('failed to push some refs')
  );
}

async function readTextOrNull(
  fs: AcadusWorkspace['platform']['fs'],
  file: string,
): Promise<string | null> {
  try {
    return await fs.readText(file);
  } catch {
    return null;
  }
}

/** The path with symbolic links resolved as far as it exists, the remaining segments appended as written. */
async function canonicalize(
  fs: AcadusWorkspace['platform']['fs'],
  target: string,
): Promise<string> {
  const resolved = path.resolve(target);
  try {
    return await fs.realpath(resolved);
  } catch {
    const parent = path.dirname(resolved);
    if (parent === resolved) return resolved;
    return path.join(await canonicalize(fs, parent), path.basename(resolved));
  }
}

function isAncestorOrSelf(ancestor: string, file: string): boolean {
  const relative = path.relative(ancestor, file);
  return relative === '' || !isOutside(relative);
}

/** Whether a relative path (from `path.relative`) leaves its base. */
function isOutside(relative: string): boolean {
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

/** Widen `manuscriptDir` to the closest ancestor that also contains every file in `extras`. */
function widenToSyncRoot(manuscriptDir: string, extras: string[]): string {
  return extras.reduce((acc, file) => commonAncestor(acc, path.dirname(file)), manuscriptDir);
}

function commonAncestor(a: string, b: string): string {
  let current = a;
  while (!isAncestorOrSelf(current, b)) {
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
  return current;
}
