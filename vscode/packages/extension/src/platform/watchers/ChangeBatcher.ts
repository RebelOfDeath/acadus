import type { Clock, Disposable } from '@acadus/core';
import { isRelevantChange } from './ignore';

export interface ChangeBatch {
  /** Project-relative paths with `/`, sorted, without repeats. */
  readonly paths: readonly string[];
  readonly manifestChanged: boolean;
  readonly projectConfigChanged: boolean;
}

export const MANIFEST_RELATIVE = '.acadus/manifest.yaml';
export const PROJECT_CONFIG_RELATIVE = '.acadus/acadus.conf';

/** Debounce of the project file listener. A burst ends this long after its last event (parity item XC-70). */
export const CHANGE_DEBOUNCE_MS = 300;

/**
 * Collects file changes and delivers them as one batch after a quiet period. The one place where bursts
 * are coalesced: each event restarts the timer, so touching a file ten times within 200 ms gives one batch
 * 300 ms after the last touch. Events that XC-70 ignores never reach the pending set.
 */
export class ChangeBatcher implements Disposable {
  private readonly pending = new Set<string>();
  private timer: Disposable | undefined;
  private disposed = false;

  constructor(
    private readonly clock: Clock,
    private readonly deliver: (batch: ChangeBatch) => void,
    private readonly options: {
      debounceMs?: number;
      extraIgnoredFolders?: () => ReadonlySet<string>;
    } = {},
  ) {}

  /** Report a change to a project-relative path. */
  add(relative: string): void {
    if (this.disposed) return;
    if (!isRelevantChange(relative, this.options.extraIgnoredFolders?.())) return;
    this.pending.add(relative);
    this.timer?.dispose();
    this.timer = this.clock.setTimer(
      () => this.flush(),
      this.options.debounceMs ?? CHANGE_DEBOUNCE_MS,
    );
  }

  /** Deliver what is pending now. */
  flush(): void {
    this.timer?.dispose();
    this.timer = undefined;
    if (this.pending.size === 0 || this.disposed) return;
    const paths = [...this.pending].sort();
    this.pending.clear();
    this.deliver({
      paths,
      manifestChanged: paths.includes(MANIFEST_RELATIVE),
      projectConfigChanged: paths.includes(PROJECT_CONFIG_RELATIVE),
    });
  }

  dispose(): void {
    this.disposed = true;
    this.timer?.dispose();
    this.pending.clear();
  }
}
