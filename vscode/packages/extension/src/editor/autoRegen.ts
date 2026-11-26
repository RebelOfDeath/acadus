import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  type Disposable,
  PropagationServiceKey,
  ProvenanceGraphServiceKey,
  resolveSettings,
  RunRecordStoreKey,
  StalenessDetectorKey,
} from '@acadus/core';
import { reviewResults } from '../run/rewriteFlow';
import type { AcadusShell } from '../shell/AcadusShell';

/** Saves that come within this time of each other are handled together. */
export const AUTO_REGEN_DEBOUNCE_MS = 300;

/** What the decision needs to know, as functions so a test supplies them. */
export interface AutoRegenFacts {
  /** The producers that read the saved file as an input or script, directly or through other producers. */
  readonly dependentsOf: (relativePath: string) => ReadonlySet<string>;
  /** Whether any artifact of the producer is stale, computed from the disk as it is now. */
  readonly isStale: (producerId: string) => Promise<boolean>;
  /** How long the last finished run of the producer took; `Number.MAX_SAFE_INTEGER` when there is none. */
  readonly lastRunDurationMs: (producerId: string) => Promise<number>;
  /** The producers in dependency order. */
  readonly order: (ids: ReadonlySet<string>) => readonly string[];
}

/**
 * The producers to regenerate after the files in `paths` were saved (parity items RUN-46, XC-72): each producer
 * that reads one of them, is stale now, and whose last finished run took at most `maxSeconds`. A producer with
 * no finished run counts as slow and is never run on its own. A long training script therefore needs the
 * opt-in and a proven fast run. The producers come in dependency order, each once.
 */
export async function producersToRegenerate(
  paths: readonly string[],
  maxSeconds: number,
  facts: AutoRegenFacts,
): Promise<string[]> {
  const affected = new Set<string>();
  for (const path of paths) for (const id of facts.dependentsOf(path)) affected.add(id);
  const maxMs = maxSeconds * 1000;
  const fast = new Set<string>();
  for (const id of facts.order(affected)) {
    if (!(await facts.isStale(id))) continue;
    if ((await facts.lastRunDurationMs(id)) <= maxMs) fast.add(id);
  }
  return [...fast];
}

/** The setting `acadus.autoRegen.maxSeconds` within its range, 1 to 300. */
export function maxSecondsOf(workspace: AcadusWorkspace): number {
  const value = Math.trunc(workspace.platform.settings.get('acadus.autoRegen.maxSeconds'));
  return Math.min(300, Math.max(1, Number.isFinite(value) ? value : 30));
}

/**
 * Auto-regenerate on save, off by default (setting `acadus.autoRegen.onSave`). It runs after the save, so the
 * file is on disk when staleness is computed (the Kotlin listener runs before the save and sees the previous
 * content; PORT_NOTES). Saves in a burst are handled together, one run at a time, and a producer with a
 * stale output and a proven fast last run is regenerated without a cancel button, each result going to the
 * rewrite review.
 */
export class AutoRegenOnSave implements vscode.Disposable {
  private readonly subscription: vscode.Disposable;
  private readonly pending = new Map<AcadusWorkspace, Set<string>>();
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(private readonly shell: AcadusShell) {
    this.subscription = vscode.workspace.onDidSaveTextDocument((document) => this.saved(document));
  }

  private saved(document: vscode.TextDocument): void {
    if (this.disposed || document.uri.scheme !== 'file') return;
    const workspace = this.shell.workspaces.forUri(document.uri);
    if (!workspace || !workspace.platform.settings.get('acadus.autoRegen.onSave')) return;
    const relative = workspace.relativeOf(document.uri.fsPath);
    if (relative === undefined) return;
    const graph = workspace.tryGet(ProvenanceGraphServiceKey);
    if (!graph || graph.dependentsOf(relative).size === 0) return;
    const paths = this.pending.get(workspace) ?? new Set<string>();
    paths.add(relative);
    this.pending.set(workspace, paths);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.running = this.running.then(() => this.flush()).catch(() => undefined);
    }, AUTO_REGEN_DEBOUNCE_MS);
  }

  private async flush(): Promise<void> {
    const batches = [...this.pending];
    this.pending.clear();
    for (const [workspace, paths] of batches) {
      if (this.disposed || workspace.isDisposed) continue;
      try {
        await this.regenerate(workspace, [...paths]);
      } catch (error) {
        this.shell.log.warn(
          `Auto-regenerate on save failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async regenerate(workspace: AcadusWorkspace, paths: readonly string[]): Promise<void> {
    const graph = workspace.tryGet(ProvenanceGraphServiceKey);
    const detector = workspace.tryGet(StalenessDetectorKey);
    const records = workspace.tryGet(RunRecordStoreKey);
    const propagation = workspace.tryGet(PropagationServiceKey);
    if (!graph || !detector || !records || !propagation) return;
    const ids = await producersToRegenerate(paths, maxSecondsOf(workspace), {
      dependentsOf: (path) => graph.dependentsOf(path),
      isStale: async (producerId) => {
        const producer = graph.graph().producers.find((p) => p.id === producerId);
        for (const artifact of producer?.artifacts ?? []) {
          if ((await detector.statusFor(artifact.id, true)).reason !== 'NONE') return true;
        }
        return false;
      },
      lastRunDurationMs: (producerId) => records.lastRunDurationMs(producerId),
      order: (set) => graph.topologicalOrder(set),
    });
    const timeoutSeconds = resolveSettings((key) =>
      workspace.platform.settings.get(key),
    ).executionTimeoutSeconds;
    for (const id of ids) {
      if (this.disposed || workspace.isDisposed) return;
      const result = await this.shell.platform.prompts.withProgress(
        { title: `Regenerating ${id} after save`, cancellable: false, location: 'window' },
        (operation) => propagation.regenerateProducer(id, operation, {}),
      );
      await reviewResults(workspace, this.shell.notifications, [result], { timeoutSeconds });
    }
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.subscription.dispose();
  }
}

export type { Disposable };
