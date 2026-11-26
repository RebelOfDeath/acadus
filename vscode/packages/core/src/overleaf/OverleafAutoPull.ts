import {
  type AcadusWorkspace,
  type Disposable,
  NO_OPERATION,
  ProvenanceGraphServiceKey,
  serviceKey,
} from '../contracts';
import { OverleafSyncServiceKey } from './OverleafSyncService';

const MINUTE_MS = 60_000;

/**
 * Pulls from Overleaf every N minutes (`acadus.overleaf.autoPullMinutes`, 0 means never). The first pull
 * happens one full interval after the timer is armed, never at start. It only pulls: conflicting files stay
 * untouched, and push stays manual. When a pull changed files the provenance graph is rebuilt.
 * Kotlin: `OverleafAutoPullScheduler`.
 *
 * Unlike the Kotlin scheduler, which read the interval once when the project opened, this one re-arms when
 * the setting changes, and a tick is skipped while another pull or push is still running.
 */
export class OverleafAutoPull implements Disposable {
  private timer: Disposable | undefined;
  private subscription: Disposable | undefined;
  private started = false;
  private disposed = false;

  constructor(private readonly workspace: AcadusWorkspace) {}

  /** Arm the timer and watch the setting. Safe to call more than once. */
  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.subscription = this.workspace.platform.settings.onDidChange((event) => {
      if (event.affects('acadus.overleaf.autoPullMinutes')) this.arm();
    });
    this.arm();
  }

  /** Whether a timer is waiting. */
  get isArmed(): boolean {
    return this.timer !== undefined;
  }

  private arm(): void {
    this.timer?.dispose();
    this.timer = undefined;
    if (this.disposed) return;
    const minutes = this.workspace.platform.settings.get('acadus.overleaf.autoPullMinutes');
    if (!(minutes > 0)) return;
    this.timer = this.workspace.platform.clock.setTimer(() => {
      void this.tick();
    }, minutes * MINUTE_MS);
  }

  private async tick(): Promise<void> {
    this.timer = undefined;
    if (this.disposed) return;
    try {
      const sync = this.workspace.get(OverleafSyncServiceKey);
      if (sync.isConfigured() && !sync.isBusy()) {
        const result = await sync.pull(NO_OPERATION);
        if (result.success && result.changedFiles.length > 0) {
          await this.workspace.tryGet(ProvenanceGraphServiceKey)?.rebuild();
        }
      }
    } catch (error) {
      this.workspace.platform.log.warn(
        `Automatic Overleaf pull failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.arm();
  }

  dispose(): void {
    this.disposed = true;
    this.timer?.dispose();
    this.timer = undefined;
    this.subscription?.dispose();
    this.subscription = undefined;
  }
}

export const OverleafAutoPullKey = serviceKey<OverleafAutoPull>('acadus.overleaf.autoPull');
